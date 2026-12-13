/**
 * Commerce's refresh, the whole cycle (13 Dec 2026; review of #101).
 *
 * The route sent the refresh token in the BODY; auth-service reads it from
 * `Authorization: Bearer` only (tec-auth-service `auth.controller.ts`), so every refresh
 * was refused — and `app/page.tsx` calls this route on every 401.
 *
 * Run against the REAL pi-login and refresh routes with only the gateway stubbed. The
 * gateway stub behaves like auth-service: it reads the refresh token from Authorization,
 * accepts each refresh token ONCE (single-use rotation), and answers with a new pair.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const USER = { id: 'u-1', piUsername: 'pioneer' };
type Jar = Record<string, string>;

let issued = 0;
let spent: Set<string>;
let authHeaders: string[];
/** What the gateway's refresh does next: 'auth' = behave like auth-service; otherwise a fixed answer. */
let mode: 'auth' | 401 | 403 | 400 | 503 | 500 | 429 | 404 | 'timeout' | 'network' | 'access-only';

function gateway() {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url.endsWith('/api/v1/auth/pi-login')) {
      issued += 1;
      return Response.json({ success: true, isNewUser: false, user: USER,
        tokens: { accessToken: `access-${issued}`, refreshToken: `refresh-${issued}` } });
    }
    if (url.endsWith('/api/v1/auth/refresh')) {
      const auth = new Headers(init.headers).get('authorization') ?? '';
      authHeaders.push(auth);
      if (mode === 'timeout') throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
      if (mode === 'network') throw new TypeError('fetch failed');
      if (typeof mode === 'number') return Response.json({ message: 'x' }, { status: mode });
      if (mode === 'access-only') return Response.json({ token: 'access-only' });
      // auth-service: the refresh token is the Bearer value, single-use.
      const presented = auth.replace(/^Bearer /, '');
      if (!presented.startsWith('refresh-') || spent.has(presented)) {
        return Response.json({ message: 'Invalid or expired refresh token' }, { status: 401 });
      }
      spent.add(presented);
      issued += 1;
      return Response.json({ token: `access-${issued}`, refreshToken: `refresh-${issued}`, user: { id: 'u-1' } });
    }
    throw new Error(`unexpected ${url}`);
  }));
}

/** Set-Cookie → the browser's jar (a cookie set to '' with Max-Age=0 is removed). */
function absorb(jar: Jar, res: Response) {
  for (const c of res.headers.getSetCookie()) {
    const [pair, ...attrs] = c.split(';');
    const name = pair!.slice(0, pair!.indexOf('='));
    const value = decodeURIComponent(pair!.slice(pair!.indexOf('=') + 1));
    if (attrs.some((a) => /max-age=0/i.test(a.trim()))) delete jar[name]; else jar[name] = value;
  }
}

