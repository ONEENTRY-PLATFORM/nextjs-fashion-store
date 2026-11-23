import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock './reviews' at the module boundary so no SDK / network calls are made.
const loadProductReviews = vi.fn();
vi.mock('@/lib/oneentry/catalog/reviews', () => ({ loadProductReviews }));
// The summary also reads the product's `showAggregatedRating` (SDK 1.0.180).
const loadProductById = vi.fn();
vi.mock('@/lib/oneentry/catalog/products', () => ({ loadProductById }));

// 'use server' files may reference next/cache — shim it so the import resolves.
vi.mock('next/cache', () => ({
  unstable_cache: (fn: any) => fn,
}));

const importFresh = async () => {
  vi.resetModules();
  return import('@/lib/oneentry/catalog/reviews-actions');
};

beforeEach(() => {
  loadProductReviews.mockReset();
  loadProductById.mockReset();
  loadProductById.mockResolvedValue({ id: 42, showAggregatedRating: true });
});

// Helper: build a minimal ProductReview-like object with only the `rating`
// field that getProductReviewSummary actually reads.
const fakeReviews = (ratings: number[]) => ratings.map((rating, i) => ({ id: i + 1, rating }) as any);

describe('getProductReviewSummary', () => {
  it('returns count=0 and avg=null when there are no reviews', async () => {
    loadProductReviews.mockResolvedValue([]);
    const { getProductReviewSummary } = await importFresh();
    const result = await getProductReviewSummary(42);
    expect(result).toEqual({ count: 0, avg: null, showAggregated: true });
  });

  it('passes limit=200 to loadProductReviews', async () => {
    loadProductReviews.mockResolvedValue([]);
    const { getProductReviewSummary } = await importFresh();
    await getProductReviewSummary(99);
    expect(loadProductReviews).toHaveBeenCalledWith(99, 200);
  });

  it('returns correct count for a single review', async () => {
    loadProductReviews.mockResolvedValue(fakeReviews([5]));
    const { getProductReviewSummary } = await importFresh();
    const result = await getProductReviewSummary(1);
    expect(result).toEqual({ count: 1, avg: 5, showAggregated: true });
  });

  it('[5, 4] → count=2, avg=4.5 (exact one-decimal result)', async () => {
    loadProductReviews.mockResolvedValue(fakeReviews([5, 4]));
    const { getProductReviewSummary } = await importFresh();
    const result = await getProductReviewSummary(1);
    expect(result).toEqual({ count: 2, avg: 4.5, showAggregated: true });
  });

  it('[5, 4, 4] → count=3, avg=4.3 (rounds to one decimal)', async () => {
    // mean = 13/3 = 4.333… → Math.round(4.333 * 10) / 10 = 4.3
    loadProductReviews.mockResolvedValue(fakeReviews([5, 4, 4]));
    const { getProductReviewSummary } = await importFresh();
    const result = await getProductReviewSummary(1);
    expect(result).toEqual({ count: 3, avg: 4.3, showAggregated: true });
  });

  it('[5, 4, 4, 3] → count=4, avg=4 (whole-number average)', async () => {
    // mean = 16/4 = 4.0 → stored as 4
    loadProductReviews.mockResolvedValue(fakeReviews([5, 4, 4, 3]));
    const { getProductReviewSummary } = await importFresh();
    const result = await getProductReviewSummary(1);
    expect(result).toEqual({ count: 4, avg: 4, showAggregated: true });
  });

  it('[1, 2] → count=2, avg=1.5 (low ratings)', async () => {
    loadProductReviews.mockResolvedValue(fakeReviews([1, 2]));
    const { getProductReviewSummary } = await importFresh();
    const result = await getProductReviewSummary(7);
    expect(result).toEqual({ count: 2, avg: 1.5, showAggregated: true });
  });

  it('hides the average when the editor switched the aggregated rating off', async () => {
    loadProductReviews.mockResolvedValue(fakeReviews([5, 4]));
    loadProductById.mockResolvedValue({ id: 42, showAggregatedRating: false });
    const { getProductReviewSummary } = await importFresh();
    expect(await getProductReviewSummary(42)).toEqual({ count: 2, avg: null, showAggregated: false });
  });

  it('keeps the rating visible when the product cannot be read', async () => {
    loadProductReviews.mockResolvedValue(fakeReviews([5]));
    loadProductById.mockRejectedValue(new Error('OneEntry did not answer'));
    const { getProductReviewSummary } = await importFresh();
    expect(await getProductReviewSummary(42)).toEqual({ count: 1, avg: 5, showAggregated: true });
  });
});
