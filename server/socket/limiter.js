// A tiny per-connection rate limiter for socket events (Phase 31).
//   const allow = createLimiter(10, 5000);   // at most 10 events per 5 seconds
//   if (!allow()) return;                     // too many: ignore this event
const createLimiter = (maxCount, windowMs) => {
  let windowStart = Date.now();
  let count = 0;
  return () => {
    const now = Date.now();
    if (now - windowStart >= windowMs) {
      windowStart = now;
      count = 0;
    }
    count += 1;
    return count <= maxCount;
  };
};

module.exports = { createLimiter };
