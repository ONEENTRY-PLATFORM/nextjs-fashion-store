'use client';

import { usePathname } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useState } from 'react';

import { CONSENT_TEXTS, type ConsentTexts } from '@/app/data/consentTexts';

/**
 * Visit-consent banner and visit counter of the public OneEntry demo.
 *
 * The visit counter (OneEntry's own Plausible server) is loaded only after the
 * visitor selects "Accept". With no choice, with "Reject" and with the Global
 * Privacy Control browser signal nothing is loaded, stored or sent.
 *
 * After "Accept" the page also keeps the campaign tags (utm_*) and a random
 * visit identifier in localStorage, sends the identifier to the counter as the
 * `visitor_id` property and adds both to links to other OneEntry sites, so the
 * visitor's path across those sites can be followed. The key names and the
 * format are shared with oneentry.cloud and the Account Portal: do not rename.
 *
 * Nothing from the shopper session goes to the counter — no e-mail, phone or
 * account identifier. This is unrelated to the personal-data consent of the
 * account area (`user_consent_for_personal_data_processing`), which is a
 * OneEntry form field and lives in the CMS.
 */

// The variant of the script that sends the event-* attributes with every page view
const SCRIPT_SRC = 'https://visits.oneentry.cloud/js/script.pageview-props.js';
const SCRIPT_ID = 'oneentry-visits';
const ROLLUP_SITE = 'all.oneentry.cloud';

const CHOICE_KEY = 'cookies';
const VISITOR_KEY = 'visitor_id';
const SAVED_AT_KEY = 'metrics_saved_at';
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_creative', 'utm_country'];
const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_LENGTH = 200;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// OneEntry's own sites: links to them carry the campaign tags and the visit identifier
const OWN_HOSTS = /(^|\.)(oneentry\.cloud|1entry\.cloud|1entry\.app)$/;

