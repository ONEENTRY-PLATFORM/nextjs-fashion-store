import { expect, type Page } from '@playwright/test';

/**
 * Credentials of the permanent E2E user. Overridable from `.env.local` so a
 * real tenant can point the suite at its own long-lived test account — the
 * MCP `playwright-e2e` rule is explicit that tests must reuse an existing
 * active user rather than creating (and stranding) new ones.
 */
export const VALID_CREDS = {
  email: process.env.E2E_TEST_EMAIL || 'test@test.com',
  password: process.env.E2E_TEST_PASSWORD || '111',
};

/** Escape a literal for use inside a `RegExp`. */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * What the permanent E2E user already has on the tenant, as text patterns.
 *
 * The specs used to hardcode another tenant's seed ("jane", "Baker Street /
 * Oxford Street"), so they failed against any other project. Each pattern is
 * overridable from `.env.local`; the defaults match the QA account of the
 * `e-commerce.oneentry.cloud` tenant.
 */
export const E2E_USER_DATA = {
  /** Something the My Data tab shows for this user: the login itself always qualifies. */
  profile: new RegExp(process.env.E2E_TEST_PROFILE_PATTERN || escapeRegExp(VALID_CREDS.email), 'i'),
  /** One of the user's saved delivery addresses. */
  savedAddress: new RegExp(process.env.E2E_TEST_ADDRESS_PATTERN || 'test street|probe road', 'i'),
};

/**
 * Browser-storage keys that make up a shopper session.
 *
 * The session moved from httpOnly cookies into the browser (MCP `tokens`):
 * the SDK's `saveFunction` writes `refresh-token`, and the app records which
 * provider minted it plus the OE user identifier it needs for form-data
 * writes. Tests assert on these directly.
 */
export const SESSION_KEYS = {
  refreshToken: 'refresh-token',
  providerMarker: 'authProviderMarker',
  userIdentifier: 'oe_user_identifier',
} as const;

/** Read the persisted session as the browser sees it. */
export async function readSession(page: Page) {
  return page.evaluate(
    (keys) => ({
      refreshToken: localStorage.getItem(keys.refreshToken),
      providerMarker: localStorage.getItem(keys.providerMarker),
      userIdentifier: localStorage.getItem(keys.userIdentifier),
    }),
    SESSION_KEYS,
  );
}

/**
 * Click the account/user icon in the Header to open login modal.
 *
 * The wait is generous on purpose. The header only becomes clickable once the
 * client bundle has hydrated, and on a route the dev server is compiling for
 * the first time that lands well past ten seconds — which showed up as
 * `locator.waitFor: Timeout 10000ms exceeded` in specs whose actual subject
 * was something else entirely. `global-setup.ts` pre-compiles the common
 * routes; this covers the ones it cannot know about.
 */
export async function clickAccountIcon(page: Page) {
  // By testid, not by `aria-label="My account"`. That label is CMS copy
  // (`useT('header_aria_account', …)`), so it is German on `/de` — the locator
  // matched nothing there and no auth spec could ever have run outside the
  // default locale. It was also one panel edit away from breaking every
  // logged-in spec at once.
  //
  // `.first()` because the header is briefly present twice in the DOM during
  // hydration, which trips Playwright's strict mode ("resolved to 2
  // elements"). Both copies are the same button; the transient resolves.
  const btn = page.getByTestId('header-account').first();
  // Below `md` the header has no account icon at all (the drawer only links to
  // `/account`), so a phone-width spec opens the same login modal from the
  // signed-out account page instead.
  const viewport = page.viewportSize();
  if (viewport && viewport.width < 768) {
    await page.goto('/account');
    const signIn = page.getByRole('button', { name: /sign in|log in/i }).first();
    await signIn.waitFor({ state: 'visible', timeout: 30_000 });
    await signIn.click();
    return;
  }
  await btn.waitFor({ state: 'visible', timeout: 30_000 });
  await btn.click();
}

/** Log in via the login modal */
export async function login(page: Page) {
  const startUrl = page.url();
  await clickAccountIcon(page);
  const dialog = page.locator('[role="dialog"]');
  // A click that lands before hydration is swallowed: the button is painted by
  // the server render, but its handler is not attached yet, so no amount of
  // waiting afterwards produces a modal. Retry the click once instead.
  try {
    await dialog.waitFor({ state: 'visible', timeout: 10_000 });
  } catch {
    await clickAccountIcon(page);
  }
  // Same budget as the header button above, for the same reason: the modal is
  // a lazily-loaded chunk, so its first open on a route the dev server has not
  // built yet includes a compile. Observed overrunning 15 s on a cold `/de`.
  // This is a dev-server cost — a CI run against a production build never
  // pays it — so the ceiling is sized for the worst local case rather than
  // tuned down until it flakes again.
  await dialog.waitFor({ state: 'visible', timeout: 30_000 });
  // Testids throughout, for the same reason as the header button: the
  // placeholders come from the OE sign-in form schema and the CTA caption from
  // the dictionary, so every one of these locators was English-only — the
  // helper could not log in on `/de` at all, and a copy edit in the panel
  // would have broken every authenticated spec at once.
  await page.getByTestId('login-email').fill(VALID_CREDS.email);
  await page.getByTestId('login-password').fill(VALID_CREDS.password);
  await page.getByTestId('login-submit').click();
  // Wait for modal to close (login takes ~500ms server action)
  await expect(dialog).toBeHidden({ timeout: 8000 });
  // Wait for post-login state to settle
  await page.waitForTimeout(500);
  // The phone-width path signs in from `/account`; put the spec back where it called from.
  const viewport = page.viewportSize();
  if (viewport && viewport.width < 768 && page.url() !== startUrl) await page.goto(startUrl);
}

