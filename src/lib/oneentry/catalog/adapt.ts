import type { Product } from '@/app/components/product/ProductCard';
import { CURRENCY } from '@/app/data/currencyConfig';
import type { CatalogProduct as PdpCatalogProduct } from '@/app/data/productCatalog';

import type { CatalogProduct } from './products';

const COLOR_NAME_TO_HEX: Record<string, string> = {
  black: '#000000',
  white: '#FFFFFF',
  grey: '#808080',
  gray: '#808080',
  red: '#DA1E1E',
  blue: '#1B3A5C',
  navy: '#1B3A5C',
  green: '#16A34A',
  brown: '#8B4513',
  camel: '#C19A6B',
  beige: '#D2B48C',
  burgundy: '#800020',
  pink: '#FFC0CB',
  purple: '#7C3AED',
  yellow: '#FFD700',
  orange: '#FFA500',
  cream: '#FFFDD0',
  ivory: '#FFFFF0',
  khaki: '#BDB76B',
  olive: '#808000',
  multicolour: '#7C3AED',
  multicolor: '#7C3AED',
  silver: '#C0C0C0',
  gold: '#FFD700',
  taupe: '#8B7355',
};

const colorToHex = (name: string): string => COLOR_NAME_TO_HEX[name.toLowerCase().trim()] ?? '#999999';

const TAG_TO_LABEL: Record<string, string> = {
  Sale: 'SALE',
  New: 'NEW',
  Bestseller: 'BESTSELLER',
};

/** Map an OneEntry product to the storefront `Product` shape used by ProductCard / CatalogTemplate. */
export function adaptCatalogProductToUiProduct(p: CatalogProduct): Product {
  const formatPrice = (n: number): string => CURRENCY.format(n);
  const label = TAG_TO_LABEL[p.tag] ?? p.tag;
  const variantHasStock = (v: { stock: number; statusIdentifier: string }) =>
    v.stock > 0 || v.statusIdentifier !== 'out_of_stock';
  const inStock = p.statusIdentifier !== 'out_of_stock';
  // Slim variant descriptors — carry only the fields ProductCard / QuickView need to swap when the shopper flips through colors or sizes.
  const variants = p.variants?.map((v) => ({
    id: String(v.id),
    colors: v.colors,
    sizes: v.sizes,
    price: formatPrice(v.price),
    ...(v.salePrice !== undefined && v.salePrice < v.price && { salePrice: formatPrice(v.salePrice) }),
    sku: v.sku,
    // Cards render the light ~300px `thumb`; the PDP adapter keeps the full-res gallery.
    image: v.previewThumb,
    images: v.imagesThumb,
    imageBlurs: v.imageBlurs,
    inStock: variantHasStock(v),
    // Forward numeric stock so QuickView's Add-to-Cart can seed the cart item's `stockLimit`. Zero + status-only tracking leaves `stock` undefined.
    ...(v.stock > 0 && { stock: v.stock }),
    ...(v.statusIdentifier && { statusIdentifier: v.statusIdentifier }),
  }));
  // Per-swatch availability: a colour is buyable when at least one linked variant carrying it has stock.
  const srcVariants = Array.isArray(p.variants) ? p.variants : [];
  const colorStock =
    srcVariants.length > 0
      ? p.colors.map((c) => srcVariants.some((v) => v.colors.includes(c) && variantHasStock(v)))
      : undefined;
  return {
    id: String(p.id),
    name: p.title,
    brand: p.brand || undefined,
    price: formatPrice(p.price),
    ...(p.salePrice !== undefined && p.salePrice < p.price && { salePrice: formatPrice(p.salePrice) }),
    // Catalog card paints the light ~300px `thumb`; the PDP adapter serves full-res.
    image: p.previewThumb,
    colorImages: p.imagesThumb.slice(0, p.colors.length || 1),
    // Keyed by URL, so slicing `imagesThumb` above cannot desync it.
    imageBlurs: p.imageBlurs,
    label: label || undefined,
    colors: p.colors,
    colorStock,
    sizes: p.sizes,
    inStock,
    season: p.season || undefined,
    material: p.materials[0],
    style: p.styles[0],
    brandCountry: p.country || undefined,
    fit: p.fit || undefined,
    liningMaterial: p.liningMaterial || undefined,
    insulation: p.insulation || undefined,
    productDetails: p.productDetails.length > 0 ? p.productDetails : undefined,
    careInstructions: p.careInstructions.length > 0 ? p.careInstructions : undefined,
    // Fall back to the category path (`/women/...` vs `/men/...`) when the OE `gender` attribute is left blank.
    gender: p.gender || genderFromCategoryPath(p.categories[0]) || undefined,
    ...(variants && variants.length > 0 && { variants }),
    // Forward product-level stock — QuickView uses it as a fallback for `stockLimit` when the product has no variants (single-SKU items).
    ...(p.stock > 0 && { stock: p.stock }),
    // OE status flag so QuickView/PDP can render Coming Soon / Pre-order copy instead of just In Stock / Out of Stock.
    ...(p.statusIdentifier && { statusIdentifier: p.statusIdentifier }),
  };
}

