export interface FetchRetryOptions {
  /** Per-attempt timeout in ms (default 10000). */
  timeoutMs?: number;
  /** Retries after the first attempt (default 3). */
  retries?: number;
}

const BACKOFF_MS = [500, 1000, 2000];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isNonRetryableHttp(message: string): boolean {
  return /^fetch failed: HTTP 4/.test(message);
}

/**
 * fetch with an AbortController timeout and exponential backoff (500/1000/2000ms).
 * Retries network errors, timeouts and 5xx/429 responses. 4xx responses other
 * than 429 fail immediately. Throws the last error on final failure.
 */
export async function fetchWithRetry(
  url: string,
  init?: RequestInit,
  opts: FetchRetryOptions = {},
): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const retries = opts.retries ?? 3;
  let lastError: unknown = new Error(`fetch failed: ${url}`);

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      if (res.ok) return res;
      const err = new Error(`fetch failed: HTTP ${res.status} ${url}`);
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        throw err;
      }
      lastError = err;
    } catch (err) {
      if (err instanceof Error && isNonRetryableHttp(err.message)) throw err;
      lastError = err;
    } finally {
      clearTimeout(timer);
    }
    if (attempt < retries) {
      await sleep(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]);
    }
  }

  if (lastError instanceof Error) throw lastError;
  throw new Error(`fetch failed: ${url}`);
}
