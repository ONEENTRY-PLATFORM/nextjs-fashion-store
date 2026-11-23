import type { IDiscountCondition, IDiscountsEntity } from 'oneentry/types';

import { REVALIDATE_PRODUCT } from '@/lib/isr';
import { type CatalogProduct, loadProductAttributeMarkers } from '@/lib/oneentry/catalog/products';
import { nullIfUnavailable } from '@/lib/oneentry/degraded';
import { cacheUnlessDegraded } from '@/lib/oneentry/degraded-cache';
import { getApi, isError, isOneEntryEnabled, throwIfTransient } from '@/lib/oneentry/index';
import { DEFAULT_LOCALE } from '@/lib/oneentry/locale';
import { withTiming } from '@/lib/oneentry/profiling';

/** OE `Discounts.getDiscountByMarker` marker for the "bonus per purchase" rule that the tenant admin manages from the OE admin panel. */
const PURCHASE_BONUS_MARKER = 'purchase-of-goods';

/** A condition as read here (see `product-discount.ts`): the SDK 1.0.181 shape, with the legacy `type` spelling still accepted. */
type RawCondition = {
  type?: string;
  conditionType?: IDiscountCondition['conditionType'] | string;
  value?: unknown;
  /** What the condition points at: product ids for `PRODUCT`, attribute markers for `ATTRIBUTE`. */
  entityIds?: Array<{ id?: unknown }> | null;
};

/** `IDiscountsEntity` with every field optional and `conditions` replaced by the shape the API really sends. */
type RawBonusRule = Omit<Partial<IDiscountsEntity>, 'conditions'> & {
  conditions?: RawCondition[];
  conditionLogic?: string;
  userGroups?: Array<{ id?: unknown }> | null;
};

function condType(c: RawCondition): string {
  return (c.type ?? c.conditionType ?? '').toUpperCase();
}

/** Pull numeric ids out of a condition value regardless of shape: scalar, array, or `{ ids: [...] }` / `{ id: N }`. */
function extractIds(value: unknown): number[] {
  if (value == null) return [];
  if (typeof value === 'number') return Number.isFinite(value) ? [value] : [];
  if (typeof value === 'string') {
    const n = Number(value);
    return Number.isFinite(n) ? [n] : [];
  }
  if (Array.isArray(value)) return value.flatMap((v) => extractIds(v));
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if ('ids' in obj) return extractIds(obj.ids);
    if ('id' in obj) return extractIds(obj.id);
  }
  return [];
}

/** Pull category needles (ids, markers, or paths) out of a condition value. */
function extractCategoryNeedles(value: unknown): string[] {
  if (value == null) return [];
  if (typeof value === 'string' || typeof value === 'number') return [String(value)];
  if (Array.isArray(value)) return value.flatMap((v) => extractCategoryNeedles(v));
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const nested = obj.ids ?? obj.markers ?? obj.paths ?? obj.id ?? obj.marker ?? obj.path;
    if (nested != null) return extractCategoryNeedles(nested);
  }
  return [];
}

function categoryMatches(needle: string, productCategories: string[]): boolean {
  return productCategories.some(
    (cat) => cat === needle || cat.split('/').filter(Boolean).includes(needle) || cat.includes(needle),
  );
}

/** Fetch the `purchase-of-goods` bonus rule once per revalidation window. */
const loadPurchaseBonusRuleCached = cacheUnlessDegraded(
  async (): Promise<RawBonusRule | null> => {
    const result = await getApi().Discounts.getDiscountByMarker(PURCHASE_BONUS_MARKER, DEFAULT_LOCALE);
    // A failed read throws out of the cache scope instead of caching "no bonus rule".
    throwIfTransient(result, 'purchase bonus rule');
    if (isError(result)) return null;
    return result as RawBonusRule;
  },
  ['oe-discount-purchase-of-goods'],
  { revalidate: REVALIDATE_PRODUCT, tags: ['oe-discounts'] },
);

/** Compute the bonus points a shopper earns when buying `oeProduct` under the `purchase-of-goods` rule. */
export const loadPurchaseBonusForProduct = withTiming('loadPurchaseBonusForProduct', _loadPurchaseBonusForProduct);

