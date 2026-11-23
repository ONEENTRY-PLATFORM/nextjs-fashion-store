/**
 * The bonus line follows the platform's `purchase-of-goods` rule.
 *
 * Before: the cart and the receipt showed `total × 10` ("1090 points" for $109) while the
 * platform credited 1 % (1.09).
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/oneentry/discounts/purchase-bonus-action', () => ({ getPurchaseBonusTermsAction: vi.fn() }));
vi.mock('@/app/context/AuthContext', () => ({ useAuth: () => ({ isLoggedIn: false, user: null }) }));

import { estimatePurchaseBonus, formatBonusPoints } from '@/app/hooks/usePurchaseBonusEstimate';

const lines = [
  { productId: 1, total: 59 },
  { productId: 2, total: 50 },
];

describe('estimatePurchaseBonus', () => {
  it('credits the rule percent of the amount paid, to the cent', () => {
    const terms = { kind: 'percent' as const, value: 1, maxAmount: null, productIds: null, userGroupIds: null };
    expect(estimatePurchaseBonus(terms, 109, lines)).toBe(1.09);
  });

  it('promises nothing without a rule', () => {
    expect(estimatePurchaseBonus(null, 109, lines)).toBeNull();
  });

  it('caps at the rule maximum', () => {
    const terms = { kind: 'percent' as const, value: 10, maxAmount: 5, productIds: null, userGroupIds: null };
    expect(estimatePurchaseBonus(terms, 109, lines)).toBe(5);
  });

  it('earns only on the products a scoped rule names', () => {
    const terms = { kind: 'percent' as const, value: 10, maxAmount: null, productIds: [2], userGroupIds: null };
    expect(estimatePurchaseBonus(terms, 109, lines)).toBe(5);
    expect(estimatePurchaseBonus(terms, 109, [{ productId: 3, total: 109 }])).toBeNull();
  });

  it('credits a group-limited rule only to a signed-in member of the group', () => {
    const terms = { kind: 'percent' as const, value: 1, maxAmount: null, productIds: null, userGroupIds: [3] };
    expect(estimatePurchaseBonus(terms, 109, lines, [3])).toBe(1.09);
    expect(estimatePurchaseBonus(terms, 109, lines, [1])).toBeNull();
    expect(estimatePurchaseBonus(terms, 109, lines, null)).toBeNull();
  });

  it('gives a fixed rule its value once per order', () => {
    const terms = { kind: 'fixed' as const, value: 50, maxAmount: null, productIds: null, userGroupIds: null };
    expect(estimatePurchaseBonus(terms, 109, [])).toBe(50);
  });
});

describe('formatBonusPoints', () => {
  it('shows whole points plain and fractions with two decimals', () => {
    expect(formatBonusPoints(50)).toBe('50');
    expect(formatBonusPoints(1.09)).toBe('1.09');
    expect(formatBonusPoints(1.5)).toBe('1.50');
  });
});
