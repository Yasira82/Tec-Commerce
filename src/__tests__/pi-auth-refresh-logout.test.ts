/**
 * C-5 (tec-core-backend `tec-auth-service/docs/REFRESH_ROTATION_DESIGN.md` §5.3): the browser
 * helper signs out on a REFUSED refresh only — a 401. Before, it called `logout()` on any
 * non-OK answer and on a network error, so a 503 from a busy gateway ended a good session.
 *
 * `refreshAccessToken` / `fetchWithAuth` have no caller in the app today: this removes a trap
 * before anyone wires them in, rather than changing what a person sees.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/sdk', () => ({ default: { clearAuthToken: vi.fn(), payment: { resolveIncomplete: vi.fn() } } }));

type Answer = { status: number; body?: unknown } | 'network';
let calls: string[];

function stub(refresh: Answer) {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    if (url === '/api/auth/refresh') {
      if (refresh === 'network') throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(refresh.body ?? {}), { status: refresh.status });
    }
    return new Response('{}', { status: 200 });
  }));
}

// A sign-out takes one of two shapes across the fleet: the template's logout() calls
// /api/auth/logout; some apps' (Commerce, Assets) clear the session cookies in the browser
// (max-age=0) and leave for the Hub. Either one counts.
let clearedCookies: string[];
// The cookie accessor lives somewhere on document's prototype chain (where depends on the DOM).
const cookieDesc = (() => {
  for (let o: object | null = Object.getPrototypeOf(document); o; o = Object.getPrototypeOf(o)) {
    const d = Object.getOwnPropertyDescriptor(o, 'cookie');
    if (d) return d;
  }
  throw new Error('no document.cookie accessor');
})();
beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  clearedCookies = [];
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: () => cookieDesc.get!.call(document),
    set: (v: string) => { if (/max-age=0/i.test(v)) clearedCookies.push(v.split('=')[0]!); cookieDesc.set!.call(document, v); },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (document as unknown as Record<string, unknown>).cookie;
});

const loggedOut = () => calls.includes('/api/auth/logout') || clearedCookies.includes('tec_access_token');

describe('refreshAccessToken signs out on 401 only (C-5)', () => {
  it('401 → null, and signs out', async () => {
    stub({ status: 401 });
    const { refreshAccessToken } = await import('@/lib-client/pi/pi-auth');
    expect(await refreshAccessToken()).toBeNull();
    expect(loggedOut()).toBe(true);
  });

  // 403 included on purpose: the rule is 401 ONLY, not «any refusal-looking status».
  for (const status of [403, 503, 500, 502, 429, 404]) {
    it(`${status} → null, and the session is kept`, async () => {
      stub({ status });
      const { refreshAccessToken } = await import('@/lib-client/pi/pi-auth');
      expect(await refreshAccessToken()).toBeNull();
      expect(loggedOut()).toBe(false);
    });
  }

  it('a network failure → null, and the session is kept', async () => {
    stub('network');
    const { refreshAccessToken } = await import('@/lib-client/pi/pi-auth');
    expect(await refreshAccessToken()).toBeNull();
    expect(loggedOut()).toBe(false);
  });

  it('200 → the new token, no sign-out', async () => {
    stub({ status: 200, body: { token: 'new-access' } });
    const { refreshAccessToken } = await import('@/lib-client/pi/pi-auth');
    expect(await refreshAccessToken()).toBe('new-access');
    expect(loggedOut()).toBe(false);
  });
});
