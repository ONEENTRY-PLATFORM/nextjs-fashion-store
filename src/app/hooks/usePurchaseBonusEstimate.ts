'use client';
import { useEffect, useMemo, useState } from 'react';

import { useAuth } from '@/app/context/AuthContext';
import type { PurchaseBonusTerms } from '@/lib/oneentry/discounts/purchase-bonus';
import { getPurchaseBonusTermsAction } from '@/lib/oneentry/discounts/purchase-bonus-action';

/** One read of the rule per set of products, per tab; a failed read is retried by the next page that asks. */
const termsByProducts = new Map<string, Promise<PurchaseBonusTerms | null>>();

function loadTerms(productIds: number[]): Promise<PurchaseBonusTerms | null> {
  const key = productIds.join(',');
  let pending = termsByProducts.get(key);
  if (!pending) {
    pending = getPurchaseBonusTermsAction(productIds).catch(() => {
      termsByProducts.delete(key);
      return null;
    });
    termsByProducts.set(key, pending);
  }
  return pending;
}

/** Points the platform will credit for paying `amount` for `lines`, rounded the way it credits them (to cents). */
export function estimatePurchaseBonus(
  terms: PurchaseBonusTerms | null,
  amount: number,
  lines: { productId: number | null; total: number }[],
  userGroups: number[] | null = null,
): number | null {
  if (!terms || !(amount > 0)) return null;
  // A group-limited rule credits only its groups — and nobody who is not signed in.
  if (terms.userGroupIds !== null && !(userGroups ?? []).some((g) => terms.userGroupIds?.includes(g))) return null;
  const scope = terms.productIds;
  const inScope = scope === null ? lines : lines.filter((l) => l.productId !== null && scope.includes(l.productId));
  let points: number;
  if (terms.kind === 'fixed') {
    points = scope === null || inScope.length > 0 ? terms.value : 0;
  } else {
    // A product-scoped rule earns only on its products; the paid amount still caps the base (discounts and bonuses spent).
    const base = scope === null ? amount : Math.min(amount, inScope.reduce((s, l) => s + l.total, 0));
    points = (base * terms.value) / 100;
  }
  if (terms.maxAmount !== null) points = Math.min(points, terms.maxAmount);
  points = Math.round(points * 100) / 100;
  return points > 0 ? points : null;
}

/**
 * Bonus points the shopper earns on this purchase, per the platform's `purchase-of-goods` rule.
 * `null` while loading and whenever nothing can honestly be promised — the line is then hidden.
 */
export function usePurchaseBonusEstimate(
  amount: number,
  lines: { productId: number | null; total: number }[],
): number | null {
  const { isLoggedIn, user } = useAuth();
  const productKey = useMemo(
    () => [...new Set(lines.flatMap((l) => (l.productId !== null ? [l.productId] : [])))].sort((a, b) => a - b).join(','),
    [lines],
  );
  const [loaded, setLoaded] = useState<{ key: string; terms: PurchaseBonusTerms | null } | null>(null);
  useEffect(() => {
    let alive = true;
    const ids = productKey ? productKey.split(',').map(Number) : [];
    void loadTerms(ids).then((terms) => {
      if (alive) setLoaded({ key: productKey, terms });
    });
    return () => {
      alive = false;
    };
  }, [productKey]);
  // Terms computed for another bag would scope the wrong products; wait for this one's.
  const terms = loaded?.key === productKey ? loaded.terms : null;
  // Bonuses are credited to an account: a guest earns none, whatever the rule says. (The platform's
  // public answer no longer carries the rule's user groups, so this is not left to `userGroupIds`.)
  if (!isLoggedIn) return null;
  return estimatePurchaseBonus(terms, amount, lines, user?.groups ?? []);
}

/** Points as the bonus history shows them: whole numbers plain, fractions with two decimals. */
export function formatBonusPoints(points: number): string {
  return Number.isInteger(points) ? String(points) : points.toFixed(2);
}
