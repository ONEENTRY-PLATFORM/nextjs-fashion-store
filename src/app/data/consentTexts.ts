/** Copy of the visit-consent banner (`ConsentAnalytics`). */
export type ConsentTexts = {
  text: string;
  gpc: string;
  accept: string;
  reject: string;
  close: string;
  choices: string;
  policy: string;
};

/**
 * Shipped copy; the root layout overlays it from the CMS dictionary when the `visit_consent_*` markers exist.
 *
 * Lives outside `ConsentAnalytics.tsx` on purpose: that file is a client module, and a Server Component importing a
 * value from a client module gets a client reference, not the object — every field read on the server is `undefined`,
 * and the banner renders with no text at all.
 */
export const CONSENT_TEXTS: ConsentTexts = {
  text: 'With your consent, OneEntry counts visits to this page with its own analytics. Rejecting keeps it disabled.',
  gpc: 'Your browser sends the Global Privacy Control signal, so optional analytics stays off on this page.',
  accept: 'Accept',
  reject: 'Reject',
  close: 'Close',
  choices: 'Your Privacy Choices',
  policy: 'Privacy Policy',
};
