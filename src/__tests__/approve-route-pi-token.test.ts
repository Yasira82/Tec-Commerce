/**
 * The approve route passes Pi's access token through to the gateway (Tec-core-backend #589)
 * and still accepts an approve without it while the payment service allows that.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const GW = 'https://api.example.com';

// A minimal request: the route reads only its session cookie and its JSON body.
const req = (body: unknown) => ({
  cookies: { get: (name: string) => (name === 'tec_access_token' ? { value: 'tec-session' } : undefined) },
  json:    async () => body,
}) as never;

let fetchSpy: ReturnType<typeof vi.spyOn>;
let errorSpy: ReturnType<typeof vi.spyOn>;
let logSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.resetModules();
  process.env.API_GATEWAY_URL = GW;
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ ok: true }), { status: 200 }));
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  logSpy   = vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); });

const route = async () => (await import('@/app/api/bff/payment/approve/route')).POST;

describe('POST /api/bff/payment/approve — pi_access_token', () => {
  it('forwards pi_access_token to the gateway with the approve', async () => {
    const res = await (await route())(req({ payment_id: 'p1', pi_payment_id: 'pi1', pi_access_token: 'pi-token-abc' }));
    expect(res.status).toBe(200);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${GW}/api/payment/approve`);
    expect(JSON.parse(String(init.body))).toEqual({ payment_id: 'p1', pi_payment_id: 'pi1', pi_access_token: 'pi-token-abc' });
  });

  it('still forwards an approve without it (older clients), with no pi_access_token key', async () => {
    const res = await (await route())(req({ payment_id: 'p1', pi_payment_id: 'pi1' }));
    expect(res.status).toBe(200);
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ payment_id: 'p1', pi_payment_id: 'pi1' });
  });

  it('refuses an empty or over-long token before calling the gateway', async () => {
    for (const bad of ['', 'x'.repeat(4097), 42]) {
      const res = await (await route())(req({ payment_id: 'p1', pi_payment_id: 'pi1', pi_access_token: bad }));
      expect(res.status).toBe(400);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('never puts the token in its answer or its logs when the gateway refuses', async () => {
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ code: 'PI_PAYER_MISMATCH' }), { status: 403 }));
    const res = await (await route())(req({ payment_id: 'p1', pi_payment_id: 'pi1', pi_access_token: 'secret-pi-token' }));
    expect(res.status).toBe(403);
    expect(JSON.stringify(await res.json())).not.toContain('secret-pi-token');
    const logged = JSON.stringify([...errorSpy.mock.calls, ...logSpy.mock.calls]);
    expect(logged).not.toContain('secret-pi-token');
  });

  it('never echoes the token in a validation error', async () => {
    const long = 'secret-' + 'y'.repeat(4100);
    const res = await (await route())(req({ payment_id: 'p1', pi_payment_id: 'pi1', pi_access_token: long }));
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).not.toContain('secret-');
  });
});
