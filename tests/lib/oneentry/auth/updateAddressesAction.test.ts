/**
 * `updateAddressesAction` when the saved-address list cannot be read.
 *
 * A private form answers `403` to the owner's own read. The action used to take
 * that as "no addresses yet" and POST every address again, so each save of an
 * edited address left one more duplicate record behind.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { OeAddress } from '@/lib/oneentry/auth/actions';

const getFormsDataByMarker = vi.fn();
const postFormsData = vi.fn();
const updateFormsDataByid = vi.fn();
const deleteFormsDataByid = vi.fn();

const isErrorMock = (v: unknown): boolean => !!v && typeof v === 'object' && 'statusCode' in v;

vi.mock('@/lib/oneentry/index', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/oneentry/index')>()),
  isOneEntryEnabled: true,
  isError: (v: unknown) => isErrorMock(v),
  hasStoredSession: () => true,
  getApiSafe: () => ({ FormData: { getFormsDataByMarker, postFormsData, updateFormsDataByid, deleteFormsDataByid } }),
}));

vi.mock('@/lib/oneentry/auth/browser-session', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/oneentry/auth/browser-session')>()),
  readUserIdentifier: () => 'shopper@example.com',
}));

vi.mock('@/lib/oneentry/forms/module-config', () => ({ loadFormModuleConfigId: vi.fn(async () => 24) }));
vi.mock('@/lib/oneentry/forms/load-form', () => ({
  loadFormContentForLang: vi.fn(async () => ({
    title: '',
    titleForSite: '',
    successMessage: '',
    unsuccessMessage: '',
    attributes: {},
  })),
}));

const saved: OeAddress = {
  id: '40861',
  recordId: 40861,
  name: 'Home',
  fullName: 'Jane',
  phone: '',
  line1: '1 Test Street',
  city: 'Manchester',
  postcode: 'SW1A 1AA',
};

beforeEach(() => {
  vi.clearAllMocks();
  updateFormsDataByid.mockResolvedValue({ id: 40861 });
  postFormsData.mockResolvedValue({ formData: { id: 50000 } });
  deleteFormsDataByid.mockResolvedValue(true);
});

describe('updateAddressesAction — unreadable list', () => {
  beforeEach(() => {
    getFormsDataByMarker.mockResolvedValue({ statusCode: 403, message: "This form's submissions are not publicly readable" });
  });

  it('PUTs an address that already has a record id instead of POSTing a duplicate', async () => {
    const { updateAddressesAction } = await import('@/lib/oneentry/auth/actions');
    const res = await updateAddressesAction([saved]);
    expect(res.ok).toBe(true);
    expect(updateFormsDataByid).toHaveBeenCalledWith(40861, expect.anything(), 'en_US');
    expect(postFormsData).not.toHaveBeenCalled();
  });

  it('still POSTs a brand-new address and deletes nothing', async () => {
    const { updateAddressesAction } = await import('@/lib/oneentry/auth/actions');
    const fresh: OeAddress = { ...saved, id: 'local-1', recordId: undefined };
    await updateAddressesAction([saved, fresh]);
    expect(postFormsData).toHaveBeenCalledTimes(1);
    expect(deleteFormsDataByid).not.toHaveBeenCalled();
  });
});

describe('updateAddressesAction — readable list', () => {
  it('deletes a stored address the shopper removed', async () => {
    getFormsDataByMarker.mockResolvedValue({ items: [{ id: 40861, formData: [] }, { id: 40862, formData: [] }], total: 2 });
    const { updateAddressesAction } = await import('@/lib/oneentry/auth/actions');
    await updateAddressesAction([saved]);
    expect(deleteFormsDataByid).toHaveBeenCalledWith(40862);
    expect(deleteFormsDataByid).toHaveBeenCalledTimes(1);
  });
});
