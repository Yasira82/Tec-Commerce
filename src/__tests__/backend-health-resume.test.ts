import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act }                                  from '@testing-library/react';

// The false "Backend Offline — signal timed out" banner after leaving the app and
// coming back: a check paused in the background must not turn the banner on, and one
// failed check alone is not an outage.

const checkMock = vi.fn();
vi.mock('../lib/health-check', () => ({ checkBackendHealth: () => checkMock() }));

import { useBackendHealth, HEALTH_RETRY_DELAY_MS, HEALTH_RESUME_DELAY_MS } from '../hooks/useBackendHealth';

let visibility: DocumentVisibilityState = 'visible';
const setVisibility = (v: DocumentVisibilityState) => {
  visibility = v;
  document.dispatchEvent(new Event('visibilitychange'));
};

const ONLINE  = { online: true, status: 'ok' };
const OFFLINE = { online: false, error: 'The server took too long to answer.' };

describe('useBackendHealth', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    checkMock.mockReset();
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('one failed check followed by a good one stays online', async () => {
    checkMock.mockResolvedValueOnce(OFFLINE).mockResolvedValueOnce(ONLINE);
    const { result } = renderHook(() => useBackendHealth(0));
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(HEALTH_RETRY_DELAY_MS); });
    expect(checkMock).toHaveBeenCalledTimes(2);
    expect(result.current.online).toBe(true);
  });

  it('two failed checks in a row show offline', async () => {
    checkMock.mockResolvedValue(OFFLINE);
    const { result } = renderHook(() => useBackendHealth(0));
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(HEALTH_RETRY_DELAY_MS); });
    expect(result.current.online).toBe(false);
    expect(result.current.error).toBe(OFFLINE.error);
  });

  it('no check runs while the app is in the background', async () => {
    checkMock.mockResolvedValue(ONLINE);
    renderHook(() => useBackendHealth(60000));
    act(() => { setVisibility('hidden'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(130000); });
    expect(checkMock).not.toHaveBeenCalled();
  });

  it('a check the background interrupted is discarded, and the check on return decides', async () => {
    let finish: (v: typeof OFFLINE) => void = () => {};
    checkMock.mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    checkMock.mockResolvedValue(ONLINE);
    const { result } = renderHook(() => useBackendHealth(0));
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });   // check starts
    act(() => { setVisibility('hidden'); });                                // user leaves
    act(() => { setVisibility('visible'); });                               // user returns
    await act(async () => { finish(OFFLINE); });                            // paused request times out
    expect(result.current.online).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(HEALTH_RESUME_DELAY_MS); });
    expect(checkMock).toHaveBeenCalledTimes(2);
    expect(result.current.online).toBe(true);
  });

  it('a check still paused after the return delay is followed by a fresh check (no dropped recheck)', async () => {
    let finish: (v: typeof OFFLINE) => void = () => {};
    checkMock.mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    checkMock.mockResolvedValue(ONLINE);
    const { result } = renderHook(() => useBackendHealth(0));
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });   // check starts
    act(() => { setVisibility('hidden'); });                                // user leaves
    act(() => { setVisibility('visible'); });                               // user returns
    // The return delay passes while the old request is still paused.
    await act(async () => { await vi.advanceTimersByTimeAsync(HEALTH_RESUME_DELAY_MS + 500); });
    expect(checkMock).toHaveBeenCalledTimes(1);
    await act(async () => { finish(OFFLINE); });                            // old one times out
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(checkMock).toHaveBeenCalledTimes(2);                             // queued recheck ran
    expect(result.current.online).toBe(true);
    expect(result.current.isChecking).toBe(false);
  });
});
