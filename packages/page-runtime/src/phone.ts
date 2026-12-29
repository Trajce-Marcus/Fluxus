// What counts as a phone (docs/PHONE_VIEW.md §2): a narrow window, or a touch
// screen too short to be a tablet, which is a phone on its side. So a phone
// keeps the phone view whichever way it is held. The width limit on the second
// half is for a tablet whose keyboard has taken half the window.
//
// The **window** is measured, not the page: the page editor's preview is
// narrow on any laptop, and must go on showing the desktop view.
//
// Component css uses `@media ${PHONE}`; `usePhone` is for where the drawing
// itself differs. `packages/runtime/src/App.css` is a plain stylesheet and
// repeats this line: change both.

import { useCallback, useSyncExternalStore } from 'react';

export const PHONE = '(max-width: 640px), (pointer: coarse) and (max-height: 480px) and (max-width: 960px)';

/** A finger rather than a mouse: a phone or a tablet, whatever its size. */
const TOUCH = '(pointer: coarse)';

function useMedia(query: string): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    const media = window.matchMedia(query);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

export const usePhone = (): boolean => useMedia(PHONE);
export const useTouch = (): boolean => useMedia(TOUCH);
