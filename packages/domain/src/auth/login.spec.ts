import { describe, expect, it } from 'vitest';
import {
  evaluateLoginAttempt,
  initialLoginLockoutState,
  LOGIN_LOCK_MS,
  LOGIN_MAX_FAILED_ATTEMPTS,
  recordFailedLogin,
  recordSuccessfulLogin,
} from './login.js';

const NOW = 5_000_000;

/**
 * FR-AUTH-08: repeated failed logins lock the account for a cool-down.
 */
describe('FR-AUTH-08 login lockout', () => {
  it('allows attempts before any failures', () => {
    expect(evaluateLoginAttempt(initialLoginLockoutState(), NOW)).toEqual({
      allowed: true,
      retryAtMs: null,
    });
  });

  it('locks after the maximum consecutive failures for the cool-down window', () => {
    let state = initialLoginLockoutState();
    for (let i = 0; i < LOGIN_MAX_FAILED_ATTEMPTS - 1; i++) {
      state = recordFailedLogin(state, NOW + i);
      expect(evaluateLoginAttempt(state, NOW + i).allowed).toBe(true);
    }
    state = recordFailedLogin(state, NOW + 100);
    const locked = evaluateLoginAttempt(state, NOW + 200);
    expect(locked.allowed).toBe(false);
    expect(locked.retryAtMs).toBe(NOW + 100 + LOGIN_LOCK_MS);
  });

  it('allows attempts again once the cool-down has passed', () => {
    let state = initialLoginLockoutState();
    for (let i = 0; i < LOGIN_MAX_FAILED_ATTEMPTS; i++) {
      state = recordFailedLogin(state, NOW);
    }
    expect(evaluateLoginAttempt(state, NOW + LOGIN_LOCK_MS).allowed).toBe(true);
  });

  it('resets the counter on a successful login', () => {
    let state = initialLoginLockoutState();
    state = recordFailedLogin(state, NOW);
    state = recordFailedLogin(state, NOW);
    const cleared = recordSuccessfulLogin(state);
    expect(cleared).toEqual({ failedAttempts: 0, lockedUntilMs: null, lastFailedAtMs: null });
    // The pre-reset state is untouched.
    expect(state.failedAttempts).toBe(2);
  });
});
