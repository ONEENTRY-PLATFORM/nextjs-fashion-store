/**
 * ConsentAnalytics — the visit-consent banner and OneEntry's visit counter.
 *
 * The rules pinned here are legal requirements, not styling:
 *  - on any host but the configured one the component is inert (this repo is a
 *    public template; a clone must not show the banner or count visits);
 *  - before a choice, after "Reject" and under Global Privacy Control no
 *    counter script is added and nothing is kept in localStorage;
 *  - after "Accept" the script is added with both site names and the visit
 *    identifier, and only links to *other* OneEntry hosts are decorated.
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let mockPathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => mockPathname }));

const SITE = 'nextjs-fashion-store.oneentry.cloud';
const VID = '11111111-2222-4333-8444-555555555555';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** jsdom's own host: passing it as `onlyOnHost` is what "running on the demo host" looks like here. */
const HERE = window.location.hostname;

const q = (name: string) => document.querySelector(`[data-consent="${name}"]`);
const counterScript = () => document.querySelector<HTMLScriptElement>('script[data-domain]');

async function mount(props: { onlyOnHost?: string; excludePaths?: string[] } = {}) {
  // Fresh module per test: the arrival tags are remembered in module scope.
  const { ConsentAnalytics } = await import('@/app/components/system/ConsentAnalytics');
  return render(<ConsentAnalytics site={SITE} onlyOnHost={HERE} {...props} />);
}

function setGpc(value: boolean | undefined) {
  Object.defineProperty(window.navigator, 'globalPrivacyControl', { value, configurable: true });
}

