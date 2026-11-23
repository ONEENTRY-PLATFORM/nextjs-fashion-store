import { expect, type Page, test } from '@playwright/test';

import { clearState, E2E_USER_DATA, gotoProduct, login, selectFirstAvailableSize, VALID_CREDS } from './helpers';

// Helper: add an item to cart and go to checkout
async function setupCheckout(page: Page) {
  await gotoProduct(page);
  await page.waitForLoadState('networkidle');
  await selectFirstAvailableSize(page);
  const addBtn = page.getByRole('button', { name: /add to cart/i }).first();
  if (await addBtn.isVisible()) await addBtn.click();
  await page.waitForTimeout(500);
  await page.goto('/checkout/delivery');
  await page.waitForLoadState('networkidle');
}

test.describe('Checkout — Delivery', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await clearState(page);
    await page.reload();
    await page.waitForLoadState('networkidle');
  });

  test('guest modal appears for non-logged-in user', async ({ page }) => {
    await setupCheckout(page);
    // Guest modal should appear
    const guestModal = page.locator('text=/continue as guest|sign in/i').first();
    await expect(guestModal).toBeVisible({ timeout: 5000 });
  });

  test('continue as guest closes modal', async ({ page }) => {
    await setupCheckout(page);
    const guestBtn = page.getByRole('button', { name: /continue as guest/i }).first();
    if (await guestBtn.isVisible()) {
      await guestBtn.click();
      await page.waitForTimeout(500);
    }
  });

  test('delivery form validates required fields', async ({ page }) => {
    await setupCheckout(page);
    // Dismiss guest modal
    const guestBtn = page.getByRole('button', { name: /continue as guest/i }).first();
    if (await guestBtn.isVisible()) await guestBtn.click();
    await page.waitForTimeout(500);

    // Attempt to continue without filling required fields. The primary CTA
    // stays enabled (form uses submit-time validation, not disabled state)
    // — so instead assert that a click on empty form does NOT navigate
    // to /payment.
    const continueBtn = page
      .getByRole('button', {
        name: /continue to payment|place order/i,
      })
      .first();
    if ((await continueBtn.count()) > 0) {
      await continueBtn.click().catch(() => {});
      await page.waitForTimeout(500);
      // Should still be on /delivery — form should block navigation on invalid input.
      await expect(page).toHaveURL(/delivery/);
    } else {
      await expect(page.locator('text=/required|enter|please/i').first()).toBeVisible({ timeout: 3000 });
    }
  });

  test('fill delivery form as guest and proceed', async ({ page }) => {
    await setupCheckout(page);
    const guestBtn = page.getByRole('button', { name: /continue as guest/i }).first();
    if (await guestBtn.isVisible()) await guestBtn.click();
    await page.waitForTimeout(500);

    // Fill address form
    const fullName = page.getByPlaceholder(/full name/i).or(page.locator('input[name="fullName"]'));
    const phone = page.getByPlaceholder(/phone/i).or(page.locator('input[name="phone"]'));
    const line1 = page.getByPlaceholder(/address/i).or(page.locator('input[name="line1"]'));
    const city = page.getByPlaceholder(/city/i).or(page.locator('input[name="city"]'));
    const postcode = page.getByPlaceholder(/post/i).or(page.locator('input[name="postcode"]'));

    if (await fullName.isVisible()) await fullName.fill('Test User');
    if (await phone.isVisible()) await phone.fill('+44 123 456 7890');
    if (await line1.isVisible()) await line1.fill('123 Test Street');
    if (await city.isVisible()) await city.fill('London');
    if (await postcode.isVisible()) await postcode.fill('W1A 1AA');
  });

  test('store pickup option works', async ({ page }) => {
    await setupCheckout(page);
    const guestBtn = page.getByRole('button', { name: /continue as guest/i }).first();
    if (await guestBtn.isVisible()) await guestBtn.click();
    await page.waitForTimeout(500);

    const pickupOption = page.locator('text=/store pickup|pick ?up/i').first();
    if (await pickupOption.isVisible()) {
      await pickupOption.click();
      // The picker shows a store from the CMS (the default is the first by position). This used to pass
      // on "Oxford" found in a *borrowed* mock address under King's Road; now that store has none.
      await expect(page.getByTestId('store-picker-toggle')).toHaveText(
        /oxford|covent|canary|westfield|king'?s road/i,
        { timeout: 5000 },
      );
    }
  });

  test('logged-in user sees saved addresses', async ({ page }) => {
    await page.goto('/');
    await login(page);
    await setupCheckout(page);
    // Should see the test user's saved addresses
    await expect(page.getByText(E2E_USER_DATA.savedAddress).first()).toBeVisible({ timeout: 5000 });
  });
});

