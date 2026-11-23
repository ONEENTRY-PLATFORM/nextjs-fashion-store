/**
 * Server start-up hook (Next.js `instrumentation` convention).
 *
 * Installs the OneEntry read retry on the server's `fetch` before Next.js wraps it with its data
 * cache, so the cache only ever sees the retried outcome: a platform outage reaches it as a 5xx,
 * which it does not store, instead of the gateway's `200` HTML shell. `src/lib/oneentry/index.ts`
 * installs the same retry on import as well (browser, tests), and the install is idempotent.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const projectUrl = process.env.NEXT_PUBLIC_ONEENTRY_URL ?? process.env.ONEENTRY_URL ?? '';
  const { installTransientRetry } = await import('./src/lib/oneentry/transient-retry');
  installTransientRetry(projectUrl);
}
