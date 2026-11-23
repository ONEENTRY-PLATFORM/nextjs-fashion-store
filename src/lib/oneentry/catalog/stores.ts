import type { ILocalizeInfo, IPagesEntity, ITimeIntervalGroup } from 'oneentry/types';

import type { Store } from '@/app/data/stores';
import { STORES as MOCK_STORES } from '@/app/data/stores';
import { REVALIDATE_STORES } from '@/lib/isr';
import { currentCmsLocale } from '@/lib/oneentry/current-locale';
import { fallbackFor, fallbackForThrown } from '@/lib/oneentry/degraded';
import { cacheUnlessDegraded } from '@/lib/oneentry/degraded-cache';
import { getApiSafe, getImage, isError } from '@/lib/oneentry/index';
import { withTiming } from '@/lib/oneentry/profiling';
import { type Lang, t } from '@/lib/oneentry/system-text';

/** `IPagesEntity` types `localizeInfos` as already picked for the requested locale; OE also answers with the per-locale map on some paths, which is what `extractTitle` still handles. */
type StorePage = Omit<IPagesEntity, 'localizeInfos'> & {
  localizeInfos?: ILocalizeInfo | Record<string, ILocalizeInfo>;
};

const asString = (v: unknown): string => (typeof v === 'string' ? v : '');

const extractTitle = (raw: StorePage, lang: Lang): string => {
  const li = raw.localizeInfos ?? {};
  // SDK may return localizeInfos flat (already picked for lang) or wrapped by lang.
  const flat = li as ILocalizeInfo;
  if (typeof flat.title === 'string') return flat.title;
  const wrapped = (li as Record<string, ILocalizeInfo>)[lang];
  return asString(wrapped?.title);
};

const splitAddressPostcode = (full: string): { address: string; postcode: string } => {
  // OneEntry stores address+postcode in one string like "214 Oxford Street, W1C 1AX". Split off the last token after the final comma when it looks like a postcode.
  const trimmed = full.trim();
  const lastComma = trimmed.lastIndexOf(',');
  if (lastComma === -1) return { address: trimmed, postcode: '' };
  const tail = trimmed.slice(lastComma + 1).trim();
  const head = trimmed.slice(0, lastComma).trim();
  // UK postcode roughly: 2-4 chars + space + 3 chars
  if (/^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i.test(tail)) {
    return { address: head, postcode: tail };
  }
  return { address: trimmed, postcode: '' };
};

const extractServices = (rawValue: unknown): string[] => {
  if (!Array.isArray(rawValue)) return [];
  return rawValue.map((it) => asString((it as { title?: unknown })?.title)).filter((s) => s.length > 0);
};

const padHM = (n: number): string => String(n).padStart(2, '0');

type HM = { hours?: number; minutes?: number };
const minutesOf = (t: HM): number => (t.hours ?? 0) * 60 + (t.minutes ?? 0);
const hmOf = (m: number): string => `${padHM(Math.floor(m / 60))}:${padHM(m % 60)}`;

const SCHEMA_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** schema.org day names covered by a schedule's date range (inclusive, at most one week). */
function schemaDays(dates: unknown): string[] {
  if (!Array.isArray(dates) || dates.length === 0) return [];
  const from = new Date(String(dates[0]));
  const to = new Date(String(dates[dates.length - 1]));
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return [];
  const span = Math.min(6, Math.max(0, Math.round((to.getTime() - from.getTime()) / 86_400_000)));
  return Array.from({ length: span + 1 }, (_, i) => SCHEMA_DAYS[(from.getUTCDay() + i) % 7]);
}

/** Weekday span of a schedule's date range, e.g. "Mon – Sat", in the route's locale; `null` when it cannot be read. */
function weekdaySpan(dates: unknown, lang: Lang): string | null {
  if (!Array.isArray(dates) || dates.length === 0) return null;
  const from = new Date(String(dates[0]));
  const to = new Date(String(dates[dates.length - 1]));
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null;
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat(lang.replace('_', '-'), { weekday: 'short', timeZone: 'UTC' });
  } catch {
    return null;
  }
  const a = fmt.format(from);
  const b = fmt.format(to);
  return a === b ? a : `${a} – ${b}`;
}