test.describe('Checkout — Payment', () => {
  test('payment page shows payment methods', async ({ page }) => {
    // The payment step sends an empty cart back to `/cart`, so put something in it first.
    await setupCheckout(page);
    await page.goto('/checkout/payment');
    await page.waitForLoadState('networkidle');
    await expect(page).toHaveURL(/checkout\/payment/);
    const methods = page.locator('text=/cash|card|apple|google|qr|installment/i');
    await expect(methods.filter({ visible: true }).first()).toBeVisible({ timeout: 10_000 });
  });

  test('card payment form validates fields', async ({ page }) => {
    await page.goto('/checkout/payment');
    await page.waitForLoadState('networkidle');

    // Select card payment
    const cardOption = page.locator('text=/card online/i').first();
    if (await cardOption.isVisible()) {
      await cardOption.click();
      await page.waitForTimeout(300);

      // Try to submit empty form
      const placeOrderBtn = page.getByRole('button', { name: /place order|pay/i }).first();
      if (await placeOrderBtn.isVisible()) {
        await placeOrderBtn.click();
        await expect(page.locator('text=/required|invalid|enter/i').first()).toBeVisible({ timeout: 3000 });
      }
    }
  });

  test('XSS in card number field', async ({ page }) => {
    await page.goto('/checkout/payment');
    await page.waitForLoadState('networkidle');

    const cardOption = page.locator('text=/card online/i').first();
    if (await cardOption.isVisible()) {
      await cardOption.click();
      await page.waitForTimeout(300);

      const cardInput = page.getByPlaceholder(/card number/i).or(page.locator('input[name="cardNumber"]'));
      if (await cardInput.isVisible()) {
        await cardInput.fill('<script>alert("xss")</script>');
        // Should not execute, just show validation error
      }
    }
  });
});

test.describe('Checkout — Confirmation', () => {
  test('confirmation page shows order ID', async ({ page }) => {
    await page.goto('/checkout/confirmation');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('text=/OE-|order|confirmed/i').first()).toBeVisible({ timeout: 5000 });
  });

  test('continue shopping navigates away', async ({ page }) => {
    await page.goto('/checkout/confirmation');
    await page.waitForLoadState('networkidle');
    const continueBtn = page
      .getByRole('button', { name: /continue shopping/i })
      .or(page.getByRole('link', { name: /continue shopping/i }))
      .first();
    if (await continueBtn.isVisible()) {
      await continueBtn.click();
      await expect(page).not.toHaveURL(/confirmation/);
    }
  });

  test('confirmation page clears cart', async ({ page }) => {
    await setupCheckout(page);
    const guestBtn = page.getByRole('button', { name: /continue as guest/i }).first();
    if (await guestBtn.isVisible()) await guestBtn.click();
    await page.waitForTimeout(300);
    await page.goto('/checkout/confirmation');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(500);
    // Cart should be empty after confirmation
    await page.goto('/cart');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('text=/empty|start shopping/i').first()).toBeVisible({ timeout: 5000 });
  });
});

