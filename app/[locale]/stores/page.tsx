import type { Metadata } from 'next';

import { JsonLd } from '@/app/components/system/JsonLd';
import { ORG_SCHEMA_COPY, SCHEMA_DAYS as D, SEO, SITE_URL, STORE_SCHEMA_NAME as N } from '@/app/data/seoData';
import { type Store, STORE_SCHEMA_DEFAULTS } from '@/app/data/stores';
import { StoreLocationsPage } from '@/app/pages/StoreLocationsPage';
import { loadPageBlocksByUrl } from '@/lib/oneentry/blocks/page-blocks';
import { withCmsSeo } from '@/lib/oneentry/catalog/page-seo';
import { loadStoreLocationsPage } from '@/lib/oneentry/catalog/store-locations-page';
import { loadStores } from '@/lib/oneentry/catalog/stores';
import { failRenderIfDegraded } from '@/lib/oneentry/degraded';

/** Title/description/keywords/canonical come from the OE `stores` page when an editor filled them. */
export async function generateMetadata(): Promise<Metadata> {
  return withCmsSeo('stores', SEO.stores);
}

// ISR — stores barely change.
export const revalidate = 3600;

function buildStoreSchema(store: Store) {
  return {
    '@context': 'https://schema.org',
    '@type': ORG_SCHEMA_COPY.schemaType,
    name: `${N.prefix} ${N.separator} ${store.name}`,
    image: store.image,
    address: {
      '@type': 'PostalAddress',
      streetAddress: store.address,
      addressLocality: store.city,
      postalCode: store.postcode,
      addressCountry: STORE_SCHEMA_DEFAULTS.addressCountry,
    },
    telephone: store.phone,
    email: store.email,
    url: `${SITE_URL}/stores`,
    // CMS hours carry exact days and times; the display label (localised, e.g. "Mo. – Sa.") is only the
    // fallback for the mock list.
    openingHoursSpecification: store.hours.map((h) => ({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: h.dayOfWeek ?? mapDayLabel(h.day),
      opens: (h.opens ?? h.time.split(' – ')[0]) + ':00',
      closes: (h.closes ?? h.time.split(' – ')[1] ?? h.time.split(' – ')[0]) + ':00',
    })),
    hasMap: store.mapUrl,
    currenciesAccepted: STORE_SCHEMA_DEFAULTS.currenciesAccepted,
    paymentAccepted: STORE_SCHEMA_DEFAULTS.paymentAccepted,
    priceRange: STORE_SCHEMA_DEFAULTS.priceRange,
  };
}

// Map human-readable day labels to schema.org day names
function mapDayLabel(day: string): string[] {
  const map: Record<string, string[]> = {
    [D.monThruSat]: [D.monday, D.tuesday, D.wednesday, D.thursday, D.friday, D.saturday],
    [D.monThruSatHyphen]: [D.monday, D.tuesday, D.wednesday, D.thursday, D.friday, D.saturday],
    [D.monday]: [D.monday],
    [D.tuesday]: [D.tuesday],
    [D.wednesday]: [D.wednesday],
    [D.thursday]: [D.thursday],
    [D.friday]: [D.friday],
    [D.saturday]: [D.saturday],
    [D.sunday]: [D.sunday],
    [D.bankHolidays]: [],
  };
  return map[day] ?? [];
}

export default async function Page() {
  const [stores, cmsPage, pageBlocks] = await Promise.all([
    loadStores(),
    loadStoreLocationsPage(),
    // OE-attached blocks for the `stores` page.
    loadPageBlocksByUrl('stores'),
  ]);
  // The mock store list must never be the cached version of this page.
  failRenderIfDegraded('stores page', stores);
  const schemas = stores.map(buildStoreSchema);
  return (
    <>
      {schemas.map((schema, i) => (
        <JsonLd key={i} data={schema} />
      ))}
      <StoreLocationsPage initialStores={stores} cmsPage={cmsPage} pageBlocks={pageBlocks} />
    </>
  );
}