/**
 * Reset every scrap of client state between tests.
 *
 * Both stores matter now: the shopper session lives in `localStorage`
 * (refresh token + provider marker) and the checkout hand-off flags live in
 * `sessionStorage`. Clearing only the former used to leave a half-finished
 * checkout leaking into the next test.
 */
export async function clearState(page: Page) {
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
}

/**
 * Assert a nullable value is present, and narrow it for TypeScript.
 *
 * Needed because Playwright's matchers are not TS assertion functions:
 * `expect(href).not.toBeNull()` fails the test at runtime but leaves the
 * static type `string | null`, so every call site had to follow up with a
 * non-null `!`. That silently turns a missing attribute into a confusing
 * `Cannot read properties of null` deep inside a regex build; this reports
 * *which* value was missing instead.
 */
export function assertPresent<T>(value: T | null | undefined, what: string): asserts value is T {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${what} to be present, got ${String(value)}`);
  }
}

/**
 * Path of a real product, resolved from the catalogue rather than hardcoded.
 *
 * The suite used to point at `/product/wc-1`, a playground SKU. But the route
 * parses its segment as a number (`app/product/[id]/page.tsx` — `/^\d+$/`), so
 * `wc-1` resolved to `null`, and every one of those pages rendered "Page Not
 * Found". Combined with the `if (await x.isVisible())` guards these specs are
 * built on, that turned an entire dead fixture into a green run: the bodies
 * simply never executed.
 *
 * Resolving from the first catalogue card keeps the suite working when the
 * tenant's catalogue changes, which a hardcoded numeric id would not.
 */
const cachedProductPaths = new Map<number, string>();

export async function productPath(page: Page, index = 0): Promise<string> {
  const cached = cachedProductPaths.get(index);
  if (cached) return cached;
  await page.goto('/women/clothing');
  await page.waitForLoadState('networkidle');
  const href = await page.locator('a[href*="/product/"]').nth(index).getAttribute('href');
  assertPresent(href, `href of catalogue product card #${index}`);
  const path = href.split('?')[0];
  cachedProductPaths.set(index, path);
  return path;
}

/**
 * Navigate to a real PDP and return its path.
 *
 * @param query Optional query string, e.g. `'?size=M'`.
 * @param index Which catalogue card to resolve — pass `1` when a test needs a
 *              *second*, distinct product (recently-viewed, comparisons).
 */
export async function gotoProduct(page: Page, query = '', index = 0): Promise<string> {
  const path = await productPath(page, index);
  await page.goto(`${path}${query}`);
  await page.waitForLoadState('networkidle');
  return path;
}

/**
 * Pick the first in-stock size on a PDP. Returns false when the product
 * exposes no selectable size.
 *
 * Replaces `page.locator('button:has-text("M")').first()`, which was in every
 * spec that added to cart. Playwright's `has-text` is a case-insensitive
 * *substring* match, so on a real page it matched 27 buttons — "Store
 * Locations" in the header first of all. Those tests were clicking the header
 * link and navigating away from the product.
 */
export async function selectFirstAvailableSize(page: Page): Promise<boolean> {
  const chips = page.locator('[data-testid="pdp-size-chip"]:not([disabled])');
  if ((await chips.count()) === 0) return false;
  await chips.first().click();
  return true;
}

/** Reliably add a product to cart via catalog card hover */
export async function addToCartFromCatalog(page: Page) {
  await page.goto('/women/clothing');
  await page.waitForLoadState('networkidle');
  const card = page.locator('a[href*="/product/"]').first();
  await card.hover();
  await page.waitForTimeout(400);
  const addBtn = card.locator('button:has-text("Add to Cart")');
  await addBtn.waitFor({ state: 'visible', timeout: 5000 });
  await addBtn.click();
  // Wait for mini cart confirmation
  await page.locator('text=/Your Bag/i').waitFor({ state: 'visible', timeout: 5000 });
}

/** Seed cart via addInitScript (runs before page JS — no hydration conflict) */
export async function seedCart(page: Page) {
  await page.addInitScript(() => {
    const store = JSON.parse(localStorage.getItem('oe_store') || '{}');
    store.cart = {
      items: [
        {
          id: 'wc-3-seed',
          name: 'Seed Dress',
          brand: 'OE',
          sku: 'wc-3',
          color: '#000',
          size: 'M',
          quantity: 1,
          price: 49.99,
          image: '/icons/icon-192.png',
        },
      ],
      miniCartOpen: false,
    };
    store.__version = 3;
    localStorage.setItem('oe_store', JSON.stringify(store));
  });
}

/**
 * Wait until the header has hydrated.
 *
 * Every header control is painted by the server render, so a click that lands
 * before React attaches its handler is silently dropped — the dropdown never
 * opens and the assertion times out looking healthy. `data-hydrated` is set by
 * the header's own `useMounted`.
 */
export async function waitForHeaderHydration(page: Page) {
  await page.locator('[data-testid="site-header"][data-hydrated="true"]').waitFor({ state: 'attached', timeout: 60_000 });
}

/**
 * Name of the product on the current PDP, read from its `<h1>`.
 *
 * Lets a spec assert on whatever it actually added instead of a product name
 * that only exists in one tenant's catalogue.
 */
export async function productTitle(page: Page): Promise<string> {
  const title = (await page.locator('h1').first().innerText()).trim();
  if (!title) throw new Error('Expected the product page to have a non-empty <h1>');
  return title;
}