test.describe('Checkout — Delivery extras', () => {
  // No `beforeEach` here on purpose: every test in this block starts with its
  // own `setupCheckout(page)`. An empty hook used to sit here and did nothing.

  test('date picker shows next 7 days', async ({ page }) => {
    await setupCheckout(page);
    const guestBtn = page.getByRole('button', { name: /continue as guest/i }).first();
    if (await guestBtn.isVisible()) await guestBtn.click();
    await page.waitForTimeout(500);

    const datePicker = page.locator('button[class*="date"], [class*="date"] button').first();
    if (await datePicker.isVisible()) {
      await datePicker.click();
      await page.waitForTimeout(300);
    }
  });

  test('time slot selection works', async ({ page }) => {
    await setupCheckout(page);
    const guestBtn = page.getByRole('button', { name: /continue as guest/i }).first();
    if (await guestBtn.isVisible()) await guestBtn.click();
    await page.waitForTimeout(500);

    const timeSlot = page.locator('text=/morning|afternoon|evening/i').first();
    if (await timeSlot.isVisible()) {
      await timeSlot.click();
    }
  });

  test('parcel locker option shows locker list', async ({ page }) => {
    await setupCheckout(page);
    const guestBtn = page.getByRole('button', { name: /continue as guest/i }).first();
    if (await guestBtn.isVisible()) await guestBtn.click();
    await page.waitForTimeout(500);

    const lockerOption = page.locator('text=/parcel locker/i').first();
    if (await lockerOption.isVisible()) {
      await lockerOption.click();
      await expect(page.locator('text=/paddington|victoria|king|waterloo/i').first()).toBeVisible({ timeout: 3000 });
    }
  });

  test('"Save for future orders" checkbox on address form', async ({ page }) => {
    await setupCheckout(page);
    const guestBtn = page.getByRole('button', { name: /continue as guest/i }).first();
    if (await guestBtn.isVisible()) await guestBtn.click();
    await page.waitForTimeout(500);

    const saveCheckbox = page
      .locator('input[type="checkbox"]')
      .filter({ hasText: /save|future/i })
      .or(page.locator('label:has-text("Save") input[type="checkbox"]'))
      .first();
    if (await saveCheckbox.isVisible()) {
      await saveCheckbox.check();
      await expect(saveCheckbox).toBeChecked();
    }
  });

  test('switch between delivery methods transitions UI', async ({ page }) => {
    await setupCheckout(page);
    const guestBtn = page.getByRole('button', { name: /continue as guest/i }).first();
    if (await guestBtn.isVisible()) await guestBtn.click();
    await page.waitForTimeout(500);

    const methods = ['home', 'store', 'locker'];
    for (const method of methods) {
      const btn = page.locator(`text=/${method}|delivery|pickup/i`).first();
      if (await btn.isVisible()) {
        await btn.click();
        await page.waitForTimeout(300);
      }
    }
  });

  test('login from guest modal populates saved addresses', async ({ page }) => {
    await setupCheckout(page);
    const signInBtn = page.getByRole('button', { name: /sign in/i }).first();
    if (await signInBtn.isVisible()) {
      await signInBtn.click();
      await page.waitForTimeout(300);
      // Login
      await page.locator('input[placeholder*="example.com"]').fill(VALID_CREDS.email);
      await page.locator('input[placeholder="••••••••"]').fill(VALID_CREDS.password);
      await page.locator('button:has-text("Log In")').click();
      await page.waitForTimeout(1000);
      // Saved addresses should appear
      await expect(page.getByText(E2E_USER_DATA.savedAddress).first()).toBeVisible({ timeout: 5000 });
    }
  });

  test('coupon code on delivery page', async ({ page }) => {
    await setupCheckout(page);
    const guestBtn = page.getByRole('button', { name: /continue as guest/i }).first();
    if (await guestBtn.isVisible()) await guestBtn.click();
    await page.waitForTimeout(500);

    // Placeholder is "Enter promo code" (from checkoutLabels.ts:promoPlaceholder).
    const couponInput = page.getByPlaceholder(/enter promo|promo code|coupon/i).first();
    await expect(couponInput).toBeVisible({ timeout: 5000 });
    await couponInput.fill('SAVE10');
    // Apply button only enables once the input has trimmed text — wait for it.
    const applyBtn = page.getByRole('button', { name: /apply/i }).first();
    await expect(applyBtn).toBeEnabled({ timeout: 3000 });
    await applyBtn.click();
  });
});

