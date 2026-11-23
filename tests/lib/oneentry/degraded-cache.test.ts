/**
 * A stand-in served while OneEntry did not answer must never be cached.
 *
 * Before: `loadStores` cached the mock store list for an hour after one failed read, and a PDP
 * cached "product not found" over a live product for 30 minutes.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A minimal `unstable_cache`: stores what the function returns, stores nothing when it throws.
const store = new Map<string, unknown>();
vi.mock('next/cache', () => ({
  unstable_cache:
    <A extends unknown[], R>(fn: (...a: A) => Promise<R>, keyParts: string[]) =>
    async (...args: A): Promise<R> => {
      const key = JSON.stringify([keyParts[0], args]);
      if (store.has(key)) return structuredClone(store.get(key)) as R;
      const value = await fn(...args);
      store.set(key, value);
      return value;
    },
}));

const getChildPagesByParentUrl = vi.fn();
vi.mock('@/lib/oneentry/index', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/oneentry/index')>()),
  getApiSafe: () => ({ Pages: { getChildPagesByParentUrl } }),
  isOneEntryEnabled: true,
}));
vi.mock('@/lib/oneentry/profiling', () => ({ withTiming: (_l: string, fn: unknown) => fn }));

const SHELL_ERROR = { statusCode: 0, message: 'Expected JSON from the platform, received text/html (HTTP 200)' };
const storePage = { id: 169, pageUrl: 'oxford', position: 1, localizeInfos: { title: 'Oxford Street Flagship' }, attributeValues: {} };

beforeEach(() => {
  store.clear();
  getChildPagesByParentUrl.mockReset();
  vi.resetModules();
});

describe('cacheUnlessDegraded', () => {
  it('caches a real answer', async () => {
    const { cacheUnlessDegraded } = await import('@/lib/oneentry/degraded-cache');
    const fn = vi.fn(async () => ['real']);
    const cached = cacheUnlessDegraded(fn, ['k']);
    await cached();
    await cached();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('serves a stand-in without caching it, still marked for outer caches', async () => {
    const { cacheUnlessDegraded } = await import('@/lib/oneentry/degraded-cache');
    const { degraded, isDegraded } = await import('@/lib/oneentry/degraded');
    const fn = vi.fn().mockResolvedValueOnce(degraded(['mock'])).mockResolvedValueOnce(['real']);
    const cached = cacheUnlessDegraded(fn, ['k']);
    const first = await cached();
    expect(first).toEqual(['mock']);
    expect(isDegraded(first)).toBe(true);
    expect(await cached()).toEqual(['real']);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('loadStores during an outage', () => {
  it('shows the mock list once, then the real stores as soon as OneEntry answers', async () => {
    getChildPagesByParentUrl.mockResolvedValueOnce(SHELL_ERROR).mockResolvedValue([storePage]);
    const { loadStores } = await import('@/lib/oneentry/catalog/stores');
    const { isDegraded } = await import('@/lib/oneentry/degraded');

    const during = await loadStores('en_US');
    expect(isDegraded(during)).toBe(true);
    expect(during.some((s) => s.oeId === 169)).toBe(false);

    const after = await loadStores('en_US');
    expect(isDegraded(after)).toBe(false);
    expect(after.map((s) => s.oeId)).toEqual([169]);
  });

  it('a real "no stores" answer is cached like any answer', async () => {
    getChildPagesByParentUrl.mockResolvedValue({ statusCode: 404, message: 'Not found' });
    const { loadStores } = await import('@/lib/oneentry/catalog/stores');
    const { isDegraded } = await import('@/lib/oneentry/degraded');
    expect(isDegraded(await loadStores('en_US'))).toBe(false);
    await loadStores('en_US');
    expect(getChildPagesByParentUrl).toHaveBeenCalledTimes(1);
  });
});

describe('failRenderIfDegraded', () => {
  it('throws for a page built on a stand-in and passes a real one', async () => {
    const { degraded, failRenderIfDegraded } = await import('@/lib/oneentry/degraded');
    expect(() => failRenderIfDegraded('stores page', degraded([]))).toThrow(/did not answer/);
    expect(() => failRenderIfDegraded('stores page', [])).not.toThrow();
  });
});
