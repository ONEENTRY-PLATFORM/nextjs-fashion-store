/** `unstable_cache` that refuses to store stand-ins (see `./degraded`). Server-only: kept apart so client bundles that read the marks do not pull in `next/cache`. */
import { unstable_cache } from 'next/cache';

import { isDegraded } from './degraded';

/** Carries a stand-in out of the cache scope. On a stale entry Next logs it and keeps serving the stale value. */
class DegradedResult extends Error {
  constructor(readonly value: unknown) {
    super('OneEntry did not answer; the stand-in was not cached');
    this.name = 'DegradedResult';
  }
}

type CacheOptions = Parameters<typeof unstable_cache>[2];

/**
 * `unstable_cache` that stores nothing when the loader returned a stand-in.
 *
 * The stand-in is carried out of the cache scope by a throw (a thrown call is not cached, and a
 * stale entry, if any, stays in place) and handed back to the caller still marked, so an outer
 * cached loader skips caching too.
 */
export function cacheUnlessDegraded<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
  keyParts: string[],
  options?: CacheOptions,
): (...args: A) => Promise<R> {
  const cached = unstable_cache(
    async (...args: A): Promise<R> => {
      const result = await fn(...args);
      if (isDegraded(result)) throw new DegradedResult(result);
      return result;
    },
    // `unstable_cache` keys on the function's source as well; this wrapper's source is the same for every loader, so the loader's own goes into the key instead.
    [...keyParts, fn.toString()],
    options,
  );
  return async (...args: A): Promise<R> => {
    try {
      return await cached(...args);
    } catch (error) {
      if (error instanceof DegradedResult) return error.value as R;
      throw error;
    }
  };
}
