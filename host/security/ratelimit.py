import time


class TokenBucket:
    def __init__(self, rate: float, burst: float):
        self.rate, self.burst = rate, burst
        self.tokens, self.t = burst, time.monotonic()

    def allow(self, cost: float = 1.0) -> bool:
        now = time.monotonic()
        self.tokens = min(self.burst, self.tokens + (now - self.t) * self.rate)
        self.t = now
        if self.tokens >= cost:
            self.tokens -= cost
            return True
        return False


class RateLimiter:
    """Per-key token buckets (e.g. per client IP)."""
    def __init__(self, rate: float, burst: float):
        self.rate, self.burst, self.buckets = rate, burst, {}

    def allow(self, key: str) -> bool:
        if len(self.buckets) > 2000:
            self.buckets.clear()
        return self.buckets.setdefault(key, TokenBucket(self.rate, self.burst)).allow()
