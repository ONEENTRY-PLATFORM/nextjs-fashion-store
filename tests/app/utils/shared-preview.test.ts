/**
 * Every `useCart()` caller used to run its own order preview: dozens per page, each re-reading the
 * shopper's profile and orders. Identical requests now share one call.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const previewOrderAction = vi.fn();
vi.mock('@/lib/oneentry/auth/actions', () => ({ previewOrderAction: (...a: unknown[]) => previewOrderAction(...a) }));

const input = { products: [{ productId: 10041, quantity: 1 }] };

beforeEach(() => {
  vi.resetModules();
  previewOrderAction.mockReset();
});

describe('sharedPreviewOrder', () => {
  it('sends one request for identical previews from many components', async () => {
    previewOrderAction.mockResolvedValue({ ok: true, totalDue: 259 });
    const { sharedPreviewOrder } = await import('@/app/utils/shared-preview');
    const results = await Promise.all(Array.from({ length: 30 }, () => sharedPreviewOrder(input, 'shopper')));
    expect(previewOrderAction).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  it('asks again for another cart, another shopper, or after a failure', async () => {
    previewOrderAction.mockResolvedValueOnce({ ok: false, error: 'busy' }).mockResolvedValue({ ok: true });
    const { sharedPreviewOrder } = await import('@/app/utils/shared-preview');
    await sharedPreviewOrder(input, 'shopper');
    await sharedPreviewOrder(input, 'shopper');
    await sharedPreviewOrder(input, 'someone-else');
    await sharedPreviewOrder({ products: [{ productId: 10041, quantity: 2 }] }, 'shopper');
    expect(previewOrderAction).toHaveBeenCalledTimes(4);
  });
});
