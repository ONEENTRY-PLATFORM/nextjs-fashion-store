/**
 * Retry of OneEntry reads that failed for a reason that does not describe the data.
 *
 * Under even modest parallel load the platform's backend answers `503`, and its gateway
 * rewrites that into `200 OK` with `content-type: text/html` and the admin page as the body
 * (the real status survives only in `x-origin-code`). Measured on the tenant: 10 parallel
 * attribute-set reads, 3 failed. The SDK turns such an answer into `statusCode: 0`, every
 * loader read it as "no record", and the page cache kept the empty answer for up to an hour.
 *
 * The SDK has no retry hook and calls the global `fetch`, so the retry is installed there,
 * scoped to `GET` requests under `<project>/api/content/`. Only reads are repeated: a `POST`
 * (sign-in, order, form submission) is never sent twice.
 */

/** Pauses before the 2nd and 3rd attempt, in ms. Jitter is added so a burst does not retry in lockstep. */
const RETRY_DELAYS_MS = [150, 500] as const;

/** HTTP statuses that say "try again", not "this is the answer". */
const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

const INSTALLED = Symbol.for('oneentry.transientRetry.installed');

type FetchFn = typeof fetch;

/** Whether `res` is an answer the platform did not mean: a retryable status, or its HTML shell instead of JSON. */
export function isTransientResponse(res: Response): boolean {
  if (RETRYABLE_STATUSES.has(res.status)) return true;
  const type = res.headers.get('content-type') ?? '';
  return res.ok && type.includes('text/html');
}

function requestUrl(input: Parameters<FetchFn>[0]): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function requestMethod(input: Parameters<FetchFn>[0], init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase();
  if (typeof input === 'object' && !(input instanceof URL)) return input.method.toUpperCase();
  return 'GET';
}

/**
 * The gateway's `200` + HTML shell turned back into the error it stands for (`x-origin-code`, else 503).
 *
 * Next.js stores every `200` a server `fetch` gets (the implicit build-time fetch cache keeps it for a
 * year), so the shell must not leave this layer as a success. With a real error status nothing caches
 * it, and the SDK reports a 5xx instead of "not JSON".
 */
function unmasked(res: Response): Response {
  if (!res.ok) return res;
  const origin = Number(res.headers.get('x-origin-code'));
  const status = Number.isInteger(origin) && origin >= 500 && origin <= 599 ? origin : 503;
  // The body stream is already decoded; the original encoding/length headers would describe bytes it no longer has.
  const headers = new Headers(res.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  return new Response(res.body, { status, statusText: 'Service Unavailable', headers });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wrap `baseFetch` so that a read of `apiPrefix` is retried on a transient failure.
 *
 * When every attempt failed, the last outcome is handed on — a thrown error as it is, the HTML shell as
 * the 5xx it stands for — so the SDK reports the failure. A request whose `signal` was aborted is not retried.
 */
export function withTransientRetry(baseFetch: FetchFn, apiPrefix: string, delays: readonly number[] = RETRY_DELAYS_MS): FetchFn {
  return async (input, init) => {
    if (!requestUrl(input).startsWith(apiPrefix) || requestMethod(input, init) !== 'GET') {
      return baseFetch(input, init);
    }
    for (let attempt = 0; ; attempt++) {
      const last = attempt >= delays.length;
      try {
        const res = await baseFetch(input, init);
        if (!isTransientResponse(res)) return res;
        if (last) return unmasked(res);
        // Release the connection of the discarded answer.
        void res.body?.cancel().catch(() => {});
      } catch (error) {
        if (last || init?.signal?.aborted) throw error;
      }
      await sleep(delays[attempt] + Math.random() * delays[attempt]);
    }
  };
}

/** Install the retry on the global `fetch` once per runtime (server process or browser tab). */
export function installTransientRetry(projectUrl: string): void {
  if (!projectUrl || typeof globalThis.fetch !== 'function') return;
  const g = globalThis as typeof globalThis & { [INSTALLED]?: boolean };
  if (g[INSTALLED]) return;
  g[INSTALLED] = true;
  const prefix = `${projectUrl.replace(/\/+$/, '')}/api/content/`;
  globalThis.fetch = withTransientRetry(globalThis.fetch.bind(globalThis), prefix);
}