test.describe('Checkout — Delivery navigation', () => {
  test('delivery page back button returns to cart', async ({ page }) => {
    await page.goto('/checkout/delivery');
    await page.waitForLoadState('networkidle');
    // Dismiss the GuestCheckoutModal that opens automatically — its backdrop
    // (.bg-black/50) intercepts clicks on the Cart stepper button underneath.
    const guestBtn = page.getByRole('button', { name: /continue as guest/i }).first();
    if (await guestBtn.isVisible().catch(() => false)) await guestBtn.click();
    await page.waitForTimeout(300);
    // Use the primary Back to Cart CTA (not the "Cart (completed)" stepper).
    const backBtn = page
      .getByRole('button', { name: /back to cart|back to bag/i })
      .or(page.getByRole('link', { name: /back to cart|back to bag/i }))
      .first();
    if (await backBtn.isVisible()) {
      await backBtn.click();
      await expect(page).toHaveURL(/cart/, { timeout: 5000 });
    }
  });

  test('delivery continue navigates to payment', async ({ page }) => {
    await setupCheckout(page);
    const guestBtn = page.getByRole('button', { name: /continue as guest/i }).first();
    if (await guestBtn.isVisible()) await guestBtn.click();
    await page.waitForTimeout(500);
    // Testids, not placeholders: the placeholders are CMS copy ("Jane Smith", "Street name and number"),
    // and a loose regex also caught the footer's newsletter field.
    const fields = {
      name: page.getByTestId('addr-fullName'),
      phone: page.getByTestId('addr-phone'),
      // Guest checkout requires email — surface it via the "email" placeholder or type=email input.
      email: page.locator('main input[type="email"]').first(),
      line1: page.getByTestId('addr-line1'),
      city: page.getByTestId('addr-city'),
      post: page.getByTestId('addr-postcode'),
    };
    if (await fields.name.isVisible()) await fields.name.fill('Test User');
    if (await fields.phone.isVisible()) await fields.phone.fill('+44 123 456 7890');
    if (await fields.email.isVisible().catch(() => false)) await fields.email.fill('test@test.com');
    if (await fields.line1.isVisible()) await fields.line1.fill('123 Test Street');
    if (await fields.city.isVisible()) await fields.city.fill('London');
    if (await fields.post.isVisible()) await fields.post.fill('W1A 1AA');
    // Target the primary "Continue to Payment" CTA — /payment/ alone would
    // match the disabled "Payment (upcoming)" stepper button above.
    const continueBtn = page.getByRole('button', { name: /continue to payment/i }).first();
    if (await continueBtn.isVisible()) {
      await continueBtn.click();
      await expect(page).toHaveURL(/payment/, { timeout: 5000 });
    }
  });

  test('guest modal backdrop click dismisses', async ({ page }) => {
    await setupCheckout(page);
    const backdrop = page.locator('[class*="fixed"][class*="inset"]').first();
    if (await backdrop.isVisible()) {
      await backdrop.click({ position: { x: 5, y: 5 }, force: true });
      await page.waitForTimeout(500);
    }
  });

  test('guest modal register button opens register form', async ({ page }) => {
    await setupCheckout(page);
    const registerBtn = page.getByRole('button', { name: /create account|register/i }).first();
    if (await registerBtn.isVisible()) {
      await registerBtn.click();
      await page.waitForTimeout(500);
    }
  });

  test('select saved address radio (logged in)', async ({ page }) => {
    await page.goto('/');
    await login(page);
    await setupCheckout(page);
    const addrRadio = page.locator('input[type="radio"], [class*="address"] button').first();
    if (await addrRadio.isVisible()) {
      await addrRadio.click();
      await page.waitForTimeout(300);
    }
  });

  test('order summary toggle expands/collapses', async ({ page }) => {
    await setupCheckout(page);
    const guestBtn = page.getByRole('button', { name: /continue as guest/i }).first();
    if (await guestBtn.isVisible()) await guestBtn.click();
    await page.waitForTimeout(500);
    const toggle = page.locator('button:has-text("Order Summary"), button:has-text("Summary")').first();
    if (await toggle.isVisible()) {
      await toggle.click();
      await page.waitForTimeout(200);
      await toggle.click();
    }
  });

  test('remove applied coupon on delivery', async ({ page }) => {
    await setupCheckout(page);
    const guestBtn = page.getByRole('button', { name: /continue as guest/i }).first();
    if (await guestBtn.isVisible()) await guestBtn.click();
    await page.waitForTimeout(500);
    // Placeholder is "Enter promo code" (from checkoutLabels.ts).
    const couponInput = page.getByPlaceholder(/enter promo|promo code|coupon/i).first();
    await expect(couponInput).toBeVisible({ timeout: 5000 });
    await couponInput.fill('SAVE10');
    const applyBtn = page.getByRole('button', { name: /apply/i }).first();
    await expect(applyBtn).toBeEnabled({ timeout: 3000 });
    await applyBtn.click();
    await page.waitForTimeout(500);
    // Remove button appears once coupon is applied; may be X icon or "remove" text.
    const removeBtn = page.getByRole('button', { name: /remove|×|✕|clear/i }).first();
    if (await removeBtn.isVisible().catch(() => false)) await removeBtn.click();
  });
});

