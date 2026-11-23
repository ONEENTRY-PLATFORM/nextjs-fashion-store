import type { IBlockSlideItem, IBlockSlidesResponse } from 'oneentry/types';

import { REVALIDATE_BLOCK } from '@/lib/isr';
import { fallbackFor, fallbackForThrown } from '@/lib/oneentry/degraded';
import { cacheUnlessDegraded } from '@/lib/oneentry/degraded-cache';
import { getApiForLang, getImage, isError } from '@/lib/oneentry/index';
import { DEFAULT_LOCALE } from '@/lib/oneentry/locale';
import { logCaught } from '@/lib/oneentry/log';
import { withTiming } from '@/lib/oneentry/profiling';
import type { Lang } from '@/lib/oneentry/system-text';

export interface CategoryItemFromCms {
  id: string;
  label: string;
  chip: string;
  image: string;
  /** Blur data URI for `next/image`'s `blurDataURL`. Only files uploaded through an OE preview template have one. */
  imageBlur?: string;
  href: string;
}

export interface CategorySectionFromCms {
  chips: string[];
  categories: CategoryItemFromCms[];
}

// `IBlockSlideItem.attributeValues` is flat (already normalized for the requested lang), not nested under a language key like Pages/Products do.
// `getSlides` is declared as `{ items }`; some tenants answer with the bare array.
type RawSlides = IBlockSlidesResponse | IBlockSlideItem[] | null | undefined;

const asString = (v: unknown): string => (typeof v === 'string' ? v : '');

const slugify = (s: string): string =>
  s
    .toLowerCase()
    .trim()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export const loadCategorySection = withTiming(
  'loadCategorySection',
  cacheUnlessDegraded(
    async (lang: Lang = DEFAULT_LOCALE): Promise<CategorySectionFromCms> => {
      // `getSlides` takes no locale argument — see `hero-slides.ts`.
      const api = getApiForLang(lang);
      if (!api) return { chips: [], categories: [] };
      try {
        const raw = await api.Blocks.getSlides('category_section');
        if (isError(raw)) return fallbackFor(raw, (): CategorySectionFromCms => ({ chips: [], categories: [] }));
        const result = raw as RawSlides;
        const items = Array.isArray(result) ? result : (result?.items ?? []);
        const parents = items.filter((it) => it.parentId === null);
        const chipById = new Map<number, string>();
        const chips: string[] = [];
        for (const p of parents) {
          const v = p.attributeValues ?? {};
          const label = asString(v['string_id1']);
          if (!label) continue;
          chipById.set(p.id, label);
          chips.push(label);
        }
        const categories: CategoryItemFromCms[] = [];
        for (const it of items) {
          // `== null` rather than `=== null`: the SDK declares `parentId` optional, and a missing one is no more a child than an explicit `null`.
          if (it.parentId == null) continue;
          const chip = chipById.get(it.parentId);
          if (!chip) continue;
          const v = it.attributeValues ?? {};
          const label = asString(v['string_id1']);
          const picture = getImage(v?.['image_id4']);
          const image = picture.url;
          if (!label || !image) continue;
          const explicitHref = asString(v['string_id3']) || asString(v['string_id7']);
          const href = explicitHref || `/women/clothing?clothingType=${encodeURIComponent(label)}`;
          categories.push({
            id: `${slugify(chip)}-${slugify(label)}`,
            label,
            chip,
            image,
            imageBlur: picture.blur,
            href,
          });
        }
        return { chips, categories };
      } catch (err) {
        logCaught('category-section.loadCategorySection', err);
        return fallbackForThrown((): CategorySectionFromCms => ({ chips: [], categories: [] }));
      }
    },
    ['oe-category-section'],
    { revalidate: REVALIDATE_BLOCK, tags: ['oe-block'] },
  ),
);
