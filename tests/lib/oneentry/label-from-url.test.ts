/**
 * An entity not translated into the requested locale comes back with empty `localizeInfos`
 * (platform CMS-1168); the storefront labels it from its URL instead of rendering nothing.
 */
import { describe, expect, it } from 'vitest';

import { labelFromUrl } from '@/lib/oneentry/localize';

describe('labelFromUrl', () => {
  it('takes the last URL segment and capitalises it', () => {
    expect(labelFromUrl('women_clothing_outerwear')).toBe('Outerwear');
    expect(labelFromUrl('/men/new-in')).toBe('New in');
  });

  it('is empty for no URL', () => {
    expect(labelFromUrl(undefined)).toBe('');
    expect(labelFromUrl('')).toBe('');
  });
});