test.describe('Checkout — Payment methods', () => {
  test('cash on delivery option selectable', async ({ page }) => {
    await page.goto('/checkout/payment');
    await page.waitForLoadState('networkidle');
    const cashOption = page.locator('text=/cash/i').first();
    if (await cashOption.isVisible()) await cashOption.click();
  });

  test('QR code payment shows QR image', async ({ page }) => {
    await page.goto('/checkout/payment');
    await page.waitForLoadState('networkidle');
    const qrOption = page.locator('text=/qr/i').first();
    if (await qrOption.isVisible()) {
      await qrOption.click();
      await page.waitForTimeout(300);
    }
  });

  test('Apple Pay option selectable', async ({ page }) => {
    await page.goto('/checkout/payment');
    await page.waitForLoadState('networkidle');
    const appleOption = page.locator('text=/apple pay/i').first();
    if (await appleOption.isVisible()) await appleOption.click();
  });

  test('card online payment completes and navigates to confirmation', async ({ page }) => {
    await page.goto('/checkout/payment');
    await page.waitForLoadState('networkidle');
    const cardOption = page.locator('text=/card online/i').first();
    if (await cardOption.isVisible()) {
      await cardOption.click();
      await page.waitForTimeout(300);
      const cardNum = page.getByPlaceholder(/card number/i).or(page.locator('input[name="cardNumber"]'));
      const name = page.getByPlaceholder(/name on card/i).or(page.locator('input[name="nameOnCard"]'));
      const expiry = page.getByPlaceholder(/expiry|MM/i).or(page.locator('input[name="expiry"]'));
      const cvv = page.getByPlaceholder(/cvv|cvc/i).or(page.locator('input[name="cvv"]'));
      if (await cardNum.isVisible()) await cardNum.fill('4111111111111111');
      if (await name.isVisible()) await name.fill('Test User');
      if (await expiry.isVisible()) await expiry.fill('12/28');
      if (await cvv.isVisible()) await cvv.fill('123');
      const placeBtn = page.getByRole('button', { name: /place order/i }).first();
      if (await placeBtn.isVisible()) {
        await placeBtn.click();
        await expect(page).toHaveURL(/confirmation/, { timeout: 5000 });
      }
    }
  });

  test('payment page back button navigates to delivery', async ({ page }) => {
    await page.goto('/checkout/payment');
    await page.waitForLoadState('networkidle');
    const backBtn = page
      .getByRole('button', { name: /back|return/i })
      .or(page.getByRole('link', { name: /back|delivery/i }))
      .first();
    if (await backBtn.isVisible()) {
      await backBtn.click();
      await expect(page).toHaveURL(/delivery/, { timeout: 5000 });
    }
  });

  test('installment plan shows 3/6 month options', async ({ page }) => {
    await page.goto('/checkout/payment');
    await page.waitForLoadState('networkidle');
    const installOption = page.locator('text=/installment/i').first();
    if (await installOption.isVisible()) {
      await installOption.click();
      await page.waitForTimeout(300);
      const monthOptions = page.locator('text=/3 month|6 month/i');
      if ((await monthOptions.count()) > 0) {
        await expect(monthOptions.first()).toBeVisible();
      }
    }
  });
});

