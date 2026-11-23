/**
 * One `previewOrder` per cart state, shared by every component on the page.
 *
 * Every `useCart()` caller ran its own preview, and a page mounts dozens of them (header badge,
 * mini cart, product cards, account tabs …). For a signed-in shopper without a discount each preview
 * also re-reads the whole profile and order history (~17 requests), so signing in fired several
 * hundred requests within seconds — enough to tip the platform into overload. Identical requests
 * now share one call, and a fresh answer is reused for a few seconds.
 *
 * The preview taken right before placing an order deliberately bypasses this (`PaymentPage`).
 */
import { previewOrderAction, type PreviewOrderInput, type PreviewOrderResponse } from '@/lib/oneentry/auth/actions';

/** How long a settled preview answers identical requests. Short: totals must follow the platform. */
const REUSE_MS = 5_000;

const entries = new Map<string, { at: number; promise: Promise<PreviewOrderResponse> }>();

/** `previewOrderAction`, deduplicated by its input (plus who is asking, since discounts are per shopper). */
export function sharedPreviewOrder(input: PreviewOrderInput, viewer: string): Promise<PreviewOrderResponse> {
  const key = `${viewer}|${JSON.stringify(input)}`;
  const now = Date.now();
  const hit = entries.get(key);
  if (hit && now - hit.at < REUSE_MS) return hit.promise;
  const promise = previewOrderAction(input);
  entries.set(key, { at: now, promise });
  // A failure is not reused: the next caller asks again.
  promise.then(
    (r) => {
      if (!r.ok) entries.delete(key);
    },
    () => entries.delete(key),
  );
  // Settled entries age out on their own; keep the map from growing over a long session.
  for (const [k, v] of entries) if (now - v.at > REUSE_MS * 4) entries.delete(k);
  return promise;
}
