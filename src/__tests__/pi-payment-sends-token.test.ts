/**
 * The approve carries Pi's access token from THIS tap's Pi.authenticate answer
 * (Tec-core-backend #589), and nothing when Pi gave none.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const INTERNAL_ID = 'internal-pay-id';

const setupPi = (authAnswer: unknown) => {
  const createPayment = vi.fn();
  (window as any).__TEC_PI_READY = true;
  (window as any).Pi = { authenticate: vi.fn().mockResolvedValue(authAnswer), createPayment };
  return createPayment;
};

const gateway = () =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    ({ ok: true, status: 200, json: async () => ({}) }) as Response);

const approveBody = (spy: ReturnType<typeof vi.spyOn>) => {
  const call = spy.mock.calls.find((c: unknown[]) => String(c[0]).includes('payment/approve'));
  expect(call).toBeTruthy();
  return JSON.parse(String((call![1] as RequestInit).body));
};

beforeEach(() => {
  vi.resetModules();
  Object.defineProperty(document, 'cookie', {
    value: 'tec_access_token=tok-123; tec_csrf=csrf-123', configurable: true, writable: true,
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (window as any).__TEC_PI_READY;
  delete (window as any).Pi;
});

const runToApprove = async (authAnswer: unknown) => {
  const spy = gateway();
  const createPayment = setupPi(authAnswer);
  const { createU2APayment } = await import('@/lib/pi-payment');
  void createU2APayment(1, 'test', {}, INTERNAL_ID);
  await vi.waitFor(() => expect(createPayment).toHaveBeenCalled());
  await createPayment.mock.calls[0][1].onReadyForServerApproval('pi-payment-1');
  return spy;
};

describe('createU2APayment — pi_access_token on approve', () => {
  it('sends the token from this tap\'s Pi.authenticate answer', async () => {
    const spy = await runToApprove({ accessToken: 'tap-token', user: { username: 'u' } });
    expect(approveBody(spy)).toEqual({ payment_id: INTERNAL_ID, pi_payment_id: 'pi-payment-1', pi_access_token: 'tap-token' });
  });

  it('sends no pi_access_token key when Pi gave no usable token', async () => {
    for (const answer of [{}, { accessToken: '' }, { accessToken: 42 }, null, undefined]) {
      vi.resetModules();
      vi.restoreAllMocks();
      const spy = await runToApprove(answer);
      expect(approveBody(spy)).toEqual({ payment_id: INTERNAL_ID, pi_payment_id: 'pi-payment-1' });
    }
  });
});
