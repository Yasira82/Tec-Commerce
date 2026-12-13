/**
 * R5 — the review, from the page to the route that serves it.
 *
 * The old page test answered ANY url containing "/review" with 200, so it passed while
 * every real review got a 404. These tests hand the page's own request to the real
 * route handler (R5-4), so a page that posts to a path no route serves fails here.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, cleanup }            from '@testing-library/react';
import React                                                 from 'react';
import { existsSync }                                        from 'node:fs';
import { join }                                              from 'node:path';
import { NextRequest }                                       from 'next/server';

vi.mock('jose', () => ({ jwtVerify: vi.fn(async () => ({ payload: { sub: 'buyer-1' } })) }));
vi.mock('@/lib-client/hooks/usePiAuth', () => ({ usePiAuth: vi.fn() }));
vi.mock('@/components/ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));
vi.mock('../components/CommerceSkeleton', () => ({ CommerceSkeleton: () => React.createElement('div') }));
vi.mock('../components/ProductsTab', () => ({ ProductsTab: () => React.createElement('div') }));
vi.mock('../components/SellerOrderCard', () => ({ SellerOrderCard: () => React.createElement('div') }));
vi.mock('../components/EditProductModal', () => ({ EditProductModal: () => null }));
vi.mock('../components/AddProductForm', () => ({ AddProductForm: () => null }));
vi.mock('../components/CommerceDrawer', () => ({ CommerceDrawer: () => null }));
// The tab is reduced to two buttons that call onReview — the page's handler is what is tested.
vi.mock('../components/OrdersTab', () => ({
  OrdersTab: ({ onReview, orders }: any) =>
    React.createElement('div', null, ...orders.map((o: any) => React.createElement(React.Fragment, { key: o.id },
      React.createElement('button', { 'data-testid': `review-${o.id}`, onClick: () => onReview(o.id, 4, 'Good') }, 'Review'),
      React.createElement('button', { 'data-testid': `review-twice-${o.id}`, onClick: () => { onReview(o.id, 4, 'Good'); onReview(o.id, 4, 'Good'); } }, 'Twice'),
    ))),
}));

const { usePiAuth } = await import('@/lib-client/hooks/usePiAuth');
const { REVIEW_UNCONFIRMED } = await import('@/lib/commerce/review-text');

const ORDER = '11111111-2222-4333-8444-555555555555';
const REVIEW_URL = `/api/bff/commerce/orders/${ORDER}/review`;

type Gateway = (url: string, init?: RequestInit) => Promise<Response>;
const answer = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

let gateway: Gateway;
let gatewayReviewCalls: { url: string; body: unknown }[];
let pageReviewCalls: { url: string; method?: string; body: unknown }[];

/**
 * The browser's fetch: a list read is answered directly; a review is handed to the REAL
 * route handler, whose own fetch to commerce-service is `gateway`.
 */
function setupFetch() {
  const realFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.startsWith('https://gw/')) {
      if (url.endsWith('/review')) gatewayReviewCalls.push({ url, body: JSON.parse(String(init?.body)) });
      return gateway(url, init);
    }
    if (url.includes('/review')) {
      pageReviewCalls.push({ url, method: init?.method, body: JSON.parse(String(init?.body)) });
      const file = join(process.cwd(), 'src/app', url.replace(ORDER, '[id]'), 'route.ts');
      if (!existsSync(file)) return answer(404, {});
      const { POST } = await import('@/app/api/bff/commerce/orders/[id]/review/route');
      const req = new NextRequest(`https://commerce.tecosystem.app${url}`, {
        method: init?.method, headers: { 'content-type': 'application/json' }, body: String(init?.body),
      });
      req.cookies.set('tec_access_token', 'tok');
      return POST(req) as Promise<Response>;
    }
    if (url.includes('/api/bff/commerce/orders') && !url.includes('role=seller'))
      return answer(200, { orders: [{ id: ORDER, status: 'delivered', productId: 'p1' }] });
    return answer(200, { products: [], orders: [] });
  });
  global.fetch = realFetch as unknown as typeof fetch;
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.API_GATEWAY_URL = 'https://gw';
  process.env.JWT_SECRET = 'test-secret-32chars-exactly-ok';
  gatewayReviewCalls = [];
  pageReviewCalls = [];
  gateway = async () => answer(201, { data: { review: { id: 'r1' } } });
  (usePiAuth as any).mockReturnValue({ user: { id: 'buyer-1', piUsername: 'b' }, isAuthenticated: true, isLoading: false });
  Object.defineProperty(document, 'cookie', { writable: true, configurable: true, value: 'tec_access_token=tok; tec_csrf=csrf' });
  Object.defineProperty(window, 'location', { value: { href: '', search: '' }, writable: true });
  setupFetch();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function openAndReview(testId = `review-${ORDER}`) {
  const { default: CommercePage } = await import('../page');
  render(React.createElement(CommercePage));
  const ordersTab = () => screen.getAllByRole('button').find(b => b.textContent?.trim() === 'Orders');
  await waitFor(() => expect(ordersTab()).toBeTruthy());
  await act(async () => { ordersTab()!.click(); });
  await waitFor(() => screen.getByTestId(testId));
  await act(async () => { screen.getByTestId(testId).click(); });
}

