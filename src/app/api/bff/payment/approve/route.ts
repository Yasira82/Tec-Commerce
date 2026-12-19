import { NextRequest, NextResponse } from 'next/server';
import { randomUUID }                from 'crypto';
import { z } from 'zod';

const GW = process.env.API_GATEWAY_URL;

// pi_access_token: Pi's token from Pi.authenticate in THIS app, sent so the payment
// service can check (Pi /v2/me) that the Pioneer paying is the signed-in account
// (Tec-core-backend PR #589). Passed through once, never stored or logged here.
// Optional until every app sends it; the payment service decides whether it is required.
const ApproveSchema = z.object({
  payment_id:    z.string().min(1),
  pi_payment_id: z.string().min(1),
  pi_access_token: z.string().min(1).max(4096).optional(),
});

export async function POST(req: NextRequest) {
  if (!GW) return NextResponse.json({ error: 'Gateway not configured' }, { status: 503 });

  const token = req.cookies.get('tec_access_token')?.value;
  if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const raw    = await req.json().catch(() => ({}));
  const parsed = ApproveSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() }, { status: 400 });
  }

  const res = await fetch(`${GW}/api/payment/approve`, {
    method:  'POST',
    headers: {
      'Content-Type':    'application/json',
      Authorization:     `Bearer ${token}`,
      'Idempotency-Key': randomUUID(),
      ...(process.env.INTERNAL_SECRET && { 'x-internal-key': process.env.INTERNAL_SECRET }),
    },
    body: JSON.stringify(parsed.data),
  });

  const data = await res.json().catch(() => ({}));
  return NextResponse.json(data, { status: res.status });
}
