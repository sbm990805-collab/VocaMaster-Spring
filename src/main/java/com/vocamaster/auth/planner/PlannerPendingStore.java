package com.vocamaster.auth.planner;

import com.vocamaster.common.exception.BadRequestException;
import com.vocamaster.common.exception.ConflictException;
import com.vocamaster.common.exception.TooManyRequestsException;
import org.springframework.stereotype.Component;

import java.security.SecureRandom;
import java.time.Duration;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;
import java.util.function.LongSupplier;

@Component
class PlannerPendingStore {
    private static final long TTL = Duration.ofMinutes(5).toNanos();
    private final Map<String, Entry> entries = new HashMap<>();
    private final SecureRandom random = new SecureRandom();
    private final LongSupplier nanoTime;
    private final int capacity;

    private record Entry(String subject, Long activeUserId, long issuedAt) {}

    PlannerPendingStore() {
        this(System::nanoTime, 2048);
    }

    PlannerPendingStore(LongSupplier nanoTime, int capacity) {
        this.nanoTime = nanoTime;
        this.capacity = capacity;
    }

    synchronized String issue(String subject, Long activeUserId) {
        long now = nanoTime.getAsLong();
        entries.values().removeIf(entry -> now - entry.issuedAt() >= TTL);
        if (entries.size() >= capacity) throw new TooManyRequestsException("잠시 후 다시 시도해 주세요", 60);
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String key = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        entries.put(key, new Entry(subject, activeUserId, now));
        return key;
    }

    synchronized String consume(String key, Long userId) {
        Entry entry = entries.remove(key);
        if (entry == null || nanoTime.getAsLong() - entry.issuedAt() >= TTL) {
            throw new BadRequestException("연결 요청이 만료되었거나 올바르지 않습니다");
        }
        if (entry.activeUserId() != null && !entry.activeUserId().equals(userId)) {
            throw new ConflictException("로그인한 계정이 변경되었습니다");
        }
        return entry.subject();
    }
}
