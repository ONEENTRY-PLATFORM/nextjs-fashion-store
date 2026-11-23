import type { IPagesEntity } from 'oneentry/types';
import { cache } from 'react';

import { REVALIDATE_STRUCTURE } from '@/lib/isr';
import { currentCmsLocale } from '@/lib/oneentry/current-locale';
import { fallbackFor, fallbackForThrown } from '@/lib/oneentry/degraded';
import { cacheUnlessDegraded } from '@/lib/oneentry/degraded-cache';
import { getApiSafe, isError } from '@/lib/oneentry/index';
import type { Lang } from '@/lib/oneentry/system-text';

import { loadPageByUrl } from './pages';

/** Normalise a catch-all route path to an info-page slug candidate. */
export function infoSlugCandidate(path: string): string | null {
  const trimmed = (path ?? '').replace(/^\/+|\/+$/g, '');
  if (!trimmed) return null;
  // `info` (and `info/`) is the hub landing, already in the static registry — never treat it as a slug to resolve against the CMS.
  if (trimmed === 'info') return null;
  const slug = trimmed.startsWith('info/') ? trimmed.slice('info/'.length) : trimmed;
  if (!slug || slug.includes('/')) return null;
  return slug;
}

/** Resolve a path that is absent from `PAGE_REGISTRY` against OneEntry. */
export const resolveInfoPageSlug = cache(async (path: string, langArg?: Lang): Promise<string | null> => {
  const lang = langArg ?? (await currentCmsLocale());
  const slug = infoSlugCandidate(path);
  if (!slug) return null;
  const page = await loadPageByUrl(slug, lang);
  return page ? slug : null;
});

/** Slugs of every info page OE holds under the `info` parent, for the sitemap. `lang` is an explicit argument so it forms part of the `unstable_cache` key. */
const loadInfoPageSlugsCached = cacheUnlessDegraded(
  async (lang: Lang): Promise<string[]> => {
    const api = getApiSafe();
    if (!api) return [];
    try {
      const result = await api.Pages.getChildPagesByParentUrl('info', lang);
      if (isError(result)) return fallbackFor(result, (): string[] => []);
      // Declared as a bare array; the endpoint answers with an `{ items }` container on some tenants.
      const items = (
        Array.isArray(result) ? result : ((result as { items?: IPagesEntity[] } | null)?.items ?? [])
      ) as IPagesEntity[];
      return items
        .slice()
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
        .map((p) => (typeof p.pageUrl === 'string' ? p.pageUrl.trim() : ''))
        .filter((s) => s.length > 0);
    } catch {
      return fallbackForThrown((): string[] => []);
    }
  },
  ['oe-info-page-slugs'],
  { revalidate: REVALIDATE_STRUCTURE, tags: ['oe-pages'] },
);

/** Info-page slugs published under the `info` parent, for the route's locale. */
export async function loadInfoPageSlugs(langArg?: Lang): Promise<string[]> {
  return loadInfoPageSlugsCached(langArg ?? (await currentCmsLocale()));
}
