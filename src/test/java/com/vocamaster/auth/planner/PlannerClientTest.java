package com.vocamaster.auth.planner;

import com.vocamaster.common.exception.BadRequestException;
import com.vocamaster.common.exception.ConflictException;
import com.vocamaster.common.exception.TooManyRequestsException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import java.time.Duration;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

class PlannerClientTest {
    private static final String SECRET = "s".repeat(32);
    private static final String CODE = "c".repeat(43);
    private static final String VERIFIER = "v".repeat(43);
    private static final String SUBJECT = "Ab_" + "-".repeat(40);
    private static final String URL = "https://planner.example/api/auth/voca/exchange";
    private final RestClient.Builder builder = RestClient.builder();
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
    private final PlannerClient client = new PlannerClient("https://planner.example/", SECRET, builder);

    @Test
    void exactExchangeContract() {
        server.expect(requestTo(URL)).andExpect(method(HttpMethod.POST))
                .andExpect(header("X-Voca-Client", SECRET)).andExpect(header("X-Requested-With", "fetch"))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(content().json("{\"code\":\"" + CODE + "\",\"verifier\":\"" + VERIFIER + "\"}", true))
                .andRespond(withSuccess("{\"subject\":\"" + SUBJECT + "\",\"nickname\":\"테스트\"}", MediaType.APPLICATION_JSON));
        assertEquals(new PlannerClient.Identity(SUBJECT, "테스트"), client.exchange(CODE, VERIFIER));
        server.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "//localhost", "http://planner.example", "http://localhost.example", "http://127.0.0.1@other.example",
            "https://user@planner.example", "https://planner.example/path", "https://planner.example?q", "https://planner.example#x",
            "ftp://localhost", "https://[", "http://localhost:65536"})
    void invalidOriginDisablesExchange(String origin) {
        assertThrows(PlannerClient.Unavailable.class, () -> new PlannerClient(origin, SECRET, builder).exchange(CODE, VERIFIER));
    }

    @Test
    void secretRequiredAndLoopbackAllowed() {
        for (String origin : new String[]{"http://localhost:5000", "http://127.0.0.1", "http://[::1]:3000"}) {
            new PlannerClient(origin, SECRET, builder).requireEnabled();
            for (String secret : new String[]{"", "s".repeat(31), " ".repeat(32)}) {
                assertThrows(PlannerClient.Unavailable.class, () -> new PlannerClient(origin, secret, builder).requireEnabled());
            }
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "{", "null", "{}", "{\"subject\":\"short\",\"nickname\":\"x\"}",
            "{\"subject\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"nickname\":42}"})
    void rejectsMalformedIdentity(String json) {
        server.expect(requestTo(URL)).andRespond(withSuccess(json, MediaType.APPLICATION_JSON));
        assertThrows(PlannerClient.Unavailable.class, () -> client.exchange(CODE, VERIFIER));
    }

    @Test
    void noRedirectOrErrorPassthrough() {
        server.expect(requestTo(URL)).andRespond(withStatus(HttpStatus.FOUND).header("Location", "https://other.example"));
        server.expect(requestTo(URL)).andRespond(withBadRequest().body(SECRET));
        server.expect(requestTo(URL)).andRespond(withServerError());
        assertThrows(PlannerClient.Unavailable.class, () -> client.exchange(CODE, VERIFIER));
        var error = assertThrows(BadRequestException.class, () -> client.exchange(CODE, VERIFIER));
        assertFalse(error.getMessage().contains(SECRET));
        assertThrows(PlannerClient.Unavailable.class, () -> client.exchange(CODE, VERIFIER));
        server.verify();
    }

    @Test
    void pendingIsSingleUseBoundedAndExpiresAtFiveMinutes() {
        var clock = new AtomicLong();
        var store = new PlannerPendingStore(clock::get, 2);
        String first = store.issue(SUBJECT, null);
        String second = store.issue(SUBJECT, 1L);
        assertNotEquals(first, second);
        assertTrue(first.matches(PlannerClient.TOKEN_PATTERN));
        assertThrows(TooManyRequestsException.class, () -> store.issue(SUBJECT, null));
        assertEquals(SUBJECT, store.consume(first, 1L));
        assertThrows(BadRequestException.class, () -> store.consume(first, 1L));
        assertThrows(ConflictException.class, () -> store.consume(second, 2L));
        String expired = store.issue(SUBJECT, null);
        store.issue(SUBJECT, null);
        clock.set(Duration.ofMinutes(5).toNanos());
        assertThrows(BadRequestException.class, () -> store.consume(expired, 1L));
        store.issue(SUBJECT, null);
        store.issue(SUBJECT, null);
    }
}
