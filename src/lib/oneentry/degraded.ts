/**
 * Stand-in values that must not outlive the request that produced them.
 *
 * Loaders answer an OneEntry failure with something renderable — an empty list, the mock stores,
 * a form with no fields — and that is right for the page being rendered now. It was wrong for
 * every cache in between: `unstable_cache` and the in-memory caches stored the stand-in as if it
 * were the platform's answer, so a one-second outage showed mock stores and "product not found"
 * for up to an hour.
 *
 * A loader marks its stand-in with {@link degraded}. `cacheUnlessDegraded` (`./degraded-cache`) and the in-memory
 * caches refuse to store a marked value, and because the mark travels with the object, a cached
 * loader built on top of another one sees it as well and does not cache its own result either.
 * A value read back from a cache is a fresh deserialized copy and carries no mark.
 */
import { isTransientError, OneEntryUnavailableError } from './index';

const marks = new WeakSet<object>();

/** Mark `value` as a stand-in for an answer OneEntry did not give. Pass a fresh object, never a shared constant. */
export function degraded<T extends object>(value: T): T {
  marks.add(value);
  return value;
}

/** `.catch()` handler for a cached read that threw {@link OneEntryUnavailableError}: `null` for this render, any other error rethrown. */
export function nullIfUnavailable(error: unknown): null {
  if (!(error instanceof OneEntryUnavailableError)) throw error;
  return null;
}

/** Whether `value` is a stand-in marked by {@link degraded}. */
export function isDegraded(value: unknown): boolean {
  return typeof value === 'object' && value !== null && marks.has(value);
}

/** Whether any of `values` is a stand-in — a result built from one is not the platform's answer either. */
export function anyDegraded(...values: unknown[]): boolean {
  return values.some(isDegraded);
}

/**
 * The stand-in for a failed SDK call: `fallback()` marked when the failure was transient
 * (no answer, the HTML shell, 5xx, 429), unmarked when the platform really answered "no".
 */
export function fallbackFor<T extends object>(result: unknown, fallback: () => T): T {
  return isTransientError(result) ? degraded(fallback()) : fallback();
}

/** The stand-in for a thrown SDK call (dropped connection, timeout): always transient. */
export function fallbackForThrown<T extends object>(fallback: () => T): T {
  return degraded(fallback());
}

/**
 * Abort a cached page render whose main data is a stand-in.
 *
 * Pass only what the page is about (its store list, its product feed): a broken side block must not
 * take a whole page down, it just renders without that block.
 *
 * The route cache stores whatever a render produced, so a page rendered with the mock stores or an
 * empty catalog was served that way for the route's whole `revalidate` window. Throwing instead
 * keeps the last good version: Next serves it and retries the regeneration on the next request.
 * Only a page with no good version yet (first render after a deploy) shows the error boundary.
 */
export function failRenderIfDegraded(what: string, ...values: unknown[]): void {
  if (!anyDegraded(...values)) return;
  // `next build` has no last good version to fall back on, and an outage must not block a deploy:
  // the prerender keeps its stand-in, and the first regeneration after the window replaces it.
  if (process.env.NEXT_PHASE === 'phase-production-build') {
    console.warn(`[oneentry] ${what}: OneEntry did not answer during the build; prerendered with fallback data`);
    return;
  }
  throw new OneEntryUnavailableError(what);
}