describe('ConsentAnalytics', () => {
  beforeEach(() => {
    vi.resetModules();
    mockPathname = '/';
    localStorage.clear();
    setGpc(undefined);
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    cleanup();
    counterScript()?.remove();
  });

  it('is inert on any other host: no banner, no strip, no script, storage untouched', async () => {
    localStorage.setItem('cookies', 'true');
    localStorage.setItem('utm_source', 'kept');
    window.history.replaceState(null, '', `/?visitor_id=${VID}`);

    const { container } = await mount({ onlyOnHost: SITE });
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(container.innerHTML).toBe('');
    expect(counterScript()).toBeNull();
    expect(localStorage.getItem('utm_source')).toBe('kept');
    expect(localStorage.getItem('visitor_id')).toBeNull();
    expect(window.location.search).toContain('visitor_id');
  });

  it('before a choice: shows the banner, loads nothing, stores nothing, strips visitor_id from the address', async () => {
    localStorage.setItem('utm_source', 'stale');
    window.history.replaceState(null, '', `/?utm_source=test&visitor_id=${VID}`);

    await mount();
    await waitFor(() => expect(q('banner')).not.toBeNull());

    expect(q('accept')).not.toBeNull();
    expect(q('reject')).not.toBeNull();
    expect(counterScript()).toBeNull();
    expect(localStorage.getItem('utm_source')).toBeNull();
    expect(localStorage.getItem('visitor_id')).toBeNull();
    expect(window.location.search).toBe('?utm_source=test');
  });

  it('after Accept: adds the counter script with both site names and the visit identifier, keeps the tags', async () => {
    window.history.replaceState(null, '', `/?utm_source=test&visitor_id=${VID}`);

    await mount();
    await waitFor(() => expect(q('accept')).not.toBeNull());
    fireEvent.click(q('accept') as Element);

    await waitFor(() => expect(counterScript()).not.toBeNull());
    const script = counterScript() as HTMLScriptElement;
    expect(script.src).toBe('https://visits.oneentry.cloud/js/script.pageview-props.js');
    expect(script.getAttribute('data-domain')).toBe(`${SITE},all.oneentry.cloud`);
    expect(script.getAttribute('event-visitor_id')).toBe(VID);
    expect(localStorage.getItem('cookies')).toBe('true');
    expect(localStorage.getItem('utm_source')).toBe('test');
    expect(localStorage.getItem('visitor_id')).toBe(VID);
    expect(Number(localStorage.getItem('metrics_saved_at'))).toBeGreaterThan(0);
    expect(q('banner')).toBeNull();
    expect(q('choices')).not.toBeNull();
  });

  it('after Reject: no banner, no script, nothing stored, the choice stays reachable', async () => {
    await mount();
    await waitFor(() => expect(q('reject')).not.toBeNull());
    fireEvent.click(q('reject') as Element);

    await waitFor(() => expect(q('banner')).toBeNull());
    expect(localStorage.getItem('cookies')).toBe('false');
    expect(localStorage.getItem('visitor_id')).toBeNull();
    expect(counterScript()).toBeNull();

    fireEvent.click(q('choices') as Element);
    expect(q('accept')).not.toBeNull();
  });

  it('a saved Accept loads the counter and creates an identifier; an expired one is replaced', async () => {
    localStorage.setItem('cookies', 'true');
    localStorage.setItem('visitor_id', VID);
    localStorage.setItem('utm_source', 'old');
    localStorage.setItem('metrics_saved_at', String(Date.now() - 91 * 24 * 60 * 60 * 1000));

    await mount();
    await waitFor(() => expect(counterScript()).not.toBeNull());

    const fresh = localStorage.getItem('visitor_id') ?? '';
    expect(fresh).toMatch(UUID);
    expect(fresh).not.toBe(VID);
    expect(localStorage.getItem('utm_source')).toBeNull();
    expect(counterScript()?.getAttribute('event-visitor_id')).toBe(fresh);
    expect(q('banner')).toBeNull();
  });

  it('still creates a v4 identifier where crypto.randomUUID is missing (plain http, older Safari)', async () => {
    localStorage.setItem('cookies', 'true');
    const original = window.crypto.randomUUID;
    Object.defineProperty(window.crypto, 'randomUUID', { value: undefined, configurable: true });

    try {
      await mount();
      await waitFor(() => expect(counterScript()).not.toBeNull());

      const id = localStorage.getItem('visitor_id') ?? '';
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(counterScript()?.getAttribute('event-visitor_id')).toBe(id);
      expect(Number(localStorage.getItem('metrics_saved_at'))).toBeGreaterThan(0);
    } finally {
      Object.defineProperty(window.crypto, 'randomUUID', { value: original, configurable: true });
    }
  });

  it('Global Privacy Control overrides a saved Accept: no script, stored tags cleared, only Close offered', async () => {
    setGpc(true);
    localStorage.setItem('cookies', 'true');
    localStorage.setItem('visitor_id', VID);
    localStorage.setItem('utm_source', 'old');

    await mount();
    await waitFor(() => expect(q('choices')).not.toBeNull());

    expect(counterScript()).toBeNull();
    expect(localStorage.getItem('visitor_id')).toBeNull();
    expect(localStorage.getItem('utm_source')).toBeNull();
    expect(q('banner')).toBeNull();

    fireEvent.click(q('choices') as Element);
    expect(q('close')).not.toBeNull();
    expect(q('accept')).toBeNull();
  });

  it('decorates links to other OneEntry hosts only — same-host and foreign links stay as written', async () => {
    localStorage.setItem('cookies', 'true');
    localStorage.setItem('visitor_id', VID);
    localStorage.setItem('utm_source', 'test');

    await mount();
    await waitFor(() => expect(counterScript()).not.toBeNull());

    const click = (href: string) => {
      const a = document.createElement('a');
      a.setAttribute('href', href);
      a.addEventListener('click', (event) => event.preventDefault());
      document.body.appendChild(a);
      a.click();
      const result = a.getAttribute('href') ?? '';
      a.remove();
      return result;
    };

    const own = click('https://account.oneentry.cloud/authentication/register/');
    expect(own).toContain(`visitor_id=${VID}`);
    expect(own).toContain('utm_source=test');
    expect(click('/women/clothing')).toBe('/women/clothing');
    expect(click('https://example.com/')).toBe('https://example.com/');
  });

  it('does not load the counter on an excluded path, and loads it once the visitor leaves it', async () => {
    localStorage.setItem('cookies', 'true');
    mockPathname = '/auth/callback/google';

    const { ConsentAnalytics } = await import('@/app/components/system/ConsentAnalytics');
    const view = render(<ConsentAnalytics site={SITE} onlyOnHost={HERE} excludePaths={['/auth/callback/']} />);
    await waitFor(() => expect(q('choices')).not.toBeNull());
    expect(counterScript()).toBeNull();

    mockPathname = '/';
    view.rerender(<ConsentAnalytics site={SITE} onlyOnHost={HERE} excludePaths={['/auth/callback/']} />);
    await waitFor(() => expect(counterScript()).not.toBeNull());
  });
});
