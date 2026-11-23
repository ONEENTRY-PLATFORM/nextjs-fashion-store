// OneEntry marks anonymous traffic by the `x-guest-id` header.

// The platform keeps guest state only for a bare UUID v4: any other value is replaced on every request,
// so the guest cart read back comes out empty (SDK ≥ 1.0.179 warns about it).

const KEY = 'oe_guest_id';

/** Prefix older builds put in front of the UUID; stripped from ids already stored in browsers. */
const LEGACY_PREFIX = 'guest-';

/**
 * Bring a stored id to the bare-UUID form, rewriting it in place when it carries the legacy prefix.
 * The UUID part is kept, so the visitor stays the same guest.
 */
function normalizeStored(value: string | null): string | undefined {
  if (!value) return undefined;
  if (!value.startsWith(LEGACY_PREFIX)) return value;
  const bare = value.slice(LEGACY_PREFIX.length);
  localStorage.setItem(KEY, bare);
  return bare;
}

export function getOrCreateGuestId(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const existing = normalizeStored(localStorage.getItem(KEY));
    if (existing) return existing;
    const fresh = crypto.randomUUID();
    localStorage.setItem(KEY, fresh);
    return fresh;
  } catch {
    return undefined;
  }
}

export function readGuestId(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    return normalizeStored(localStorage.getItem(KEY));
  } catch {
    return undefined;
  }
}

/** Drop the persisted guest id so the next guest-side call mints a fresh one. */
export function clearGuestId(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* private mode / quota — silent no-op, matches the read/write pair */
  }
}