function genderFromCategoryPath(path: string | undefined): 'W' | 'M' | '' {
  const p = (path ?? '').toLowerCase();
  if (p.startsWith('/women') || p.includes('/women/') || p.startsWith('home2/women')) return 'W';
  if (p.startsWith('/men') || p.includes('/men/') || p.startsWith('home2/men')) return 'M';
  return '';
}

/** Sale-page bucket ids. */
export type SaleCategoryId =
  'womenClothing' | 'menClothing' | 'womenShoes' | 'menShoes' | 'bags' | 'accessories' | 'other';

/** Infer the Sale-page bucket from an OneEntry category path. */
export function saleCategoryFor(p: CatalogProduct): SaleCategoryId {
  const path = (p.categories[0] ?? '').toLowerCase();
  if (path.startsWith('/women/women_clothing')) return 'womenClothing';
  if (path.startsWith('/men/men_clothing')) return 'menClothing';
  if (path.startsWith('/women/women_shoes')) return 'womenShoes';
  if (path.startsWith('/men/men_shoes')) return 'menShoes';
  if (path.startsWith('/women/women_bags') || path.startsWith('/men/men_bags')) return 'bags';
  if (path.startsWith('/women/women_accessories') || path.startsWith('/men/men_accessories')) return 'accessories';
  return 'other';
}

/** New-Arrivals bucket ids — see the note on `SaleCategoryId`. */
export type NewArrivalCategoryId = 'clothing' | 'shoes' | 'accessories';

/** Infer the New-Arrivals bucket from an OneEntry category path. */
export function newArrivalCategoryFor(p: CatalogProduct): NewArrivalCategoryId {
  const path = (p.categories[0] ?? '').toLowerCase();
  if (path.includes('_shoes')) return 'shoes';
  if (path.includes('_bags') || path.includes('_accessories')) return 'accessories';
  return 'clothing';
}