const isGpc = () => (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;

const read = (key: string) => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

// Tags and identifier from the address the visitor arrived with. Kept in memory only until the visitor selects "Accept".
let arrived: Record<string, string> | null = null;

const rememberArrival = () => {
  if (arrived) return;
  const params = new URLSearchParams(window.location.search);
  const found: Record<string, string> = {};

  [...UTM_KEYS, VISITOR_KEY].forEach((key) => {
    const value = (params.get(key) || '').slice(0, MAX_LENGTH);

    if (value) found[key] = value;
  });
  arrived = found;

  // the identifier must not stay in the page address
  if (params.has(VISITOR_KEY)) {
    const url = new URL(window.location.href);

    url.searchParams.delete(VISITOR_KEY);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }
};

const clearMetrics = () => {
  try {
    [...UTM_KEYS, VISITOR_KEY, SAVED_AT_KEY].forEach((key) => window.localStorage.removeItem(key));
  } catch {
    // storage is unavailable: nothing to clear
  }
};

// `crypto.randomUUID` exists only in secure contexts and from Safari 15.4; without it the same v4 shape is built
// from `getRandomValues`, so the identifier is not silently missing on an older browser or a plain-http preview.
const newVisitorId = (): string => {
  if (typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();

  const bytes = window.crypto.getRandomValues(new Uint8Array(16));

  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
};

// Stores the tags and the identifier. Called only with consent.
const saveMetrics = (): string | null => {
  try {
    const storage = window.localStorage;
    const savedAt = Number(storage.getItem(SAVED_AT_KEY));

    if (savedAt && Date.now() - savedAt > MAX_AGE_MS) clearMetrics();

    // first tags win: two campaigns are never mixed
    if (!UTM_KEYS.some((key) => storage.getItem(key))) {
      UTM_KEYS.forEach((key) => {
        const value = arrived?.[key];

        if (value) storage.setItem(key, value);
      });
    }

    if (!UUID_RE.test(storage.getItem(VISITOR_KEY) || '')) {
      const fromUrl = arrived?.[VISITOR_KEY] || '';

      storage.setItem(VISITOR_KEY, UUID_RE.test(fromUrl) ? fromUrl : newVisitorId());
    }

    if (!Number(storage.getItem(SAVED_AT_KEY))) storage.setItem(SAVED_AT_KEY, String(Date.now()));

    return storage.getItem(VISITOR_KEY);
  } catch {
    return null;
  }
};

const withMetrics = (href: string) => {
  try {
    const url = new URL(href, window.location.href);

    if (!OWN_HOSTS.test(url.hostname) || url.hostname === window.location.hostname) return href;

    UTM_KEYS.forEach((key) => {
      const value = (read(key) || '').slice(0, MAX_LENGTH);

      if (value) url.searchParams.set(key, value);
    });

    const visitorId = read(VISITOR_KEY) || '';

    if (UUID_RE.test(visitorId)) url.searchParams.set(VISITOR_KEY, visitorId);

    return url.toString();
  } catch {
    return href;
  }
};

/** Mounted once in the root layout, after the page chrome: the "Your Privacy Choices" strip and, while a choice is pending, the banner. */
export function ConsentAnalytics({
  site,
  // the policy in effect; /legal/privacy on oneentry.cloud replaces it once published
  policyUrl = 'https://oneentry.cloud/assets/docs/CONFIDENTIALITY_POLICY_en.pdf',
  texts = CONSENT_TEXTS,
  onlyOnHost,
  excludePaths,
  children,
}: {
  /** The site name on the counter server; events with an unknown name are dropped there. */
  site: string;
  /** When set, the banner and the counter work on this host name only, so copies of the project on other addresses neither ask for consent nor count visits. */
  onlyOnHost?: string;
  /** Path fragments whose pages are never counted: the counter receives the full page address, so an address that carries a credential must not load it. */
  excludePaths?: string[];
  policyUrl?: string;
  texts?: ConsentTexts;
  /** Optional: the strip and the banner are rendered after it. */
  children?: ReactNode;
}) {
  const pathname = usePathname();
  const [ready, setReady] = useState(false);
  const [gpc, setGpc] = useState(false);
  const [allowed, setAllowed] = useState(false);
  const [visitorId, setVisitorId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const excluded = (excludePaths ?? []).some((fragment) => (pathname ?? '').includes(fragment));

  // The choice lives in the browser, so it is read right after the first render
  useEffect(() => {
    const init = () => {
      if (onlyOnHost && window.location.hostname !== onlyOnHost) return;

      rememberArrival();

      const signal = isGpc();
      const choice = read(CHOICE_KEY);
      const consent = choice === 'true' && !signal;

      if (consent) setVisitorId(saveMetrics());
      else clearMetrics();

      setGpc(signal);
      setAllowed(consent);
      setOpen(choice === null && !signal);
      setReady(true);
    };
    const timer = window.setTimeout(init, 0);

    return () => window.clearTimeout(timer);
  }, [onlyOnHost]);

  // The counter script is added to the page only with consent
  useEffect(() => {
    if (!allowed || excluded || document.getElementById(SCRIPT_ID)) return;

    const script = document.createElement('script');

    script.id = SCRIPT_ID;
    script.defer = true;
    script.src = SCRIPT_SRC;
    script.setAttribute('data-domain', site + ',' + ROLLUP_SITE);
    if (visitorId) script.setAttribute('event-visitor_id', visitorId);
    document.head.appendChild(script);
  }, [allowed, excluded, visitorId, site]);

  // Links to OneEntry's other sites get the tags and the identifier at the moment of the click
  useEffect(() => {
    if (!allowed) return;

    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;

      if (!link) return;

      const next = withMetrics(link.href);

      // same-host and foreign links are left exactly as written
      if (next !== link.href) link.href = next;
    };

    document.addEventListener('click', onClick, true);
    document.addEventListener('auxclick', onClick, true);

    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('auxclick', onClick, true);
    };
  }, [allowed]);

  const choose = useCallback(
    (accept: boolean) => {
      try {
        window.localStorage.setItem(CHOICE_KEY, String(accept));
      } catch {
        // storage is unavailable: the choice lasts for this page only
      }
      setOpen(false);

      if (accept) {
        setVisitorId(saveMetrics());
        setAllowed(true);

        return;
      }

      clearMetrics();
      // a script that is already running cannot be unloaded: reload without it
      if (allowed) window.location.reload();
    },
    [allowed],
  );

  return (
    <>
      {children}

      {ready && (
        // Continues the footer's legal row: same black, same hairline, same muted link.
        <div className="border-t border-white/10 bg-black p-4 text-center font-sans">
          <button
            type="button"
            className="text-xs text-white/40 underline underline-offset-4 transition-colors hover:text-white/70"
            data-consent="choices"
            onClick={() => setOpen(true)}
          >
            {texts.choices}
          </button>
        </div>
      )}

      {ready && open && (
        // Above every modal and drawer of the storefront (they top out at `z-500`), so the choice is never trapped
        // under a backdrop; below the full-screen photo viewer and the card tooltips (`z-99999`).
        <aside
          role="dialog"
          aria-label={texts.choices}
          data-consent="banner"
          className="fixed inset-x-0 bottom-0 z-1000 flex flex-col items-center gap-3 border-t border-white/10 bg-black/95 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-center font-sans text-sm text-white md:flex-row md:justify-center md:gap-6 md:text-left"
        >
          <p className="m-0 max-w-3xl">
            {gpc ? texts.gpc : texts.text}{' '}
            <a className="underline underline-offset-4" href={policyUrl} target="_blank" rel="noopener">
              {texts.policy}
            </a>
          </p>
          <div className="flex shrink-0 gap-2">
            {gpc ? (
              <button
                type="button"
                className="bg-white px-5 py-2 text-xs font-bold tracking-widest text-black uppercase"
                data-consent="close"
                onClick={() => setOpen(false)}
              >
                {texts.close}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="bg-white px-5 py-2 text-xs font-bold tracking-widest text-black uppercase"
                  data-consent="accept"
                  onClick={() => choose(true)}
                >
                  {texts.accept}
                </button>
                <button
                  type="button"
                  className="border border-white px-5 py-2 text-xs font-bold tracking-widest text-white uppercase"
                  data-consent="reject"
                  onClick={() => choose(false)}
                >
                  {texts.reject}
                </button>
              </>
            )}
          </div>
        </aside>
      )}
    </>
  );
}
