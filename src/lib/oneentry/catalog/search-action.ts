'use server';
import type { Product } from '@/app/components/product/ProductCard';
import { toCmsLocale } from '@/lib/oneentry/locale';

import { adaptCatalogProductToUiProduct } from './adapt';
import { searchProducts } from './products';

/** Server-action wrapper for the combined vector + quick search loader. */
export async function searchProductsAction(query: string, locale?: string): Promise<Product[]> {
  // A server action cannot read the route's locale, so the page passes it. Without it /de searched the
  // English index: "mantel" found nothing while the CMS has 79 German "…mantel" titles.
  const products = await searchProducts(query, { limit: 12, lang: toCmsLocale(locale) });
  return products.map(adaptCatalogProductToUiProduct);
}
