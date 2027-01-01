/**
 * Staff login lockout (FR-AUTH-08) as pure transitions.
 * Five consecutive failures lock the account for 15 minutes; success resets the counter.
 */

export const LOGIN_MAX_FAILED_ATTEMPTS = 5;
export const LOGIN_LOCK_MS = 900_000;

export interface LoginLockoutState {
  readonly failedAttempts: number;
  readonly lockedUntilMs: number | null;
  readonly lastFailedAtMs: number | null;
}

export function initialLoginLockoutState(): LoginLockoutState {
  return { failedAttempts: 0, lockedUntilMs: null, lastFailedAtMs: null };
}

export function recordFailedLogin(state: LoginLockoutState, nowMs: number): LoginLockoutState {
  const failedAttempts = state.failedAttempts + 1;
  return {
    failedAttempts,
    lockedUntilMs:
      failedAttempts >= LOGIN_MAX_FAILED_ATTEMPTS ? nowMs + LOGIN_LOCK_MS : state.lockedUntilMs,
    lastFailedAtMs: nowMs,
  };
}

export function recordSuccessfulLogin(_state: LoginLockoutState): LoginLockoutState {
  return initialLoginLockoutState();
}

export function evaluateLoginAttempt(
  state: LoginLockoutState,
  nowMs: number,
): { allowed: boolean; retryAtMs: number | null } {
  if (state.lockedUntilMs !== null && nowMs < state.lockedUntilMs) {
    return { allowed: false, retryAtMs: state.lockedUntilMs };
  }
  return { allowed: true, retryAtMs: null };
}
