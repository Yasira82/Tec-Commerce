// @vitest-environment node
/**
 * R5 — a buyer's review of a delivered order.
 *
 * The page posted to /api/bff/commerce/orders/{id}/review, which did not exist (404, and
 * the page showed nothing). The only review route lived at products/[id]/review and read
 * the order id from an `orders` segment its own path does not have, so it could never
 * succeed. commerce-service's endpoint is POST /commerce/orders/:id/review: the buyer is
 * read from the token, the body is { rating 1–5, comment 1–2000 }.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('jose', () => ({ jwtVerify: vi.fn() }));
import { jwtVerify } from 'jose';

const FALLBACK = "We couldn't confirm your review was saved. Check the order before trying again.";
const ORDER = '11111111-2222-4333-8444-555555555555';
const answer = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
const unparseable = (status: number) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => { throw new SyntaxError('Unexpected token <'); } }) as unknown as Response;

beforeEach(() => {
  vi.resetModules();
  process.env.API_GATEWAY_URL = 'https://gw';
  process.env.JWT_SECRET = 'test-secret-32chars-exactly-ok';
  vi.mocked(jwtVerify).mockResolvedValue({ payload: { sub: 'buyer-1' } } as never);
});
afterEach(() => vi.unstubAllGlobals());

const req = (id: string, body: unknown) => {
  const r = new NextRequest(`https://commerce.tecosystem.app/api/bff/commerce/orders/${id}/review`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  r.cookies.set('tec_access_token', 'tok');
  return r;
};

async function post(id: string, body: unknown) {
  const { POST } = await import('@/app/api/bff/commerce/orders/[id]/review/route');
  const res = await POST(req(id, body));
  return { status: res.status, body: await res.json() as Record<string, unknown> };
}

describe('POST /api/bff/commerce/orders/:id/review — the route that exists', () => {
  it('carries rating + comment to commerce-service, with the token and without buyer_id', async () => {
    const fetchMock = vi.fn(async (_u: RequestInfo | URL, _i?: RequestInit) =>
      answer(201, { success: true, data: { review: { id: 'r1', rating: 4 } } }));
    vi.stubGlobal('fetch', fetchMock);

    const r = await post(ORDER, { rating: 4, comment: 'Good' });

    expect(r.status).toBe(200);
    expect(r.body).toEqual({ review: { id: 'r1', rating: 4 } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://gw/api/commerce/orders/${ORDER}/review`);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    // identity is the token's; nothing in the body names the buyer
    expect(JSON.parse(String(init.body))).toEqual({ rating: 4, comment: 'Good' });
  });

  it('accepts a comment up to 2000 characters, as commerce-service does', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(201, { data: { review: { id: 'r' } } })));
    expect((await post(ORDER, { rating: 5, comment: 'x'.repeat(2000) })).status).toBe(200);
  });

  it.each([
    ['a rating of 0', { rating: 0, comment: 'x' }],
    ['a rating of 6', { rating: 6, comment: 'x' }],
    ['a fractional rating', { rating: 4.5, comment: 'x' }],
    ['an empty comment', { rating: 5, comment: '' }],
    ['a comment over 2000', { rating: 5, comment: 'x'.repeat(2001) }],
  ])('rejects %s with 400, and sends nothing', async (_n, body) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect((await post(ORDER, body)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an order id that is not a UUID with 400, and sends nothing', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect((await post('not-a-uuid', { rating: 5, comment: 'x' })).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('R5-2 — commerce-service answers keep their status, and their message when it is safe', () => {
  it.each([
    [400, 'Order not delivered yet'],
    [400, 'Not your order'],
    [404, 'Order not found'],
    [409, 'Already reviewed'],
  ])('%i «%s» → the same status and message', async (status, message) => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(status, { message })));
    const r = await post(ORDER, { rating: 5, comment: 'x' });
    expect(r.status).toBe(status);
    expect(r.body.message).toBe(message);
  });

  it('a 4xx without a message keeps its status and gets the fallback text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(409, {})));
    const r = await post(ORDER, { rating: 5, comment: 'x' });
    expect(r.status).toBe(409);
    expect(r.body.message).toBe(FALLBACK);
  });

  it('a 4xx whose body cannot be parsed keeps its status and gets the fallback text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => unparseable(400)));
    const r = await post(ORDER, { rating: 5, comment: 'x' });
    expect(r.status).toBe(400);
    expect(r.body.message).toBe(FALLBACK);
  });

  it('a 4xx message that is not a short string is not passed on', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(400, { message: 'x'.repeat(500) })));
    expect((await post(ORDER, { rating: 5, comment: 'x' })).body.message).toBe(FALLBACK);
    vi.stubGlobal('fetch', vi.fn(async () => answer(400, { message: { detail: 'object' } })));
    expect((await post(ORDER, { rating: 5, comment: 'x' })).body.message).toBe(FALLBACK);
  });

  it.each([301, 302, 304, 307])('a %i with a message → 502 and the fallback text, never the message', async (status) => {
    const fetchMock = vi.fn(async () => answer(status, { message: 'Moved to /internal/admin' }));
    vi.stubGlobal('fetch', fetchMock);
    const r = await post(ORDER, { rating: 5, comment: 'x' });
    expect(r.status).toBe(502);
    expect(r.body.message).toBe(FALLBACK);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('R5-3 — the network and the server', () => {
  it('a 500 with a message → 500, and the internal message is NOT passed on', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(500, { message: 'PrismaClientKnownRequestError: P2002 on reviews_order_id_key' })));
    const r = await post(ORDER, { rating: 5, comment: 'x' });
    expect(r.status).toBe(500);
    expect(r.body.message).toBe(FALLBACK);
    expect(JSON.stringify(r.body)).not.toContain('Prisma');
  });

  it('a 500 without a message → 500 and the fallback text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(500, {})));
    const r = await post(ORDER, { rating: 5, comment: 'x' });
    expect(r.status).toBe(500);
    expect(r.body.message).toBe(FALLBACK);
  });

  it('a 500 whose body cannot be parsed → 500 and the fallback text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => unparseable(502)));
    const r = await post(ORDER, { rating: 5, comment: 'x' });
    expect(r.status).toBe(502);
    expect(r.body.message).toBe(FALLBACK);
  });

  it('a gateway timeout → 504 and the fallback text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); }));
    const r = await post(ORDER, { rating: 5, comment: 'x' });
    expect(r.status).toBe(504);
    expect(r.body.message).toBe(FALLBACK);
  });

  it('a network failure → 502 and the fallback text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    const r = await post(ORDER, { rating: 5, comment: 'x' });
    expect(r.status).toBe(502);
    expect(r.body.message).toBe(FALLBACK);
  });

  it('the request to commerce-service carries a timeout', async () => {
    const fetchMock = vi.fn(async (_u: RequestInfo | URL, _i?: RequestInit) => answer(201, { data: { review: {} } }));
    vi.stubGlobal('fetch', fetchMock);
    await post(ORDER, { rating: 5, comment: 'x' });
    expect((fetchMock.mock.calls[0][1] as RequestInit).signal).toBeInstanceOf(AbortSignal);
  });

  it('each failure sends the review to commerce-service exactly once — the route never retries', async () => {
    for (const make of [
      () => answer(500, {}),
      () => unparseable(502),
      () => { throw new TypeError('fetch failed'); },
      () => { throw new DOMException('timeout', 'TimeoutError'); },
    ]) {
      const fetchMock = vi.fn(async () => make());
      vi.stubGlobal('fetch', fetchMock);
      await post(ORDER, { rating: 5, comment: 'x' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });
});

describe('R5-1 — the route that could never succeed is gone', () => {
  it('products/[id]/review no longer exists', () => {
    expect(existsSync(join(process.cwd(), 'src/app/api/bff/commerce/products/[id]/review/route.ts'))).toBe(false);
  });
});
