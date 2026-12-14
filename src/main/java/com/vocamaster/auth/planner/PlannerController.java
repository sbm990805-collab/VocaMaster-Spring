package com.vocamaster.auth.planner;

import com.fasterxml.jackson.databind.JsonNode;
import com.vocamaster.common.CurrentUser;
import com.vocamaster.common.ErrorResponse;
import com.vocamaster.common.exception.BadRequestException;
import com.vocamaster.common.exception.UnauthorizedException;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/auth/planner")
@RequiredArgsConstructor
public class PlannerController {
    private final PlannerClient client;
    private final PlannerService service;
    private final PlannerPendingStore pending;

    record PendingResponse(String pending, String nickname) {}
    record LinkStatus(boolean linked) {}

    @PostMapping(value = "/exchange", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<?> exchange(@RequestBody JsonNode body,
            @RequestHeader(value = "X-Requested-With", required = false) String requestedWith,
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization) {
        if (!"fetch".equals(requestedWith)) throw new BadRequestException("올바르지 않은 연결 요청입니다");
        Long activeUserId = CurrentUser.tryGetId();
        if (authorization != null && activeUserId == null) throw new UnauthorizedException("유효하지 않은 인증입니다");

        // 외부 요청을 완료한 뒤 DB 트랜잭션을 시작한다. 탭 전용 로그인은 기존 refresh 쿠키를 변경하지 않는다.
        var identity = client.exchange(token(body, "code"), token(body, "verifier"));
        var login = service.login(identity.subject(), activeUserId);
        if (login.isPresent()) return ResponseEntity.ok(login.get());
        return ResponseEntity.ok(new PendingResponse(pending.issue(identity.subject(), activeUserId), identity.nickname()));
    }

    @PostMapping(value = "/link", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Void> link(@RequestBody JsonNode body) {
        client.requireEnabled();
        JsonNode userId = body.path("userId");
        if (!userId.isIntegralNumber() || !userId.canConvertToLong() || userId.longValue() <= 0) {
            throw new BadRequestException("사용자 번호가 올바르지 않습니다");
        }
        service.link(CurrentUser.getId(), userId.longValue(), token(body, "pending"));
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/link")
    public LinkStatus status() {
        client.requireEnabled();
        return new LinkStatus(service.linked(CurrentUser.getId()));
    }

    @DeleteMapping("/link")
    public ResponseEntity<Void> unlink() {
        client.requireEnabled();
        service.unlink(CurrentUser.getId());
        return ResponseEntity.noContent().build();
    }

    private String token(JsonNode body, String key) {
        String value = body.path(key).textValue();
        if (value == null || !value.matches(PlannerClient.TOKEN_PATTERN)) {
            throw new BadRequestException("올바르지 않은 연결 요청입니다");
        }
        return value;
    }

    @ExceptionHandler(PlannerClient.Unavailable.class)
    public ResponseEntity<ErrorResponse> unavailable() {
        return ResponseEntity.status(503)
                .body(ErrorResponse.of(503, "PLANNER_UNAVAILABLE", "현재 펜타스크 연결을 사용할 수 없습니다"));
    }
}