describe('R5-4 — the page posts to a route that exists, and the real handler serves it', () => {
  it('handleReview POSTs { rating, comment } to /api/bff/commerce/orders/{id}/review', async () => {
    await openAndReview();
    await waitFor(() => screen.getByText('Review submitted! ⭐'));
    expect(pageReviewCalls).toEqual([{ url: REVIEW_URL, method: 'POST', body: { rating: 4, comment: 'Good' } }]);
  });

  it('the url the page uses is served by a route file', () => {
    expect(existsSync(join(process.cwd(), 'src/app/api/bff/commerce/orders/[id]/review/route.ts'))).toBe(true);
  });

  it('end to end: the real route reaches commerce-service once, and the page shows success', async () => {
    await openAndReview();
    await waitFor(() => screen.getByText('Review submitted! ⭐'));
    expect(gatewayReviewCalls).toEqual([{ url: `https://gw/api/commerce/orders/${ORDER}/review`, body: { rating: 4, comment: 'Good' } }]);
  });
});

describe('every unsuccessful answer shows a message, and nothing is sent again', () => {
  it.each([
    ['409 Already reviewed', async () => answer(409, { message: 'Already reviewed' }), 'Already reviewed'],
    ['400 Order not delivered yet', async () => answer(400, { message: 'Order not delivered yet' }), 'Order not delivered yet'],
    ['404 Order not found', async () => answer(404, { message: 'Order not found' }), 'Order not found'],
    ['500 with an internal message', async () => answer(500, { message: 'P2002 reviews_order_id_key' }), REVIEW_UNCONFIRMED],
    ['500 without a message', async () => answer(500, {}), REVIEW_UNCONFIRMED],
    ['an unparseable answer', async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('<html>'); } }) as unknown as Response, REVIEW_UNCONFIRMED],
    ['a timeout', async () => { throw new DOMException('timeout', 'TimeoutError'); }, REVIEW_UNCONFIRMED],
    ['a network failure', async () => { throw new TypeError('fetch failed'); }, REVIEW_UNCONFIRMED],
  ] as [string, Gateway, string][])('%s → «%s» on screen; the review sent once', async (_n, gw, text) => {
    gateway = gw;
    await openAndReview();
    await waitFor(() => screen.getByText(text));
    expect(pageReviewCalls).toHaveLength(1);
    expect(gatewayReviewCalls).toHaveLength(1);
    expect(screen.queryByText('Review submitted! ⭐')).toBeNull();
  });

  it('the page itself cannot reach its route (fetch throws) → the message, sent once', async () => {
    const base = global.fetch;
    global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/review')) { pageReviewCalls.push({ url: String(input), body: null }); throw new TypeError('Failed to fetch'); }
      return base(input, init);
    }) as unknown as typeof fetch;
    await openAndReview();
    await waitFor(() => screen.getByText(REVIEW_UNCONFIRMED));
    expect(pageReviewCalls).toHaveLength(1);
  });
});

describe('R5-5 — one review of an order at a time', () => {
  it('two calls in the same moment send ONE request', async () => {
    let release!: () => void;
    gateway = () => new Promise(r => { release = () => r(answer(201, { data: { review: {} } })); });
    await openAndReview(`review-twice-${ORDER}`);
    await waitFor(() => expect(gatewayReviewCalls).toHaveLength(1));
    await act(async () => { release(); });
    await waitFor(() => screen.getByText('Review submitted! ⭐'));
    expect(pageReviewCalls).toHaveLength(1);
  });

  it('after a failure the person may try again by hand — the guard is released', async () => {
    gateway = async () => answer(500, {});
    await openAndReview();
    await waitFor(() => screen.getByText(REVIEW_UNCONFIRMED));
    await act(async () => { screen.getByTestId(`review-${ORDER}`).click(); });
    await waitFor(() => expect(pageReviewCalls).toHaveLength(2));
  });
});
