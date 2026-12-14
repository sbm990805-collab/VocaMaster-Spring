package com.vocamaster.auth.planner;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.vocamaster.auth.JwtProvider;
import com.vocamaster.auth.OAuth2SuccessHandler;
import com.vocamaster.auth.RefreshTokenRepository;
import com.vocamaster.config.SecurityConfig;
import com.vocamaster.user.User;
import com.vocamaster.user.UserRepository;
import com.vocamaster.user.UserService;
import com.vocamaster.user.dto.ChangePasswordRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.LocalDateTime;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WebMvcTest(PlannerController.class)
@Import({SecurityConfig.class, JwtProvider.class, PlannerService.class, PlannerPendingStore.class, UserService.class})
class PlannerControllerTest {
    private static final String EXCHANGE = "/auth/planner/exchange";
    private static final String LINK = "/auth/planner/link";
    private static final String CODE = "c".repeat(43);
    private static final String VERIFIER = "v".repeat(43);
    private static final String SUBJECT = "S".repeat(43);
    private static final String BODY = "{\"code\":\"" + CODE + "\",\"verifier\":\"" + VERIFIER + "\"}";
    @Autowired MockMvc mvc;
    @Autowired JwtProvider jwt;
    @Autowired ObjectMapper json;
    @Autowired UserService accounts;
    @Autowired PasswordEncoder encoder;
    @MockitoBean PlannerClient client;
    @MockitoBean UserRepository users;
    @MockitoBean RefreshTokenRepository refresh;
    @MockitoBean OAuth2SuccessHandler oauth;
    private User user;
    private String auth;

    @BeforeEach
    void setup() {
        user = User.builder().id(1L).email("existing@example.org").nickname("기존").build();
        auth = "Bearer " + jwt.createAccessToken(1L, user.getEmail());
        when(users.existsByIdAndDeletedAtIsNull(1L)).thenAnswer(i -> !user.isDeleted());
        when(users.findWithLockById(1L)).thenReturn(Optional.of(user));
        when(users.findById(1L)).thenReturn(Optional.of(user));
        when(users.findWithLockByPlannerSubject(SUBJECT)).thenAnswer(i ->
                SUBJECT.equals(user.getPlannerSubject()) ? Optional.of(user) : Optional.empty());
        when(client.exchange(CODE, VERIFIER)).thenReturn(new PlannerClient.Identity(SUBJECT, "플래너"));
    }

    private MockHttpServletRequestBuilder exchange() {
        return post(EXCHANGE).contentType("application/json").header("X-Requested-With", "fetch").content(BODY);
    }

    private MockHttpServletRequestBuilder link(String key, long userId) {
        return post(LINK).contentType("application/json").header("Authorization", auth)
                .content("{\"pending\":\"" + key + "\",\"userId\":" + userId + "}");
    }

    private String start() throws Exception {
        var result = mvc.perform(exchange()).andExpect(status().isOk()).andExpect(header().doesNotExist("Set-Cookie"))
                .andExpect(jsonPath("$.nickname").value("플래너")).andExpect(jsonPath("$.subject").doesNotExist())
                .andExpect(jsonPath("$.accessToken").doesNotExist()).andReturn();
        return json.readTree(result.getResponse().getContentAsByteArray()).get("pending").asText();
    }

    @Test
    void explicitLinkLoginAndUnlinkNeverReplaceRefreshCookie() throws Exception {
        String key = start();
        assertNull(user.getPlannerSubject());
        mvc.perform(link(key, 2)).andExpect(status().isConflict());
        mvc.perform(link(key, 1)).andExpect(status().isNoContent());
        assertEquals(SUBJECT, user.getPlannerSubject());
        mvc.perform(link(key, 1)).andExpect(status().isBadRequest());
        mvc.perform(get(LINK).header("Authorization", auth)).andExpect(jsonPath("$.linked").value(true));
        var login = mvc.perform(exchange()).andExpect(status().isOk()).andExpect(header().doesNotExist("Set-Cookie"))
                .andExpect(jsonPath("$.pending").doesNotExist()).andExpect(jsonPath("$.refreshToken").doesNotExist()).andReturn();
        String token = json.readTree(login.getResponse().getContentAsByteArray()).get("accessToken").asText();
        assertTrue(jwt.validate(token));
        assertEquals("access", jwt.getType(token));
        assertEquals(1L, jwt.getUserId(token));
        mvc.perform(exchange().header("Authorization", auth)).andExpect(status().isOk());
        mvc.perform(delete(LINK).header("Authorization", auth)).andExpect(status().isNoContent());
        mvc.perform(get(LINK).header("Authorization", auth)).andExpect(jsonPath("$.linked").value(false));
        verify(users, never()).findByEmail(any());
        verify(users, never()).save(any());
        verifyNoInteractions(refresh);
    }

