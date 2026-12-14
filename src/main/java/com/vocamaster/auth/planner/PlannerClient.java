package com.vocamaster.auth.planner;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;
import com.vocamaster.common.exception.BadRequestException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Map;
import java.util.Set;

@Component
class PlannerClient {
    static final String TOKEN_PATTERN = "[A-Za-z0-9_-]{43}";
    private static final Set<String> LOOPBACK = Set.of("localhost", "127.0.0.1", "[::1]");
    private static final ObjectReader JSON = new ObjectMapper().reader()
            .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS, DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY);
    private final RestClient client;
    private final URI endpoint;
    private final String secret;

    record Identity(String subject, String nickname) {}
    static class Unavailable extends RuntimeException {}

    @Autowired
    PlannerClient(@Value("${PLANNER_SSO_ORIGIN:}") String origin, @Value("${VOCA_SSO_SECRET:}") String secret) {
        this(origin, secret, RestClient.builder().requestFactory(requestFactory()));
    }

    PlannerClient(String origin, String secret, RestClient.Builder builder) {
        this.endpoint = secret.matches("[!-~]{32,}") ? endpoint(origin) : null;
        this.secret = secret;
        this.client = builder.build();
    }

    private static JdkClientHttpRequestFactory requestFactory() {
        HttpClient http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).connectTimeout(Duration.ofSeconds(3))
                .followRedirects(HttpClient.Redirect.NEVER).build();
        var factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(Duration.ofSeconds(5));
        return factory;
    }

    private static URI endpoint(String origin) {
        try {
            URI uri = URI.create(origin);
            if (uri.getHost() == null || uri.getRawUserInfo() != null || uri.getRawQuery() != null
                    || uri.getRawFragment() != null || uri.getPort() == 0 || uri.getPort() > 65535
                    || !(uri.getRawPath().isEmpty() || uri.getRawPath().equals("/"))) return null;
            if (!"https".equalsIgnoreCase(uri.getScheme()) && !("http".equalsIgnoreCase(uri.getScheme())
                    && LOOPBACK.contains(uri.getHost()))) return null;
            return uri.resolve("/api/auth/voca/exchange");
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    void requireEnabled() {
        if (endpoint == null) throw new Unavailable();
    }

    Identity exchange(String code, String verifier) {
        requireEnabled();
        try {
            return client.post().uri(endpoint).contentType(MediaType.APPLICATION_JSON)
                    .header("X-Voca-Client", secret).header("X-Requested-With", "fetch")
                    .body(Map.of("code", code, "verifier", verifier))
                    .exchange((request, response) -> {
                        int status = response.getStatusCode().value();
                        if (status == 400 || status == 401 || status == 403 || status == 410 || status == 422) {
                            throw new BadRequestException("연결 요청이 만료되었거나 올바르지 않습니다");
                        }
                        if (status != 200) throw new Unavailable();
                        byte[] bytes = response.getBody().readNBytes(4097);
                        if (bytes.length > 4096) throw new Unavailable();
                        JsonNode body = JSON.readTree(bytes);
                        String subject = body.path("subject").textValue();
                        String nickname = body.path("nickname").textValue();
                        if (subject == null || !subject.matches(TOKEN_PATTERN) || nickname == null
                                || nickname.isBlank() || nickname.length() > 255) throw new Unavailable();
                        return new Identity(subject, nickname);
                    });
        } catch (RestClientException ignored) {
            throw new Unavailable();
        }
    }
}
