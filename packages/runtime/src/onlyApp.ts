// One app means no menu (2026-12-30): a person whose menu holds a single app
// gets that app and nothing around it. Pure, so it is tested without a browser.

import { isMenuGroup, type MenuItem } from '@fluxus/client';

/** The app of a menu that holds just one, counting one inside a group; null
 *  for an empty menu or a choice of several. */
export function onlyMenuApp(menu: readonly MenuItem[]): string | null {
  const leaves = menu.flatMap((item) => (isMenuGroup(item) ? item.items : [item]));
  return leaves.length === 1 ? leaves[0].appId : null;
}

/**
 * The app to open for the one the address names. With a menu to choose from,
 * just that. With an only app, that one is opened for an address naming none,
 * or one this person may not run — there is no menu to send them to.
 */
export function appToOpen(named: string | null, onlyApp: string | null, mayRun: (appId: string) => boolean): string | null {
  if (onlyApp === null || (named !== null && mayRun(named))) return named;
  return onlyApp;
}
