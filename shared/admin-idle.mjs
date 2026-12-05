/** Pure idle-timeout rule for the administrator dashboard. The server still verifies every request. */
export const ADMIN_IDLE_LIMIT_MS = 15 * 60 * 1000;
export function adminIdleExpired({ lastActivityAt, now = Date.now(), limitMs = ADMIN_IDLE_LIMIT_MS } = {}) {
  if (!Number.isFinite(lastActivityAt) || !Number.isFinite(now) || !Number.isFinite(limitMs) || limitMs <= 0) return true;
  if (now < lastActivityAt) return false;
  return now - lastActivityAt >= limitMs;
}
