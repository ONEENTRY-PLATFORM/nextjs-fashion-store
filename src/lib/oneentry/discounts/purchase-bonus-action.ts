'use server';
/** The purchase-bonus rule, exposed to the cart and confirmation pages. */
import { loadPurchaseBonusTerms, type PurchaseBonusTerms } from './purchase-bonus';

/** Terms for a purchase of `productIds` (OE ids). */
export async function getPurchaseBonusTermsAction(productIds: number[]): Promise<PurchaseBonusTerms | null> {
  const ids = Array.isArray(productIds) ? productIds.filter((n) => Number.isInteger(n) && n > 0).slice(0, 200) : [];
  return loadPurchaseBonusTerms(ids);
}