    @Test
    void rejectsUnauthenticatedLinksAndMalformedExchangeBeforeNetwork() throws Exception {
        mvc.perform(get(LINK)).andExpect(status().isUnauthorized());
        mvc.perform(post(LINK)).andExpect(status().isUnauthorized());
        mvc.perform(delete(LINK)).andExpect(status().isUnauthorized());
        mvc.perform(exchange().header("Authorization", "Basic invalid")).andExpect(status().isUnauthorized());
        mvc.perform(exchange().header("Authorization", "Bearer invalid")).andExpect(status().isUnauthorized());
        mvc.perform(post(EXCHANGE).contentType("application/json").content(BODY)).andExpect(status().isBadRequest());
        mvc.perform(exchange().contentType("text/plain")).andExpect(status().isUnsupportedMediaType());
        mvc.perform(exchange().content(BODY.replace(CODE, "short"))).andExpect(status().isBadRequest());
        mvc.perform(exchange().content(BODY.replace(VERIFIER, "+".repeat(43)))).andExpect(status().isBadRequest());
        verifyNoInteractions(client);
    }

    @Test
    void refusesAccountSwapAndDeletedUsers() throws Exception {
        user.setPlannerSubject(SUBJECT);
        when(users.existsByIdAndDeletedAtIsNull(2L)).thenReturn(true);
        String other = "Bearer " + jwt.createAccessToken(2L, "another@example.org");
        mvc.perform(exchange().header("Authorization", other)).andExpect(status().isConflict())
                .andExpect(header().doesNotExist("Set-Cookie")).andExpect(jsonPath("$.accessToken").doesNotExist());
        user.setDeletedAt(LocalDateTime.now());
        mvc.perform(exchange()).andExpect(status().isUnauthorized());
        mvc.perform(get(LINK).header("Authorization", auth)).andExpect(status().isUnauthorized());
    }

    @Test
    void neitherSideCanBeOverwritten() throws Exception {
        String key = start();
        String second = start();
        user.setPlannerSubject("a".repeat(43));
        mvc.perform(link(key, 1)).andExpect(status().isConflict());
        assertEquals("a".repeat(43), user.getPlannerSubject());
        user.setPlannerSubject(null);
        when(users.findWithLockByPlannerSubject(SUBJECT)).thenReturn(Optional.of(User.builder().id(2L).build()));
        mvc.perform(link(second, 1)).andExpect(status().isConflict());
        assertNull(user.getPlannerSubject());
    }

    @Test
    void disabledAndUpstreamFailureDoNotIssueCredentials() throws Exception {
        doThrow(new PlannerClient.Unavailable()).when(client).requireEnabled();
        when(client.exchange(CODE, VERIFIER)).thenThrow(new PlannerClient.Unavailable());
        mvc.perform(exchange()).andExpect(status().isServiceUnavailable()).andExpect(header().doesNotExist("Set-Cookie"));
        mvc.perform(link(CODE, 1)).andExpect(status().isServiceUnavailable());
        mvc.perform(get(LINK).header("Authorization", auth)).andExpect(status().isServiceUnavailable());
        mvc.perform(delete(LINK).header("Authorization", auth)).andExpect(status().isServiceUnavailable());
        verify(users, never()).findWithLockByPlannerSubject(any());
    }

    @Test
    void changingPasswordAndWithdrawalClearLink() {
        user.setPassword(encoder.encode("oldPassword1"));
        user.setPlannerSubject(SUBJECT);
        var req = new ChangePasswordRequest();
        req.setCurrentPassword("oldPassword1");
        req.setNewPassword("newPassword2");
        accounts.changePassword(1L, req);
        assertNull(user.getPlannerSubject());
        user.setPlannerSubject(SUBJECT);
        accounts.deleteAccount(1L);
        assertNull(user.getPlannerSubject());
        assertTrue(user.isDeleted());
    }
}
