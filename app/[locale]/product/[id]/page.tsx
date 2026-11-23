import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';

import { JsonLd } from '@/app/components/system/JsonLd';
import type { CatalogProduct as PdpCatalogProduct } from '@/app/data/productCatalog';
import { PRODUCT_META_COPY as PM, SCHEMA_BREADCRUMBS as BC, SITE_URL } from '@/app/data/seoData';
import { FrequentlyOrderedAsync } from '@/app/pages/product/FrequentlyOrderedAsync';
import { RecommendationsSkeleton } from '@/app/pages/product/RecommendationsSkeleton';
import { ReviewsAsync } from '@/app/pages/product/ReviewsAsync';
import { ReviewsSkeleton } from '@/app/pages/product/ReviewsSkeleton';
import { ProductDetailPage } from '@/app/pages/ProductDetailPage';
import { priceValidUntil } from '@/app/utils/price-valid-until';
import { loadProductBlocks } from '@/lib/oneentry/blocks/page-blocks';
import { adaptCatalogProductToPdpProduct } from '@/lib/oneentry/catalog/adapt';
import { loadCatalogRoutes } from '@/lib/oneentry/catalog/catalog-routes';
import { categoryPathToBreadcrumbs, categoryPathToViewAllHref, loadProductById } from '@/lib/oneentry/catalog/products';
import { loadProductSpecLabels } from '@/lib/oneentry/catalog/spec-labels';
import { loadStores } from '@/lib/oneentry/catalog/stores';
import { getSiteSettings } from '@/lib/oneentry/dictionary';
import { loadPurchaseBonusForProduct } from '@/lib/oneentry/discounts/purchase-bonus';
import { FormPlaceholdersProvider } from '@/lib/oneentry/forms/FormPlaceholdersContext';
import { loadFormContent } from '@/lib/oneentry/forms/placeholders';

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const numericId = /^\d+$/.test(id) ? Number(id) : null;
  const product =
    numericId !== null
      ? await loadProductById(numericId).then((p) => (p ? adaptCatalogProductToPdpProduct(p) : null))
      : null;

  // Brand name, currency and the delivery promise quoted in the description are editor-owned, and must match the offer the same page publishes as structured data further down.
  const { brand: siteBrand, commerce, currency } = await getSiteSettings();

  if (!product) {
    return {
      title: PM.notFoundTitleTpl(siteBrand.siteName),
      robots: { index: false, follow: false },
    };
  }

  const price = PM.pricedAsTpl(currency.symbol, product.salePrice, product.price);

  const title = `${product.name} | ${product.brand ?? siteBrand.siteName}`;
  const description = `${PM.buyTpl(product.name, product.brand ?? siteBrand.siteName, price)} ${
    product.productDetails?.[0] ?? PM.fallbackDescription
  } ${PM.shippingNoteTpl(currency.symbol, commerce.freeShippingThreshold)}`;

  return {
    title,
    description,
    keywords: [
      product.name,
      product.brand,
      product.clothingType ?? product.shoeType ?? product.bagType ?? product.accessoryType,
      product.material,
      PM.keywordBuyOnline,
      siteBrand.siteName,
    ]
      .filter(Boolean)
      .join(', '),
    openGraph: {
      title,
      description,
      type: 'website',
      url: `${SITE_URL}/product/${id}`,
      siteName: siteBrand.siteName,
      images: [
        {
          url: product.image,
          width: 1080,
          height: 1080,
          alt: product.name,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [product.image],
      // Price + availability shown directly in Twitter card preview
      // @ts-expect-error Next.js Metadata doesn't type custom twitter fields
      label1: PM.twitterPriceLabel,
      data1: product.salePrice ? `${currency.symbol}${product.salePrice}` : `${currency.symbol}${product.price}`,
      label2: PM.twitterAvailLabel,
      data2: product.inStock === false ? PM.outOfStock : PM.inStock,
    },
    // Facebook product namespace tags for richer social previews
    other: {
      'product:price:amount': product.salePrice ?? product.price,
      'product:price:currency': currency.code,
    },
    alternates: { canonical: `${SITE_URL}/product/${id}` },
    robots: { index: true, follow: true },
  };
}

// ISR route: PDP HTML is cached for 30 min, then background revalidation refreshes it.
//
// It used to be 120 s, which on Vercel is a self-inflicted bill: `robots.ts` invites a dozen AI
// crawlers onto `/product/`, `sitemap.ts` hands them every product in both locales, and each
// re-crawl past the window rewrites the HTML *and* the RSC payload — ~20 k ISR Write Units a day.
// Price and stock changes that cannot wait for the window already have a faster path: the
// `oe-products` tag, dropped on order placement (`revalidate-action.ts`).
export const revalidate = 1800;

// Next.js 16: routes with a dynamic segment (`[id]`) that don't declare `generateStaticParams` are treated as fully dynamic.
export async function generateStaticParams() {
  return [];
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  // A non-numeric `id` can never resolve, so it is rejected before a single OE round-trip. This
  // guard is what bounds the ISR key space: the route used to answer 200 for *any* `id` — the
  // client component's own `notFound()` fires too late — so `/product/<anything>` earned itself a
  // permanent cache entry, and a crawler walking made-up ids could mint them without limit.
  const numericId = /^\d+$/.test(id) ? Number(id) : null;
  if (numericId === null) notFound();
  // PDP copy now travels with the root layout's dictionary, so this is just the product load.
  const oeProductRaw = await loadProductById(numericId);
  if (!oeProductRaw) notFound();
  // Brand, currency and the delivery / returns terms published as structured data are editor-owned — the same values the metadata above quotes.
  const { brand: siteBrand, commerce, currency } = await getSiteSettings();
  // Purchase-bonus badge: shown only when the OE `purchase-of-goods` rule applies to this product.
  const purchaseBonus = await loadPurchaseBonusForProduct(oeProductRaw);
  // Reviews used to be pre-seeded here with a sync `loadProductReviews(50)` for the sub-title stars + "(N reviews)" hint, but that added a whole OE form-data round-trip to TTFB.
  const specLabels = await loadProductSpecLabels();
  const oeProduct: PdpCatalogProduct = adaptCatalogProductToPdpProduct(oeProductRaw, specLabels ?? undefined);
  const product = oeProduct;
  // Build the breadcrumb chain from the product's OE category path so each product lands on its actual taxonomy rather than a hardcoded one.
  const productCategory = oeProductRaw?.categories?.[0];
  const genderSegment = (productCategory ?? '').split('/').filter(Boolean)[0];
  const genderHref = await (async () => {
    if (!genderSegment) return undefined;
    const routes = (await loadCatalogRoutes()).filter((r) => r.gender === genderSegment);
    // `clothing` is the landing every other gender link in the storefront uses (`PAGE_REGISTRY`, the empty-cart CTA, the store locator …).
    const landing = routes.find((r) => r.path === `${genderSegment}/clothing`) ?? routes[0];
    return landing ? `/${landing.path}` : undefined;
  })();
  const categoryBreadcrumbs = categoryPathToBreadcrumbs(productCategory, genderHref);

  // Reviews stream in client-side, so at render they are usually empty; the platform's own rating
  // (`averageValue` / `votes`) is what the structured data publishes. Without votes there is no
  // rating to publish — a `0 / 0` AggregateRating is invalid and misleads search engines.
  const reviews = product?.reviews ?? [];
  const avgRating =
    reviews.length > 0
      ? Math.round((reviews.reduce((s, r) => s + r.rating, 0) / reviews.length) * 10) / 10
      : Math.round(oeProductRaw.ratingAverage * 10) / 10;
  const ratingCount = reviews.length > 0 ? reviews.length : oeProductRaw.ratingVotes;

  const productSpecs = product?.specs ?? [];
  const materialSpec = productSpecs.find(
    (s) => s.label === PM.specCompositionLabel || s.label === PM.specMaterialLabel,
  );

  const productSchema = product
    ? {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: product.name,
        image: [product.image, ...(product.galleryImages ?? [])].filter(Boolean),
        description: product.productDetails?.[0] ?? `${product.name} by ${product.brand ?? siteBrand.siteName}`,
        brand: {
          '@type': 'Brand',
          name: product.brand ?? siteBrand.siteName,
        },
        sku: id,
        ...(materialSpec ? { material: materialSpec.value } : {}),
        additionalProperty: productSpecs.map((s) => ({
          '@type': 'PropertyValue',
          name: s.label,
          value: s.value,
        })),
        // Not published when the editor hid the product's aggregated rating (OE `showAggregatedRating`).
        ...(oeProductRaw.showAggregatedRating &&
          ratingCount > 0 && {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: avgRating,
            ratingCount,
            bestRating: 5,
            worstRating: 1,
          },
        }),
        review: reviews.map((r) => ({
          '@type': 'Review',
          name: r.title,
          reviewBody: r.body,
          reviewRating: {
            '@type': 'Rating',
            ratingValue: r.rating,
            bestRating: 5,
            worstRating: 1,
          },
          author: {
            '@type': 'Person',
            name: r.author,
          },
          datePublished: r.date,
        })),
        offers: {
          '@type': 'Offer',
          url: `${SITE_URL}/product/${id}`,
          priceCurrency: currency.code,
          price: product.salePrice ?? product.price,
          priceValidUntil: priceValidUntil(),
          availability: product.inStock !== false ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
          itemCondition: 'https://schema.org/NewCondition',
          seller: {
            '@type': 'Organization',
            name: siteBrand.siteName,
          },
          shippingDetails: {
            '@type': 'OfferShippingDetails',
            shippingRate: {
              '@type': 'MonetaryAmount',
              value: product.price >= commerce.freeShippingThreshold ? '0' : String(commerce.standardShippingPrice),
              currency: currency.code,
            },
            shippingDestination: {
              '@type': 'DefinedRegion',
              addressCountry: commerce.deliveryCountry,
            },
            deliveryTime: {
              '@type': 'ShippingDeliveryTime',
              handlingTime: { '@type': 'QuantitativeValue', minValue: 0, maxValue: 1, unitCode: 'DAY' },
              transitTime: {
                '@type': 'QuantitativeValue',
                minValue: commerce.deliveryMinDays,
                maxValue: commerce.deliveryMaxDays,
                unitCode: 'DAY',
              },
            },
          },
          hasMerchantReturnPolicy: {
            '@type': 'MerchantReturnPolicy',
            applicableCountry: commerce.deliveryCountry,
            returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
            merchantReturnDays: commerce.returnWindowDays,
            returnMethod: 'https://schema.org/ReturnByMail',
            returnFees: 'https://schema.org/FreeReturn',
          },
        },
      }
    : null;

  // Structured data mirrors the visible breadcrumb: the same category chain, with each crumb's own url where the storefront has one.
  const breadcrumbSchema = product
    ? {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: BC.home, item: SITE_URL },
          ...categoryBreadcrumbs.map((crumb, i) => ({
            '@type': 'ListItem',
            position: i + 2,
            name: crumb.name,
            ...(crumb.href ? { item: `${SITE_URL}${crumb.href}` } : {}),
          })),
          {
            '@type': 'ListItem',
            position: categoryBreadcrumbs.length + 2,
            name: product.name,
            item: `${SITE_URL}/product/${id}`,
          },
        ],
      }
    : null;

  // Reviews and the "You May Also Like" carousel each get their own Suspense boundary so the main PDP body renders immediately.
  const categoryViewAllHref = categoryPathToViewAllHref(productCategory);
  // Full OE category path (e.g. `/women/women_clothing/outerwear`).
  const productCategoryPath = productCategory;
  // Effective gender for the recommendations filter.
  const effectiveGender: 'W' | 'M' | 'U' | '' = (() => {
    const g = oeProductRaw?.gender;
    if (g) return g;
    const p = (productCategoryPath ?? '').toLowerCase();
    if (p.startsWith('/women')) return 'W';
    if (p.startsWith('/men')) return 'M';
    return '';
  })();
  const reviewsSlot = (
    <Suspense fallback={<ReviewsSkeleton />}>
      <ReviewsAsync productId={numericId} showAggregatedRating={oeProductRaw.showAggregatedRating} />
    </Suspense>
  );
  const recommendationsSlot = (
    <Suspense fallback={<RecommendationsSkeleton />}>
      <FrequentlyOrderedAsync
        productId={numericId}
        categoryViewAllHref={categoryViewAllHref}
        productGender={effectiveGender}
      />
    </Suspense>
  );

  // OE-attached product blocks (`Products.getProductBlockById`).
  const productBlocks = await loadProductBlocks(numericId);

  // Reserve-in-store picker: real branches from the OE `stores` page tree, slimmed to what the modal renders.
  const reserveStores = (await loadStores()).map((s) => ({
    id: s.id,
    ...(s.oeId !== undefined && { oeId: s.oeId }),
    name: s.name,
    address: [s.address, s.postcode].filter(Boolean).join(', '),
  }));

  // `reserve_in_store` is the one OE form that only this route renders, so its content is loaded here instead of the root layout.
  const reserveInStoreForm = await loadFormContent('reserve_in_store');

  return (
    <>
      {productSchema && <JsonLd data={productSchema} />}
      {breadcrumbSchema && <JsonLd data={breadcrumbSchema} />}
      <FormPlaceholdersProvider forms={{ reserve_in_store: reserveInStoreForm }}>
        <ProductDetailPage
          initialProduct={oeProduct ?? undefined}
          categoryBreadcrumbs={categoryBreadcrumbs}
          reviewsSlot={reviewsSlot}
          recommendationsSlot={recommendationsSlot}
          currentGender={oeProductRaw?.gender}
          bonusPoints={purchaseBonus?.points}
          categoryViewAllHref={categoryViewAllHref}
          productBlocks={productBlocks}
          reserveStores={reserveStores}
        />
      </FormPlaceholdersProvider>
    </>
  );
}