const formatHours = (rawValue: unknown, dayLabel: string, lang: Lang): Store['hours'] => {
  // OneEntry stores opening hours as a timeInterval: groups → schedules → `[from, to]` pairs of `{ hours, minutes }`.
  // Editors enter a day as hourly slots (09–10, 10–11, … 20–21); rendering one row per slot showed only the first
  // hour. Touching slots are merged into one range per schedule, labelled with the schedule's weekdays.
  // Deliberately not `isTimeIntervalAttribute`: that guard needs the attribute's `type`, and this reads the bare `value`.
  if (!Array.isArray(rawValue) || rawValue.length === 0) return [];
  const groups = rawValue as ITimeIntervalGroup[];
  const out: Store['hours'] = [];
  for (const group of groups) {
    if (!Array.isArray(group?.values)) continue;
    for (const schedule of group.values) {
      if (!Array.isArray(schedule?.times)) continue;
      const slots = schedule.times
        .filter((pair) => Array.isArray(pair) && pair.length >= 2)
        .filter(([from, to]) => typeof from?.hours === 'number' && typeof to?.hours === 'number')
        .map(([from, to]) => [minutesOf(from), minutesOf(to)] as const)
        .sort((x, y) => x[0] - y[0]);
      const ranges: Array<[number, number]> = [];
      for (const [start, end] of slots) {
        const last = ranges[ranges.length - 1];
        if (last && start <= last[1]) last[1] = Math.max(last[1], end);
        else ranges.push([start, end]);
      }
      if (ranges.length === 0) continue;
      const dates = (schedule as { dates?: unknown }).dates;
      out.push({
        day: weekdaySpan(dates, lang) ?? dayLabel,
        time: ranges.map(([a, b]) => `${hmOf(a)} – ${hmOf(b)}`).join(', '),
        dayOfWeek: schemaDays(dates),
        opens: hmOf(ranges[0][0]),
        closes: hmOf(ranges[ranges.length - 1][1]),
      });
    }
  }
  return out;
};

/** OE stores the store tag/label as a single-value list attribute. */
const extractLabel = (rawValue: unknown): { title: string; value: string } => {
  if (!Array.isArray(rawValue) || rawValue.length === 0) return { title: '', value: '' };
  const first = rawValue[0] as { title?: unknown; value?: unknown };
  return {
    title: asString(first?.title),
    value: asString(first?.value),
  };
};

/**
 * One CMS store page as the storefront's `Store`.
 *
 * Only what the page holds. Empty fields used to be filled from the mock list *by position*, so a
 * store the editor had not finished showed another store's address ("King's Road — 214 Oxford
 * Street"), two stores shared one, and checkout offered pickup at an address that does not exist.
 * An unfilled field now stays empty and the UI leaves it out.
 */
const normalize = (raw: StorePage, lang: Lang, dayLabel: string): Store => {
  const attrs = raw.attributeValues ?? {};
  const v = (k: string): string => asString(attrs[k]?.value);
  const rawAddress = v('page_store_address');
  const { address, postcode } = splitAddressPostcode(rawAddress);
  const picture = getImage(attrs['page_store_picture']?.value);
  const image = picture.url;
  const label = extractLabel(attrs['page_store_lable']?.value);
  return {
    id: raw.pageUrl ?? `oe-${raw.id}`,
    oeId: raw.id,
    name: extractTitle(raw, lang),
    city: v('page_store_city'),
    address,
    postcode,
    phone: v('page_store_phone'),
    email: v('page_store_email'),
    instagram: v('page_store_instagram'),
    hours: formatHours(attrs['page_store_hours']?.value, dayLabel, lang),
    services: extractServices(attrs['page_store_services']?.value),
    image,
    ...(image && picture.blur ? { imageBlur: picture.blur } : {}),
    mapUrl: v('page_store_directions'),
    isflagship: label.value === 'flagship',
    tag: label.title || undefined,
  };
};

/** `lang` is an explicit argument so it lands in the `unstable_cache` key. */
const loadStoresCached = withTiming(
  'loadStores',
  cacheUnlessDegraded(
    async (lang: Lang, dayLabel: string): Promise<Store[]> => {
      // Mock fallback so all stores render even while a few OE store pages remain partially filled.
      const api = getApiSafe();
      if (!api) return MOCK_STORES;
      try {
        const result = await api.Pages.getChildPagesByParentUrl('stores', lang);
        // A failed read is served for this render only — cached, it showed the mock stores for the whole TTL.
        if (isError(result)) return fallbackFor(result, () => [...MOCK_STORES]);
        // Declared as a bare array; the endpoint answers with an `{ items }` container on some tenants.
        const items = (
          Array.isArray(result) ? result : ((result as { items?: IPagesEntity[] } | null)?.items ?? [])
        ) as StorePage[];
        const sorted = items.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
        if (sorted.length === 0) return MOCK_STORES;
        return sorted.map((raw) => normalize(raw, lang, dayLabel));
      } catch {
        return fallbackForThrown(() => [...MOCK_STORES]);
      }
    },
    ['oe-stores'],
    { revalidate: REVALIDATE_STORES, tags: ['oe-stores'] },
  ),
);

/** Store list for the current route's locale. */
export async function loadStores(langArg?: Lang): Promise<Store[]> {
  const lang = langArg ?? (await currentCmsLocale());
  // Read outside `unstable_cache` so the label isn't pinned for the whole stores TTL; `getSystemSet` has its own 5-minute cache.
  const dayLabel = await t('store_location', 'store_location_card_hours_day_default', 'Mon – Sun', lang);
  return loadStoresCached(lang, dayLabel);
}
