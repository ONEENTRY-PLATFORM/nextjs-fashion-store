/** Resolve a form's module-config id from the CMS instead of hardcoding it. */
import { cache } from 'react';

import { getApiSafe, isError, isTransientError } from '@/lib/oneentry/index';
import { logCaught } from '@/lib/oneentry/log';
import type { Lang } from '@/lib/oneentry/system-text';

const TTL_MS = 5 * 60 * 1000;
const idCache = new Map<string, { at: number; value: number | null }>();
const inflight = new Map<string, Promise<number | null | undefined>>();

/** The config id, `null` when the form has none, `undefined` when OneEntry did not answer (not cached). */
async function fetchModuleConfigId(
  marker: string,
  lang: Lang,
  moduleIdentifier?: string,
): Promise<number | null | undefined> {
  const api = getApiSafe();
  if (!api) return null;
  try {
    const raw = await api.Forms.getFormByMarker(marker, lang);
    if (isError(raw)) return isTransientError(raw) ? undefined : null;
    const configs = raw.moduleFormConfigs ?? [];
    // A form registered in more than one module has one config per module, and
    // the records of one module are invisible through another module's config.
    // Index 0 is whichever the CMS happens to list first, so the caller's module
    // decides; only a form with a single config can be taken positionally.
    const picked = moduleIdentifier
      ? (configs.find((cfg) => cfg.moduleIdentifier === moduleIdentifier) ?? configs[0])
      : configs[0];
    const id = picked?.id;
    return typeof id === 'number' ? id : null;
  } catch (err) {
    logCaught(`module-config.fetchModuleConfigId(${marker}, ${lang})`, err);
    return undefined;
  }
}

/**
 * Load a form's module-config id, falling back to a literal.
 *
 * Hardcoding this id is the failure the CMS makes silent: it changes whenever
 * the form is recreated in the admin panel, and the code keeps compiling — the
 * feature just stops working. Reads answer `400 Incorrect formIdentifier for
 * provided config` or return nothing at all, depending on the endpoint.
 *
 * The `fallback` keeps the feature alive while the CMS is unreachable; it is a
 * safety net, not the source of truth.
 *
 * `moduleIdentifier` names the module whose config is wanted — pass it whenever
 * the form is attached to more than one module (reviews live on `catalog`, and
 * the same form also carries a `forms`-module config that holds no records).
 */
export const loadFormModuleConfigId = cache(
  async (marker: string, lang: Lang, fallback: number, moduleIdentifier?: string): Promise<number> => {
    const key = `${marker}|${lang}|${moduleIdentifier ?? ''}`;
    const now = Date.now();
    const cached = idCache.get(key);
    if (cached && now - cached.at < TTL_MS) return cached.value ?? fallback;
    const pending = inflight.get(key);
    if (pending) return (await pending) ?? fallback;
    const p = fetchModuleConfigId(marker, lang, moduleIdentifier)
      .then((value) => {
        if (value !== undefined) idCache.set(key, { at: Date.now(), value });
        return value;
      })
      .finally(() => {
        inflight.delete(key);
      });
    inflight.set(key, p);
    return (await p) ?? fallback;
  },
);
