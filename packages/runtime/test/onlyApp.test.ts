import { describe, expect, it } from 'vitest';
import { appToOpen, onlyMenuApp } from '../src/onlyApp';

const leaf = (appId: string) => ({ id: `m-${appId}`, appId });
const group = (...ids: string[]) => ({ id: 'g', label: 'Admin', items: ids.map(leaf) });

describe('onlyMenuApp', () => {
  it('is the app of a menu holding one, in a group or not', () => {
    expect(onlyMenuApp([leaf('portal')])).toBe('portal');
    expect(onlyMenuApp([group('portal')])).toBe('portal');
    expect(onlyMenuApp([group(), leaf('portal')])).toBe('portal');
  });
  it('is none for an empty menu or a choice', () => {
    expect(onlyMenuApp([])).toBeNull();
    expect(onlyMenuApp([group()])).toBeNull();
    expect(onlyMenuApp([leaf('a'), leaf('b')])).toBeNull();
    expect(onlyMenuApp([leaf('a'), group('b')])).toBeNull();
  });
});

describe('appToOpen', () => {
  const mayRun = (id: string) => ['portal', 'enquiry'].includes(id);
  it('opens the only app for an address naming none, or one they may not run', () => {
    expect(appToOpen(null, 'portal', mayRun)).toBe('portal');
    expect(appToOpen('office', 'portal', mayRun)).toBe('portal');
  });
  it('keeps an app they may run, though it is not in the menu', () => {
    expect(appToOpen('enquiry', 'portal', mayRun)).toBe('enquiry');
  });
  it('changes nothing without an only app', () => {
    expect(appToOpen(null, null, mayRun)).toBeNull();
    expect(appToOpen('office', null, mayRun)).toBe('office');
  });
});
