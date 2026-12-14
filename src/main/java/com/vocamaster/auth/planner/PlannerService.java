package com.vocamaster.auth.planner;

import com.vocamaster.auth.JwtProvider;
import com.vocamaster.auth.dto.TokenResponse;
import com.vocamaster.common.exception.ConflictException;
import com.vocamaster.common.exception.UnauthorizedException;
import com.vocamaster.user.User;
import com.vocamaster.user.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Optional;

@Service
@RequiredArgsConstructor
class PlannerService {
    private final UserRepository users;
    private final JwtProvider jwt;
    private final PlannerPendingStore pending;

    @Transactional
    public Optional<TokenResponse> login(String subject, Long activeUserId) {
        return users.findWithLockByPlannerSubject(subject).map(user -> {
            if (user.isDeleted()) throw new UnauthorizedException("탈퇴한 계정입니다");
            if (activeUserId != null && !user.getId().equals(activeUserId)) {
                throw new ConflictException("다른 단어장 계정에 연결되어 있습니다");
            }
            return new TokenResponse(jwt.createPlannerAccessToken(user.getId(), user.getEmail()));
        });
    }

    @Transactional
    public void link(Long activeUserId, Long confirmedUserId, String key) {
        if (!activeUserId.equals(confirmedUserId)) throw new ConflictException("로그인한 계정이 변경되었습니다");
        User user = activeUserWithLock(activeUserId);
        String subject = pending.consume(key, activeUserId);
        if (user.getPlannerSubject() != null || users.findWithLockByPlannerSubject(subject).isPresent()) {
            throw new ConflictException("이미 연결된 계정입니다");
        }
        user.setPlannerSubject(subject);
    }

    @Transactional(readOnly = true)
    public boolean linked(Long userId) {
        return users.findById(userId).filter(user -> !user.isDeleted())
                .orElseThrow(() -> new UnauthorizedException("유효하지 않은 계정입니다"))
                .getPlannerSubject() != null;
    }

    @Transactional
    public void unlink(Long userId) {
        activeUserWithLock(userId).setPlannerSubject(null);
    }

    private User activeUserWithLock(Long userId) {
        return users.findWithLockById(userId).filter(user -> !user.isDeleted())
                .orElseThrow(() -> new UnauthorizedException("유효하지 않은 계정입니다"));
    }
}
