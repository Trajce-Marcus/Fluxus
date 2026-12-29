// How a panel takes its size and decides what to do with what does not fit.
// Pure style rules, so no DOM is needed to hold them still.

import { describe, it, expect } from 'vitest';
import { panelStyle, phonePanelStyle } from '../src/PageRenderer';
import type { Panel } from '../src/layout';

const panel = (over: Partial<Panel>): Panel => ({
  id: 'p', direction: 'vertical', size: { type: 'flex', value: 1 }, children: [], ...over,
});

describe('panel size', () => {
  it('flex takes a share of what is left', () => {
    expect(panelStyle(panel({ size: { type: 'flex', value: 3 } })).flex).toBe(3);
  });

  it('fixed asks for a number of pixels', () => {
    expect(panelStyle(panel({ size: { type: 'fixed', value: 150 } })).flexBasis).toBe(150);
  });

  // The size that lets a page be longer than the window: content-sized, and
  // refusing to shrink, so a scrolling parent ends up with something to scroll.
  it('auto is as big as its content and never shrinks', () => {
    expect(panelStyle(panel({ size: { type: 'auto' } })).flex).toBe('0 0 auto');
  });
});

describe('what happens to content that does not fit', () => {
  it('a panel holding panels clips, so a split does not grow', () => {
    expect(panelStyle(panel({ children: [panel({ id: 'c' })] })).overflow).toBe('hidden');
  });

  it('a panel holding a component scrolls, so nothing is unreachable', () => {
    expect(panelStyle(panel({})).overflow).toBe('auto');
  });

  it("'scroll' means scrollbars when there is something to scroll, not before", () => {
    expect(panelStyle(panel({ overflow: 'scroll', children: [panel({ id: 'c' })] })).overflow).toBe('auto');
  });
});

describe('on a phone (docs/PHONE_VIEW.md §3)', () => {
  it('the root scrolls and fills the screen, whatever it says', () => {
    const style = phonePanelStyle(panel({ size: { type: 'fixed', value: 300 }, overflow: 'hidden' }), true);
    expect(style).toMatchObject({ flex: '1 1 0', overflow: 'auto', flexDirection: 'column' });
    expect(style).not.toHaveProperty('flexBasis');
  });

  it('every other panel is as tall as its content, stacked, and never scrolls', () => {
    for (const over of [
      { direction: 'horizontal', children: [panel({ id: 'c' })] },
      { size: { type: 'fixed', value: 150 } },
      { overflow: 'scroll' },
    ] as Partial<Panel>[]) {
      const style = phonePanelStyle(panel(over), false);
      expect(style).toMatchObject({ flex: '0 0 auto', overflow: 'visible', flexDirection: 'column' });
      expect(style).not.toHaveProperty('flexBasis');
    }
  });

  it('keeps padding, gap and background', () => {
    const style = phonePanelStyle(panel({ gap: 8, background: '#fff', padding: { top: 1, right: 2, bottom: 3, left: 4 } }), false);
    expect(style).toMatchObject({ gap: 8, background: '#fff', padding: '1px 2px 3px 4px' });
  });
});