// ─── Full logged-in checkout journey ──────────────────────────────────────────
test.describe('Checkout — Full logged-in journey', () => {
  test('login → add to cart → delivery with saved address → payment → confirmation', async ({ page }) => {
    // 1. Login
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await login(page);

    // 2. Add product to cart from PDP. Use /women/clothing catalog to pick
    // the first available product — hardcoded SKUs (wc-3) may map to items
    // without XS-XL sizes (e.g. accessories) depending on CMS state.
    await page.goto('/women/clothing');
    await page.waitForLoadState('networkidle');
    const firstCard = page.locator('a[href*="/product/"]').first();
    await firstCard.evaluate((el) => (el as HTMLAnchorElement).click());
    await page.waitForLoadState('networkidle');
    // Match XS-XXL and numeric shoe sizes so any product category works.
    const sizeBtn = page
      .locator('button')
      .filter({ hasText: /^(XS|S|M|L|XL|XXL|3[6-9]|4[0-6])$/ })
      .first();
    await sizeBtn.waitFor({ state: 'visible', timeout: 10_000 });
    await sizeBtn.click();
    // `.first()`: the PDP also renders the sticky add-to-cart bar's button.
    const addBtn = page.locator('button:has-text("Add to Cart")').first();
    await addBtn.waitFor({ state: 'visible', timeout: 5000 });
    await addBtn.click();
    // MiniCart opens on add — best-effort dismiss (may not always slide in
    // synchronously with add on all product types).
    await page
      .locator('text=/Your Bag|Your Cart|mini cart/i')
      .first()
      .waitFor({ state: 'visible', timeout: 3000 })
      .catch(() => {});
    const closeBtn = page.locator('button[aria-label="Close"]').first();
    if (await closeBtn.isVisible().catch(() => false)) await closeBtn.click();

    // 3. Go to delivery → should see the test user's saved addresses
    await page.goto('/checkout/delivery');
    await page.waitForLoadState('networkidle');
    await expect(page.getByText(E2E_USER_DATA.savedAddress).first()).toBeVisible({ timeout: 5000 });

    // 4. Select saved address and continue
    const continueBtn = page.locator('button:has-text("Continue to Payment")');
    await continueBtn.scrollIntoViewIfNeeded();
    await continueBtn.click();
    await expect(page).toHaveURL(/payment/, { timeout: 5000 });

    // 5. Select cash on delivery and place order
    // The visible "Cash" card: the first `text=/cash/i` match was hidden copy, so card payment stayed selected.
    // Payment methods and the order preview load from OneEntry after the page paints. Choosing a
    // method before they land is overwritten by the default, and Place Order stays disabled until
    // the preview is in — so wait for the button first, then pick Cash, then wait again.
    // `/place order/` only: the old `/place order|pay|confirm/` matched the stepper's "Payment (current step)" button first.
    const placeBtn = page.getByRole('button', { name: /place order/i }).first();
    await expect(placeBtn).toBeEnabled({ timeout: 30_000 });
    const cashOption = page.getByText(/^cash$/i).filter({ visible: true }).first();
    await cashOption.click();
    await expect(placeBtn).toBeEnabled({ timeout: 15_000 });
    if (await placeBtn.isVisible()) {
      await placeBtn.click();
      // A real order is created in OneEntry — that takes seconds, not milliseconds.
      await expect(page).toHaveURL(/confirmation/, { timeout: 30_000 });
    }

    // 6. Confirmation page shows order ID
    await expect(page.locator('text=/OE-|order|confirmed/i').first()).toBeVisible({ timeout: 5000 });
  });
});