async function call(path: string, jar: Jar, body?: unknown) {
  vi.stubEnv('API_GATEWAY_URL', 'https://gateway.test');
  vi.resetModules();
  const mod = await import(`../app/api/auth/${path}/route`);
  const req = new NextRequest(`https://commerce.tecosystem.app/api/auth/${path}`, {
    method: 'POST', ...(body !== undefined && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  });
  for (const [k, v] of Object.entries(jar)) req.cookies.set(k, v);
  return mod.POST(req) as Promise<Response>;
}

async function signedIn(): Promise<Jar> {
  const jar: Jar = {};
  const res = await call('pi-login', jar, { accessToken: 'pi-token' });
  expect(res.status).toBe(200);
  absorb(jar, res);
  return jar;
}

beforeEach(() => {
  issued = 0; spent = new Set(); authHeaders = []; mode = 'auth';
  vi.spyOn(console, 'error').mockImplementation(() => {});
  gateway();
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('the full cycle: sign in → refresh → refresh again', () => {
  it('sends the refresh token from the cookie in Authorization — not the access token, not the body', async () => {
    const jar = await signedIn();
    expect(jar.tec_refresh_token).toBe('refresh-1');
    const res = await call('refresh', jar);
    expect(res.status).toBe(200);
    expect(authHeaders).toEqual(['Bearer refresh-1']);
  });

  it('writes BOTH new tokens; the refresh token stays HttpOnly; the body carries the access token only', async () => {
    const jar = await signedIn();
    const res = await call('refresh', jar);
    const set = res.headers.getSetCookie();
    expect(set.find((c) => c.startsWith('tec_access_token='))).toMatch(/^tec_access_token=access-2;/);
    const refresh = set.find((c) => c.startsWith('tec_refresh_token='));
    expect(refresh).toMatch(/^tec_refresh_token=refresh-2;/);
    expect(refresh).toMatch(/HttpOnly/i);
    expect(refresh).toMatch(/Max-Age=604800/i);
    expect(await res.json()).toEqual({ token: 'access-2' });
  });

  it('the rotated refresh token is the one used next — two refreshes in a row both succeed', async () => {
    const jar = await signedIn();
    absorb(jar, await call('refresh', jar));
    const second = await call('refresh', jar);
    expect(second.status).toBe(200);
    expect(authHeaders).toEqual(['Bearer refresh-1', 'Bearer refresh-2']);
    absorb(jar, second);
    expect(jar.tec_access_token).toBe('access-3');
  });

  it('the session is kept whole: tec_user and tec_csrf re-issued unchanged', async () => {
    const jar = await signedIn();
    const before = { user: jar.tec_user, csrf: jar.tec_csrf };
    absorb(jar, await call('refresh', jar));
    expect(jar.tec_user).toBe(before.user);
    expect(jar.tec_csrf).toBe(before.csrf);
    expect(JSON.parse(jar.tec_user!)).toEqual(USER);
  });

  it('a spent refresh token is refused — 401, and nothing is written', async () => {
    const jar = await signedIn();
    const stale = { ...jar };
    absorb(jar, await call('refresh', jar));             // refresh-1 spent, jar now holds refresh-2
    const res = await call('refresh', stale);             // replay of refresh-1
    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});

describe('refused → 401; temporary → 503 + Retry-After; nothing written or cleared', () => {
  for (const status of [401, 403, 400] as const) {
    it(`gateway ${status} → 401, no cookie`, async () => {
      const jar = await signedIn();
      mode = status;
      const res = await call('refresh', jar);
      expect(res.status).toBe(401);
      expect(res.headers.getSetCookie()).toEqual([]);
    });
  }
  for (const m of [503, 500, 429, 404, 'timeout', 'network', 'access-only'] as const) {
    it(`${m} → 503 + Retry-After, the session cookies untouched`, async () => {
      const jar = await signedIn();
      const before = { ...jar };
      mode = m;
      const res = await call('refresh', jar);
      expect(res.status).toBe(503);
      expect(res.headers.get('Retry-After')).toBe('5');
      expect(res.headers.getSetCookie()).toEqual([]);
      absorb(jar, res);
      expect(jar).toEqual(before);
    });
  }
  it('no refresh cookie → 401 and nothing sent', async () => {
    const res = await call('refresh', { tec_access_token: 'a' });
    expect(res.status).toBe(401);
    expect(authHeaders).toEqual([]);
  });
});

describe('signing out clears the refresh token, with the attributes it was created with', () => {
  it('logout → the browser no longer holds tec_refresh_token: cleared host-only, Path=/, Secure, SameSite=None, Partitioned, HttpOnly', async () => {
    const jar = await signedIn();
    const created = (await call('pi-login', {}, { accessToken: 'pi' })).headers.getSetCookie().find((c) => c.startsWith('tec_refresh_token='))!;
    const res = await call('logout', jar);
    const cleared = res.headers.getSetCookie().find((c) => c.startsWith('tec_refresh_token='));
    expect(cleared).toMatch(/Max-Age=0/i);
    for (const attr of [/Path=\//i, /Secure/i, /SameSite=none/i, /Partitioned/i, /HttpOnly/i]) {
      expect(created).toMatch(attr);
      expect(cleared).toMatch(attr);
    }
    expect(created).not.toMatch(/Domain=/i);
    expect(cleared).not.toMatch(/Domain=/i);
    absorb(jar, res);
    expect(jar.tec_refresh_token).toBeUndefined();
    const after = await call('refresh', jar);
    expect(after.status).toBe(401);                       // the BROWSER holds nothing to bring the session back
  });

  // KNOWN GAP (recorded, not fixed here): logout clears the cookie, but auth-service does not
  // REVOKE the refresh token (REFRESH_ROTATION_DESIGN.md: «Logout never revokes a refresh
  // token»). A copy of the token value taken before the sign-out still refreshes until it
  // expires. The fix belongs in auth-service (a revoke on logout) and in this route calling it.
  it('the SAME token, presented again after logout, is still accepted — no server-side revocation yet', async () => {
    const jar = await signedIn();
    const copied = jar.tec_refresh_token!;                // a copy taken before the sign-out
    absorb(jar, await call('logout', jar));
    const replay = await call('refresh', { ...jar, tec_refresh_token: copied });
    expect(replay.status).toBe(200);
  });
});

describe('KNOWN GAP (recorded, not fixed here): tec_user after auth-service moves the session', () => {
  // auth-service may move a session that sat on a duplicate account to the Pioneer's OLDEST
  // account, and says which in `user.id` (tec-core-backend #395/#396). The Hub follows it
  // (`withAccountId`); this route re-issues tec_user exactly as it was. This test shows the
  // gap: after such a refresh the new tokens are for the oldest account, tec_user still
  // names the duplicate. A separate issue; see PR #101.
  it('the refresh answers for account u-oldest; tec_user still says u-1', async () => {
    const jar = await signedIn();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ token: 'access-x', refreshToken: 'refresh-x', user: { id: 'u-oldest' } })));
    const res = await call('refresh', jar);
    expect(res.status).toBe(200);
    absorb(jar, res);
    expect(JSON.parse(jar.tec_user!).id).toBe('u-1');
  });
});
