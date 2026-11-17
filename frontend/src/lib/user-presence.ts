export const PRESENCE_HEARTBEAT_MS = 10_000;
export const PRESENCE_TIMEOUT_MS = 30_000;
export const ADMIN_PRESENCE_POLL_MS = 5_000;
export const PRESENCE_RETRY_MAX_MS = 60_000;

export function getPresenceRetryDelay(baseDelay: number, consecutiveFailures: number): number {
  const exponent = Math.min(Math.max(0, consecutiveFailures), 10);
  return Math.min(baseDelay * 2 ** exponent, PRESENCE_RETRY_MAX_MS);
}
