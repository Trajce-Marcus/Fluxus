// Opening a photo or file in a new tab (docs/PHONE_VIEW.md §6). The address has
// to be fetched first, and an iPhone may block a tab opened after a wait, so the
// tab is opened on the tap and given its address when it arrives.
//
// `noopener` cannot be asked for: it gives back no tab to fill. The tab is cut
// off from this page by hand instead, before anything loads in it, because a
// stored file may be a web page.

export type Opened =
  | { status: 'opened' }
  /** The browser gave no tab. The address, for a link the person can press. */
  | { status: 'blocked'; address: string };

/** Must be called straight from the tap, before anything is awaited. Throws what `address` throws. */
export async function openStored(address: () => Promise<string>): Promise<Opened> {
  const tab = window.open('', '_blank');
  if (tab) tab.opener = null;
  try {
    const url = await address();
    if (!tab) return { status: 'blocked', address: url };
    if (!tab.closed) tab.location.replace(url);
    return { status: 'opened' };
  } catch (err) {
    tab?.close();
    throw err;
  }
}
