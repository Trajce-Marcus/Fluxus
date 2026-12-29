// Opening a stored photo or file (docs/PHONE_VIEW.md §6): the tab is opened
// before anything is awaited, cut off from the page, then given its address.

import { afterEach, describe, it, expect, vi } from 'vitest';
import { openStored } from '../src/capture/openStored';

const fakeTab = () => ({ opener: {} as unknown, closed: false, close: vi.fn(), location: { replace: vi.fn() } });
const browser = (tab: unknown) => {
  const open = vi.fn(() => tab);
  vi.stubGlobal('window', { open });
  return open;
};
afterEach(() => vi.unstubAllGlobals());

describe('openStored', () => {
  it('opens the tab before the address is asked for, and cuts it off first', async () => {
    const tab = fakeTab();
    const open = browser(tab);
    let openerWhenAsked: unknown = 'not asked';
    const done = openStored(async () => { openerWhenAsked = tab.opener; return 'https://files/x'; });
    expect(open).toHaveBeenCalledOnce();
    expect(openerWhenAsked).toBeNull();
    expect(await done).toEqual({ status: 'opened' });
    expect(tab.location.replace).toHaveBeenCalledWith('https://files/x');
  });
  it('gives the address back when the browser allows no tab', async () => {
    browser(null);
    expect(await openStored(async () => 'https://files/x')).toEqual({ status: 'blocked', address: 'https://files/x' });
  });
  it('closes the tab and passes the failure on when there is no address', async () => {
    const tab = fakeTab();
    browser(tab);
    await expect(openStored(async () => { throw new Error('gone'); })).rejects.toThrow('gone');
    expect(tab.close).toHaveBeenCalledOnce();
    expect(tab.location.replace).not.toHaveBeenCalled();
  });
  it('leaves a tab the person has already closed', async () => {
    const tab = { ...fakeTab(), closed: true };
    browser(tab);
    await openStored(async () => 'https://files/x');
    expect(tab.location.replace).not.toHaveBeenCalled();
  });
});
