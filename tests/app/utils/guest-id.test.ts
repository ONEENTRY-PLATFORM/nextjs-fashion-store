/**
 * Unit tests for guest-id helpers.
 *
 * Vitest's jsdom environment provides localStorage, so no manual mocking
 * is needed for the happy path. We clear storage before each test to
 * guarantee isolation.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearGuestId, getOrCreateGuestId, readGuestId } from '@/app/utils/guest-id';

const KEY = 'oe_guest_id';

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

afterEach(() => {
  localStorage.clear();
});

describe('getOrCreateGuestId', () => {
  it('mints a new id on first call and persists it', () => {
    const id = getOrCreateGuestId();
    // Bare UUID v4: the platform drops guest state for any other shape.
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(localStorage.getItem(KEY)).toBe(id);
  });

  it('strips the legacy `guest-` prefix from a stored id and keeps the UUID', () => {
    const uuid = '5342240b-d5bc-4e4a-97da-d8fd92e0b3c8';
    localStorage.setItem(KEY, `guest-${uuid}`);
    expect(getOrCreateGuestId()).toBe(uuid);
    expect(localStorage.getItem(KEY)).toBe(uuid);
  });

  it('returns the same id on subsequent calls (no re-mint)', () => {
    const first = getOrCreateGuestId();
    const second = getOrCreateGuestId();
    expect(second).toBe(first);
  });
});

describe('readGuestId', () => {
  it('returns undefined when nothing is stored', () => {
    expect(readGuestId()).toBeUndefined();
  });

  it('returns a legacy-prefixed id without the prefix', () => {
    localStorage.setItem(KEY, 'guest-5342240b-d5bc-4e4a-97da-d8fd92e0b3c8');
    expect(readGuestId()).toBe('5342240b-d5bc-4e4a-97da-d8fd92e0b3c8');
  });

  it('returns the previously persisted value', () => {
    const id = getOrCreateGuestId();
    expect(readGuestId()).toBe(id);
  });
});

describe('clearGuestId', () => {
  it('removes the stored id so readGuestId returns undefined afterwards', () => {
    getOrCreateGuestId(); // sets a value
    clearGuestId();
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(readGuestId()).toBeUndefined();
  });

  it('does not throw when localStorage.removeItem throws (e.g. private mode)', () => {
    vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(() => clearGuestId()).not.toThrow();
  });
});