async function _loadPurchaseBonusForProduct(
  oeProduct: Pick<CatalogProduct, 'id' | 'price' | 'categories'>,
): Promise<{ points: number } | null> {
  if (!isOneEntryEnabled) return null;

  const rule = await loadPurchaseBonusRuleCached().catch(nullIfUnavailable);
  if (!rule || !rule.discountValue) return null;

  const now = Date.now();
  if (rule.startDate && new Date(rule.startDate).getTime() > now) return null;
  if (rule.endDate && new Date(rule.endDate).getTime() < now) return null;

  const conditions = rule.conditions ?? [];
  const productConds = conditions.filter((c) => condType(c) === 'PRODUCT');
  const categoryConds = conditions.filter((c) => condType(c) === 'CATEGORY');

  // Rule with per-product or per-category scope: at least one such condition must match the current product.
  if (productConds.length > 0 || categoryConds.length > 0) {
    const productMatches = productConds.some((c) => extractIds(c.value).includes(oeProduct.id));
    const categoryMatchesRule = categoryConds.some((c) =>
      extractCategoryNeedles(c.value).some((needle) => categoryMatches(needle, oeProduct.categories)),
    );
    if (!productMatches && !categoryMatchesRule) return null;
  }

  const dv = rule.discountValue;
  const dtype = (dv.discountType ?? '').toUpperCase();
  const rawValue = Number(dv.value ?? 0);
  if (!Number.isFinite(rawValue) || rawValue <= 0) return null;

  let points = 0;
  if (dtype === 'PERCENT' || dtype === 'PERCENTAGE') {
    // To the cent, the way the platform credits it (1 % of $259 is 2.59, not 3).
    points = Math.round(oeProduct.price * rawValue) / 100;
  } else if (dtype === 'FIXED_AMOUNT') {
    points = Math.round(rawValue);
  }
  if (points <= 0) return null;

  return { points };
}

/**
 * The `purchase-of-goods` rule reduced to what an order-level estimate needs.
 *
 * The cart and the confirmation page promised `total × 10` points while the platform credited
 * what this rule says (1 % on the tenant: 1.09 for a $109 order). `null` means "do not promise
 * anything": no active rule, OneEntry did not answer, or the rule has a condition the storefront
 * cannot evaluate.
 */
export interface PurchaseBonusTerms {
  /** Percent of the paid amount, or a fixed number of points per order. */
  kind: 'percent' | 'fixed';
  value: number;
  /** Upper bound on the points of one order, when the rule sets one (`0` on the platform means none). */
  maxAmount: number | null;
  /** The asked-about products the rule applies to; `null` when it applies to every product. */
  productIds: number[] | null;
  /** User groups the rule is limited to; `null` when every shopper earns. */
  userGroupIds: number[] | null;
}

const asIds = (list: Array<{ id?: unknown }> | null | undefined): number[] =>
  (list ?? []).map((e) => Number(e?.id)).filter((n) => Number.isFinite(n) && n > 0);

const asMarkers = (list: Array<{ id?: unknown }> | null | undefined): string[] =>
  (list ?? []).map((e) => (typeof e?.id === 'string' ? e.id : '')).filter((m) => m.length > 0);

/**
 * Terms of the bonus rule for a purchase of `productIds`.
 *
 * Product-scoped conditions are evaluated here, on the server: `PRODUCT` (the product is listed) and
 * `ATTRIBUTE` with `exs` (the product has a value for the attribute), combined by the rule's
 * `conditionLogic` (`AND` / otherwise `OR`).
 */
export async function loadPurchaseBonusTerms(productIds: number[] = []): Promise<PurchaseBonusTerms | null> {
  if (!isOneEntryEnabled) return null;
  const rule = await loadPurchaseBonusRuleCached().catch(nullIfUnavailable);
  if (!rule?.discountValue) return null;

  const now = Date.now();
  if (rule.startDate && new Date(rule.startDate).getTime() > now) return null;
  if (rule.endDate && new Date(rule.endDate).getTime() < now) return null;

  const dv = rule.discountValue;
  const dtype = (dv.discountType ?? '').toUpperCase();
  const value = Number(dv.value ?? 0);
  if (!Number.isFinite(value) || value <= 0) return null;
  const kind = dtype === 'PERCENT' || dtype === 'PERCENTAGE' ? 'percent' : dtype === 'FIXED_AMOUNT' ? 'fixed' : null;
  if (!kind) return null;
  const max = Number(dv.maxAmount);
  const groups = asIds(rule.userGroups);

  const conditions = rule.conditions ?? [];
  let scoped: number[] | null = null;
  if (conditions.length > 0) {
    const attributeConds = conditions.filter((c) => condType(c) === 'ATTRIBUTE');
    const understood = conditions.every(
      (c) =>
        condType(c) === 'PRODUCT' ||
        (condType(c) === 'ATTRIBUTE' && (c.value as { condition?: unknown } | null)?.condition === 'exs'),
    );
    if (!understood) return null;
    const markersById = attributeConds.length > 0 ? await loadProductAttributeMarkers(productIds) : new Map();
    // A product OneEntry did not return cannot be judged: promise nothing rather than guess.
    if (attributeConds.length > 0 && productIds.some((id) => !markersById.has(id))) return null;
    const matches = (id: number, c: RawCondition): boolean =>
      condType(c) === 'PRODUCT'
        ? [...asIds(c.entityIds), ...extractIds(c.value)].includes(id)
        : asMarkers(c.entityIds).some((m) => markersById.get(id)?.has(m) ?? false);
    const all = (rule.conditionLogic ?? '').toUpperCase() === 'AND';
    scoped = productIds.filter((id) => (all ? conditions.every((c) => matches(id, c)) : conditions.some((c) => matches(id, c))));
  }

  return {
    kind,
    value,
    maxAmount: Number.isFinite(max) && max > 0 ? max : null,
    productIds: scoped,
    userGroupIds: groups.length > 0 ? groups : null,
  };
}
