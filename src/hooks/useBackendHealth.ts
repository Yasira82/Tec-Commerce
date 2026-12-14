import { useState, useEffect, useCallback, useRef } from 'react';
import { checkBackendHealth, HealthStatus }          from '../lib/health-check';

// One failed check is not an outage. Before the banner says "Backend Offline", the
// check is tried once more after this pause.
export const HEALTH_RETRY_DELAY_MS = 2000;
// When the user comes back to the app, give the WebView a moment to get its network
// back before asking again.
export const HEALTH_RESUME_DELAY_MS = 1500;

const isHidden = () =>
  typeof document !== 'undefined' && document.visibilityState === 'hidden';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function useBackendHealth(intervalMs = 0) {
  // null = لسه ما اتفحصش — مش offline
  const [health,     setHealth]     = useState<HealthStatus | null>(null);
  const [isChecking, setIsChecking] = useState(true);

  const inFlight      = useRef(false);
  // A check asked for while another is still running is not dropped: it runs as soon
  // as the running one ends. Without this, the check scheduled on return could hit a
  // request still paused from before the user left, return at once, and leave no
  // fresh check after the old one was discarded.
  const recheckQueued = useRef(false);
  // Last time the page went to the background. A check that was running across that
  // moment says nothing about the backend: Pi Browser and mobile WebViews pause the
  // request while the app is in the background and the timeout fires on return
  // ("signal timed out"), which is the false "Backend Offline" users saw.
  const lastHiddenAt  = useRef(0);

  const runOnce = useCallback(async (): Promise<HealthStatus | null> => {
    if (isHidden()) return null;
    const startedAt = Date.now();
    const wasHiddenDuring = () => isHidden() || lastHiddenAt.current >= startedAt;

    let result = await checkBackendHealth();
    if (!result.online && !wasHiddenDuring()) {
      await sleep(HEALTH_RETRY_DELAY_MS);
      if (!wasHiddenDuring()) result = await checkBackendHealth();
    }
    // An offline answer from a check the background interrupted is discarded; the
    // check that runs on return decides.
    if (!result.online && wasHiddenDuring()) return null;
    setHealth(result);
    return result;
  }, []);

  const check = useCallback(async (): Promise<HealthStatus | null> => {
    if (inFlight.current) { recheckQueued.current = true; return null; }

    inFlight.current = true;
    setIsChecking(true);
    try {
      let result = await runOnce();
      while (recheckQueued.current) {
        recheckQueued.current = false;
        result = await runOnce();
      }
      return result;
    } finally {
      inFlight.current = false;
      setIsChecking(false);
    }
  }, [runOnce]);

  useEffect(() => {
    const initial = setTimeout(() => { void check(); }, 2000);
    let resume: ReturnType<typeof setTimeout> | undefined;

    const onVisibility = () => {
      if (isHidden()) {
        lastHiddenAt.current = Date.now();
        return;
      }
      clearTimeout(resume);
      resume = setTimeout(() => { void check(); }, HEALTH_RESUME_DELAY_MS);
    };
    document.addEventListener('visibilitychange', onVisibility);

    const id = intervalMs > 0 ? setInterval(() => { void check(); }, intervalMs) : undefined;

    return () => {
      clearTimeout(initial);
      clearTimeout(resume);
      if (id) clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [check, intervalMs]);

  return {
    online:        health?.online ?? true, // افترض online لحد ما يتحقق
    status:        health?.status,
    error:         health?.error,
    isChecking,
    recheckHealth: check,
  };
}
