export interface HealthStatus {
  online:    boolean;
  status?:   string;
  error?:    string;
}

// /api/health gives the gateway 5s and then answers on its own (always 200). The
// client waits longer than that so it hears that answer instead of aborting first.
export const HEALTH_CHECK_TIMEOUT_MS = 8000;

export async function checkBackendHealth(): Promise<HealthStatus> {
  try {
    const response = await fetch('/api/health', {
      method: 'GET',
      signal: AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS),
    });

    if (!response.ok) {
      return { online: false, error: `Health check returned ${response.status}` };
    }

    const data = await response.json();
    return {
      online: data.online ?? (data.status === 'ok'),
      status: data.status,
    };
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      return { online: false, error: 'The server took too long to answer.' };
    }
    return { online: false, error: err instanceof Error ? err.message : 'Unknown error' };
  }
}
