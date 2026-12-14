import { createHandler, GATEWAY_URL, AppError } from '@/lib/bff/createHandler';
import { z }                                    from 'zod';
import { REVIEW_UNCONFIRMED }                   from '@/lib/commerce/review-text';

// POST /api/bff/commerce/orders/:id/review — a buyer reviews a delivered order (R5).
//
// commerce-service holds every rule (POST /commerce/orders/:id/review): the buyer is
// the token's, the order must be theirs and DELIVERED, one review per order. This route
// only carries the request. The page posted here before this route existed, so every
// review got a 404 and the page said nothing; the only review route lived at
// products/[id]/review and read an order id its own path did not have.
//
// What it passes back:
// - commerce-service's status for a 4xx or a 5xx;
// - any other answer that is not a success (a 3xx: fetch follows redirects, so one that
//   reaches here has nowhere to go) is 502 — the browser never gets a bare redirect;
// - its message only for a 4xx, and only a short plain string — a 5xx message can be
//   internal (a Prisma error, a stack), so it is never forwarded;
// - a network failure is 502, a timeout 504.
// It never retries: a review that timed out may have been saved.

const ReviewSchema = z.object({
  rating:  z.number().int().min(1).max(5),
  comment: z.string().trim().min(1).max(2000),
});

const UUID       = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMEOUT_MS = 8_000;
const FALLBACK   = REVIEW_UNCONFIRMED;
const CODE       = 'REVIEW_FAILED';

function isClientError(status: number): boolean {
  return status >= 400 && status < 500;
}

function safeStatus(status: number): number {
  return status >= 400 && status < 600 ? status : 502;
}

function safeMessage(status: number, body: unknown): string {
  if (!isClientError(status)) return FALLBACK;
  const m = (body as { message?: unknown } | null)?.message;
  return typeof m === 'string' && m.trim() && m.length <= 200 ? m : FALLBACK;
}

export const POST = createHandler({
  requireAuth: true,
  schema:      ReviewSchema,
  handler: async ({ input, ctx, req }) => {
    const id = req.nextUrl.pathname.split('/orders/')[1]?.split('/review')[0] ?? '';
    if (!UUID.test(id)) throw new AppError('Invalid order id', 400, 'VALIDATION_ERROR');

    let res: Response;
    try {
      res = await fetch(`${GATEWAY_URL}/api/commerce/orders/${encodeURIComponent(id)}/review`, {
        method: 'POST',
        headers: {
          'Content-Type':   'application/json',
          Authorization:    `Bearer ${req.cookies.get('tec_access_token')?.value ?? ''}`,
          'x-request-id':   ctx.requestId,
          ...(process.env.INTERNAL_SECRET && { 'x-internal-key': process.env.INTERNAL_SECRET }),
        },
        body:   JSON.stringify({ rating: input.rating, comment: input.comment }),
        cache:  'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      console.error('[review] gateway unreachable', { requestId: ctx.requestId, kind: timedOut ? 'timeout' : 'network' });
      throw new AppError(FALLBACK, timedOut ? 504 : 502, CODE);
    }

    const data = await res.json().catch(() => null) as { message?: unknown; data?: { review?: unknown } } | null;
    if (!res.ok) throw new AppError(safeMessage(res.status, data), safeStatus(res.status), CODE);
    return { review: data?.data?.review ?? null };
  },
});
