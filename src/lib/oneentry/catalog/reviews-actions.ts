'use server';
import { loadProductById } from './products';
import { loadProductReviews } from './reviews';

export interface ProductReviewSummary {
  count: number;
  /** Average rating (1–5) rounded to one decimal; `null` without reviews or when the rating is hidden. */
  avg: number | null;
  /** `false` when the editor hid the aggregated rating for this product — show no stars then. */
  showAggregated: boolean;
}

/** Lightweight summary of a product's reviews, callable from client components (QuickView modal, product cards). */
export async function getProductReviewSummary(productId: number): Promise<ProductReviewSummary> {
  const [reviews, product] = await Promise.all([
    loadProductReviews(productId, 200),
    // The flag is a display setting: an unread product keeps the rating visible rather than failing the summary.
    loadProductById(productId).catch(() => null),
  ]);
  const showAggregated = product?.showAggregatedRating !== false;
  if (reviews.length === 0 || !showAggregated) return { count: reviews.length, avg: null, showAggregated };
  const sum = reviews.reduce((s, r) => s + r.rating, 0);
  const avg = Math.round((sum / reviews.length) * 10) / 10;
  return { count: reviews.length, avg, showAggregated };
}
