/**
 * The signed-in cart reaches OneEntry, and a guest's cart survives signing in.
 *
 * Before: the hydrate flag was set and reset in the same commit, so `syncCart` was never called
 * for a signed-in shopper; and signing in treated the server cart as authoritative, deleting
 * everything a guest had put in the bag on the way to checkout.
 */
import { act, cleanup, render } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CartItem } from '@/app/context/CartContext';

const syncCart = vi.fn(async () => {});
let authState: {
  isLoggedIn: boolean;
  user: { cartItems: { productId: number; qty: number }[] } | null;
} = { isLoggedIn: false, user: null };

vi.mock('@/app/context/AuthContext', () => ({
  useAuth: () => ({ ...authState, syncCart }),
}));
vi.mock('@/lib/oneentry/catalog/products-action', () => ({
  // The catalog knows every id it is asked about.
  getProductsByIdsAction: vi.fn(async (ids: number[]) =>
    ids.map((id) => ({ id: String(id), name: `Product ${id}`, price: '$10', image: '/x.png', sizes: ['M'] })),
  ),
}));
vi.mock('@/lib/oneentry/auth/actions', () => ({
  previewOrderAction: vi.fn(async () => ({ ok: false })),
}));
vi.mock('@/app/utils/track-activity', () => ({ trackActivity: vi.fn() }));

const USER = 'shopper@example.com';

const item = (id: string, quantity = 1): CartItem => ({
  id,
  name: `Product ${id}`,
  brand: 'OE',
  color: '',
  sku: id,
  size: 'M',
  quantity,
  price: 10,
  image: '/x.png',
});

async function setup(localItems: CartItem[]) {
  vi.resetModules();
  const { makeStore } = await import('@/app/store');
  const { cartActions } = await import('@/app/store/cartSlice');
  const { setAuth } = await import('@/app/store/userSlice');
  const { useCart } = await import('@/app/context/CartContext');
  const store = makeStore();
  for (const it of localItems) store.dispatch(cartActions.addItem(it));
  store.dispatch(setAuth({ accessToken: 'a', refreshToken: 'r', userIdentifier: USER }));
  // Two consumers, as on a real page (header badge + cart page): a change must still be pushed once.
  const Probe = () => {
    useCart();
    return null;
  };
  const ui = (
    <Provider store={store}>
      <Probe />
      <Probe />
    </Provider>
  );
  const view = render(ui);
  return { store, cartActions, rerender: () => view.rerender(ui) };
}

const pushedIds = () => (syncCart.mock.calls.at(-1)?.[0] as { productId: number }[] | undefined)?.map((i) => i.productId);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  syncCart.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('signed-in cart sync', () => {
  it('pushes a change to OneEntry, once for all mounted consumers', async () => {
    localStorage.setItem('oe_cart_owner', USER);
    authState = { isLoggedIn: true, user: { cartItems: [{ productId: 101, qty: 1 }] } };
    const { store, cartActions } = await setup([item('101')]);
    await act(async () => {
      store.dispatch(cartActions.addItem(item('202')));
    });
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(syncCart).toHaveBeenCalledTimes(1);
    expect(pushedIds()?.sort()).toEqual([101, 202]);
  });
});

describe('signing in with a guest cart', () => {
  it('keeps the guest items and sends them to the account', async () => {
    // No owner recorded: the bag was filled as a guest.
    authState = { isLoggedIn: true, user: { cartItems: [{ productId: 300, qty: 1 }] } };
    const { store } = await setup([item('101'), item('202')]);
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    const ids = store.getState().cart.items.map((i) => i.id).sort();
    expect(ids).toEqual(['101', '202', '300']);
    expect(pushedIds()?.sort()).toEqual([101, 202, 300]);
    expect(localStorage.getItem('oe_cart_owner')).toBe(USER);
  });

  it('still treats OneEntry as authoritative for the shopper’s own earlier cart', async () => {
    localStorage.setItem('oe_cart_owner', USER);
    // 202 was removed on another device.
    authState = { isLoggedIn: true, user: { cartItems: [{ productId: 101, qty: 1 }] } };
    const { store } = await setup([item('101'), item('202')]);
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(store.getState().cart.items.map((i) => i.id)).toEqual(['101']);
  });
});
