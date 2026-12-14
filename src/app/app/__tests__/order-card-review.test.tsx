/**
 * R5-5 — the review form sends one review at a time, and keeps the person's text when
 * the review was not confirmed.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import React from 'react';
import { OrderCard } from '../components/OrderCard';

afterEach(cleanup);

const order = { id: 'o-1', status: 'delivered', productId: 'p1', total: 10, createdAt: '2026-12-01T00:00:00Z', items: [] } as any;

async function openForm(onReview: (...a: any[]) => Promise<boolean | void>) {
  render(React.createElement(OrderCard, { order, onReview }));
  // expand the card, then open the review form
  fireEvent.click(screen.getAllByRole('button')[0]);
  const open = screen.getAllByRole('button').find(b => /review/i.test(b.textContent ?? '') && !/submit/i.test(b.textContent ?? ''));
  fireEvent.click(open!);
  fireEvent.change(screen.getByPlaceholderText('Share your experience...'), { target: { value: 'Good' } });
}
const submit = () => screen.getAllByRole('button').find(b => /submit review|submitting/i.test(b.textContent ?? ''))!;

describe('OrderCard review form', () => {
  it('two taps in the same moment call onReview ONCE', async () => {
    let release!: (v: boolean) => void;
    const onReview = vi.fn(() => new Promise<boolean>(r => { release = r; }));
    await openForm(onReview);
    await act(async () => { fireEvent.click(submit()); fireEvent.click(submit()); });
    expect(onReview).toHaveBeenCalledTimes(1);
    await act(async () => { release(true); });
  });

  it('the button is disabled while the review is in flight', async () => {
    let release!: (v: boolean) => void;
    const onReview = vi.fn(() => new Promise<boolean>(r => { release = r; }));
    await openForm(onReview);
    await act(async () => { fireEvent.click(submit()); });
    expect((submit() as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { release(true); });
  });

  it('a review that was not confirmed keeps the form open, with the text, and the button usable again', async () => {
    const onReview = vi.fn(async () => false);
    await openForm(onReview);
    await act(async () => { fireEvent.click(submit()); });
    expect((screen.getByPlaceholderText('Share your experience...') as HTMLTextAreaElement).value).toBe('Good');
    expect((submit() as HTMLButtonElement).disabled).toBe(false);
  });

  it('if onReview throws, the button is usable again', async () => {
    const onReview = vi.fn(async () => { throw new Error('boom'); });
    await openForm(onReview);
    await act(async () => { fireEvent.click(submit()); });
    expect((submit() as HTMLButtonElement).disabled).toBe(false);
  });

  it('a saved review closes the form', async () => {
    const onReview = vi.fn(async () => true);
    await openForm(onReview);
    await act(async () => { fireEvent.click(submit()); });
    expect(screen.queryByPlaceholderText('Share your experience...')).toBeNull();
  });

  it('the comment is limited to 2000 characters, as commerce-service is', async () => {
    await openForm(vi.fn(async () => true));
    expect((screen.getByPlaceholderText('Share your experience...') as HTMLTextAreaElement).maxLength).toBe(2000);
  });
});