/** Map an OneEntry product to the rich PDP CatalogProduct shape used by ProductDetailPage. */
export function adaptCatalogProductToPdpProduct(
  p: CatalogProduct,
  specLabels?: Partial<Record<ProductSpecKey, string>>,
): PdpCatalogProduct {
  const specs = buildProductSpecs(p, specLabels);
  // Per-colour / per-size availability derived from the variant family.
  const srcVariants = Array.isArray(p.variants) ? p.variants : [];
  const hasVariants = srcVariants.length > 0;
  // Many OE tenants track availability through `statusIdentifier` alone and never write to the numeric `stock` field.
  const variantHasStock = (v: { stock: number; statusIdentifier: string }) =>
    v.stock > 0 || v.statusIdentifier !== 'out_of_stock';
  const colorStock = hasVariants
    ? p.colors.map((c) => srcVariants.some((v) => v.colors.includes(c) && variantHasStock(v)))
    : undefined;
  const sizeAvailability = hasVariants
    ? new Map(p.sizes.map((s) => [s, srcVariants.some((v) => v.sizes.includes(s) && variantHasStock(v))]))
    : null;
  // Slim variant list for PDP so it can recompute size availability per the currently selected colour.
  const pdpVariants = hasVariants
    ? srcVariants.map((v) => ({
        id: String(v.id),
        colors: v.colors.map(colorToHex),
        sizes: v.sizes,
        inStock: variantHasStock(v),
        // Only forward numeric stock when OE tracks it (> 0).
        ...(v.stock > 0 && { stock: v.stock }),
        price: v.price,
        // Per-variant discounted price from `applyProductDiscount`. Only forward when strictly below the original.
        ...(v.salePrice !== undefined && v.salePrice < v.price && { salePrice: v.salePrice }),
        sku: v.sku,
        image: v.preview,
        images: v.images,
        imageBlurs: v.imageBlurs,
        descriptionHtml: v.descriptionHtml,
        statusIdentifier: v.statusIdentifier,
      }))
    : undefined;
  return {
    id: String(p.id),
    name: p.title,
    brand: p.brand,
    price: p.price,
    // Discounted price snapshot from `applyProductDiscount` (OE Discounts module).
    ...(p.salePrice !== undefined && p.salePrice < p.price && { salePrice: p.salePrice }),
    image: p.preview,
    colors: p.colors.map(colorToHex),
    colorImages: p.images.length >= p.colors.length ? p.images.slice(0, p.colors.length) : undefined,
    colorStock,
    // OE tenants often track availability through `statusIdentifier` alone and leave the numeric stock field at 0.
    inStock: p.stock > 0 || p.statusIdentifier !== 'out_of_stock',
    // Only forward numeric stock when OE tracks it (> 0).
    ...(p.stock > 0 && { stock: p.stock }),
    galleryImages: p.images.length > 0 ? p.images : undefined,
    imageBlurs: p.imageBlurs,
    showAggregatedRating: p.showAggregatedRating,
    sizeOptions: p.sizes.map((s) => ({
      label: s,
      available: sizeAvailability ? (sizeAvailability.get(s) ?? true) : true,
    })),
    // The detail accordion expects an array of short bullets — `productDetails` already comes from the OE `details_5` list.
    productDetails: p.productDetails.length > 0 ? p.productDetails : undefined,
    descriptionHtml: p.descriptionHtml || undefined,
    careInstructions: p.careInstructions.length > 0 ? p.careInstructions : undefined,
    specs: specs.length > 0 ? specs : undefined,
    material: p.materials[0],
    // Stamp gender (OE attr → category-path fallback) so PDP can pass it to Recently-Viewed → gender-aware carousels don't have to guess later.
    gender: p.gender || genderFromCategoryPath(p.categories[0]) || undefined,
    variants: pdpVariants,
  };
}

/** Stable identifiers for the Specifications rows. */
export type ProductSpecKey = 'composition' | 'lining' | 'fit' | 'style' | 'season' | 'brandOrigin' | 'sku';

/** Offline defaults, kept in sync with the `product_specs` OE set. */
export const PRODUCT_SPEC_FALLBACK_LABELS: Record<ProductSpecKey, string> = {
  composition: 'Composition',
  lining: 'Lining',
  fit: 'Fit',
  style: 'Style',
  season: 'Season',
  brandOrigin: 'Brand origin',
  sku: 'SKU',
};

/** Build a per-product Specifications list from OE attributes. */
function buildProductSpecs(
  p: CatalogProduct,
  labels?: Partial<Record<ProductSpecKey, string>>,
): { key: ProductSpecKey; label: string; value: string }[] {
  const rows: Array<[ProductSpecKey, string | undefined]> = [
    ['composition', p.materials.join(', ')],
    ['lining', p.liningMaterial],
    ['fit', p.fit],
    ['style', p.styles[0]],
    ['season', p.season],
    ['brandOrigin', p.country],
    ['sku', p.sku],
  ];
  return rows
    .map(([key, value]) => ({
      key,
      label: labels?.[key] || PRODUCT_SPEC_FALLBACK_LABELS[key],
      value: (value ?? '').trim(),
    }))
    .filter((row) => row.value.length > 0);
}

/** Map a catalog slug (e.g. "women-clothing") to its OneEntry category path. */
export function catalogKeyToCategoryPath(catalogKey: string): string | null {
  // Derived, not looked up: OE names a category page `{parent}_{leaf}` (`women_clothing` under `women`), and the storefront key is that same url with hyphens.
  const key = (catalogKey ?? '').trim();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(key)) return null;
  return `/${key.slice(0, key.indexOf('-'))}/${key.replace(/-/g, '_')}`;
}
