/**
 * Retry of OneEntry reads that failed for a reason unrelated to the data.
 *
 * The platform's gateway answers an overloaded backend's `503` with `200 OK` and its HTML admin
 * page; the SDK reads that as `statusCode: 0` and the storefront used to cache it as "no data".
 */
import { describe, expect, it, vi } from 'vitest';

import { isTransientResponse, withTransientRetry } from '@/lib/oneentry/transient-retry';

const API = 'https://shop.oneentry.cloud/api/content/';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const htmlShell = () =>
  new Response('<!DOCTYPE html><title>OneEntry Headless</title>', {
    status: 200,
    headers: { 'content-type': 'text/html', 'x-origin-code': '503' },
  });

const noDelays = [0, 0] as const;

describe('isTransientResponse', () => {
  it('flags the HTML shell served with 200', () => {
    expect(isTransientResponse(htmlShell())).toBe(true);
  });

  it('flags throttling and server errors', () => {
    for (const status of [429, 500, 502, 503, 504]) expect(isTransientResponse(json({}, status))).toBe(true);
  });

  it('does not flag a real answer or a real "no"', () => {
    expect(isTransientResponse(json({ id: 1 }))).toBe(false);
    expect(isTransientResponse(json({ statusCode: 404 }, 404))).toBe(false);
    expect(isTransientResponse(json({ statusCode: 401 }, 401))).toBe(false);
  });
});

describe('withTransientRetry', () => {
  it('retries a read that got the HTML shell and returns the good answer', async () => {
    const base = vi.fn().mockResolvedValueOnce(htmlShell()).mockResolvedValueOnce(json({ id: 7 }));
    const f = withTransientRetry(base, API, noDelays);
    const res = await f(`${API}products/7?langCode=en_US`);
    expect(await res.json()).toEqual({ id: 7 });
    expect(base).toHaveBeenCalledTimes(2);
  });

  it('retries a dropped connection', async () => {
    const base = vi.fn().mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(json({ ok: 1 }));
    const res = await withTransientRetry(base, API, noDelays)(`${API}menus/marker/main`);
    expect(res.status).toBe(200);
    expect(base).toHaveBeenCalledTimes(2);
  });

  it('gives up after the last attempt and hands back what came', async () => {
    const base = vi.fn().mockImplementation(async () => json({}, 503));
    const res = await withTransientRetry(base, API, noDelays)(`${API}pages/url/home`);
    expect(res.status).toBe(503);
    expect(base).toHaveBeenCalledTimes(3);
  });

  it('turns a persistent HTML shell into the 503 it stands for, so nothing caches it as a success', async () => {
    const base = vi.fn().mockImplementation(async () => htmlShell());
    const res = await withTransientRetry(base, API, noDelays)(`${API}pages/url/stores`);
    expect(res.ok).toBe(false);
    expect(res.status).toBe(503);
  });

  it('rethrows the last network error', async () => {
    const base = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    await expect(withTransientRetry(base, API, noDelays)(`${API}pages/url/home`)).rejects.toThrow('fetch failed');
    expect(base).toHaveBeenCalledTimes(3);
  });

  it('never repeats a write', async () => {
    const base = vi.fn().mockResolvedValue(json({}, 503));
    await withTransientRetry(base, API, noDelays)(`${API}users-auth-providers/marker/email/users/auth`, {
      method: 'POST',
    });
    expect(base).toHaveBeenCalledTimes(1);
  });

  it('leaves requests to other hosts alone', async () => {
    const base = vi.fn().mockResolvedValue(json({}, 503));
    await withTransientRetry(base, API, noDelays)('https://example.com/api/content/x');
    expect(base).toHaveBeenCalledTimes(1);
  });

  it('does not retry an answer the platform meant', async () => {
    const base = vi.fn().mockResolvedValue(json({ statusCode: 404, message: 'Not found' }, 404));
    const res = await withTransientRetry(base, API, noDelays)(`${API}products/999`);
    expect(res.status).toBe(404);
    expect(base).toHaveBeenCalledTimes(1);
  });
});
