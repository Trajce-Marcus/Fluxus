import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import type { RecordInstance } from '@fluxus/engine';
import type { Panel } from './layout';
import type { SlotConfig, ContextKeyDef } from './pageDef';
import type { PageRuntime } from './runtime';
import { componentManifests } from './componentManifests';
import { ComponentContainer } from './ComponentContainer';
import type { PageAppContext, PageContext } from './pageHost';
import { resolvePageAnchor, startOpening } from './pageAnchor';
import { PHONE, usePhone } from './phone';
import { canScroll, collectTabNames, hiddenBySwitch, scrollToTab, watchTabs, type PageTabs } from './pageTabs';
import { createPageReadiness, type PageReadiness } from './pageReady';
import { readScroll, restoreScroll, type PageScroll } from './pageScroll';

// ── The ctx root ──────────────────────────────────────────────────────────────
// Page context IS the DSL's `context` root (PAGE_WIRING_DESIGN decision 1):
// the platform supplies built-ins (context.user comes from the engine bridge;
// context.app from the host, which knows the app it opened — APPS_AND_INSTANCES
// §2.2), and page-local UI state lives under context.page — seeded from the
// page's declared keys, written via services.page.setContext.

// ── Panel layout rendering ───────────────────────────────────────────────────

// `panel.overflow` decides, and the default depends on what the panel holds
// (2026-08-20). A panel holding other panels **clips** — that is what keeps a
// split layout from growing when one side is full. A panel holding a component
// **scrolls**: clipping a leaf makes whatever does not fit unreachable, with no
// scrollbar to say so — a work order list wider than its slot simply lost its
// action buttons off the right-hand edge. Same rule the workbench's panel-body
// follows. The property was in LAYOUT_EDITOR_SPEC from the start and had never
// been read; `'scroll'` renders as `auto`, so scrollbars appear when there is
// something to scroll and not before.
// Exported for its test: the size/overflow rules are the layout, and they are
// checkable without a DOM.
export function panelStyle(panel: Panel): React.CSSProperties {
  const style: React.CSSProperties = {
    overflow: panel.overflow ? (panel.overflow === 'scroll' ? 'auto' : 'hidden') : (panel.children.length > 0 ? 'hidden' : 'auto'),
    display: 'flex',
    flexDirection: panel.direction === 'vertical' ? 'column' : 'row',
  };
  if (panel.size.type === 'flex') style.flex = panel.size.value;
  // `auto` is content-sized: never grow, never shrink, be as tall as what is
  // inside. The one size that can make a column longer than its container,
  // which is what gives a page a scrollbar of its own (layout.ts).
  else if (panel.size.type === 'auto') style.flex = '0 0 auto';
  else style.flexBasis = panel.size.value;
  if (panel.background) style.background = panel.background;
  if (panel.gap) style.gap = panel.gap;
  if (panel.padding) {
    const { top, right, bottom, left } = panel.padding;
    style.padding = `${top}px ${right}px ${bottom}px ${left}px`;
  }
  if (panel.borderRadius) style.borderRadius = panel.borderRadius;
  return style;
}

/**
 * A panel on a phone (docs/PHONE_VIEW.md §3): the page is one column that
 * scrolls as a whole. The root panel fills the screen and scrolls; every panel
 * inside it is as tall as its content, one under the other, whatever its
 * direction, size or overflow says. Only the root may scroll: scroll restoring
 * and the tab strip look for the panel that does.
 */
export function phonePanelStyle(panel: Panel, isRoot: boolean): React.CSSProperties {
  const { flexBasis: _basis, ...style } = panelStyle(panel);
  return {
    ...style,
    flexDirection: 'column',
    ...(isRoot
      ? { flex: '1 1 0', minWidth: 0, overflow: 'auto' }
      : { flex: '0 0 auto', minWidth: 0, overflow: 'visible' }),
  };
}

/** The room a slot's component has, without the slot's own padding. */
function innerHeight(el: HTMLElement): number {
  const { paddingTop, paddingBottom } = getComputedStyle(el);
  return el.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom);
}

interface PanelNodeProps {
  /** Drawn for a phone: see phonePanelStyle. */
  phone: boolean;
  isRoot?: boolean;
  runtime: PageRuntime;
  panel: Panel;
  slotConfigs: Record<string, SlotConfig | null>;
  pageCtx: PageContext;
  onContextChange: (key: string, value: unknown) => void;
  onError: (error: Error, componentName: string) => void;
  onWarnings: (warnings: string[], activityName: string) => void;
  /** Bumped when any component's activity run lands — see PageRenderer. */
  refreshTick: number;
  onActivityRun: () => void;
  tabs: PageTabs;
  /** Panels a "switch" Tabs strip is hiding — not drawn, so not loaded. */
  hidden: Set<string>;
  /** A slot's component started or finished loading — how the page knows it is ready. */
  onLoadingChange: (slotId: string, loading: boolean) => void;
  /** Each panel's element, by id — what a scroll position is read from and restored to. */
  registerPanel: (panelId: string, el: HTMLDivElement | null) => void;
}

function PanelNode({ phone, isRoot = false, runtime, panel, slotConfigs, pageCtx, onContextChange, onError, onWarnings, refreshTick, onActivityRun, tabs, hidden, onLoadingChange, registerPanel }: PanelNodeProps) {
  const slot = useRef<HTMLDivElement | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => {
    slot.current = el;
    registerPanel(panel.id, el);
  }, [registerPanel, panel.id]);
  const slotHeight = useCallback(() => (slot.current ? innerHeight(slot.current) : 0), []);
  const style = phone ? phonePanelStyle(panel, isRoot) : panelStyle(panel);
  if (hidden.has(panel.id)) return null;
  if (panel.children.length > 0) {
    return (
      <div style={style} ref={ref}>
        {panel.children.map((child) => (
          <PanelNode
            key={child.id}
            phone={phone}
            runtime={runtime}
            panel={child}
            slotConfigs={slotConfigs}
            pageCtx={pageCtx}
            onContextChange={onContextChange}
            onError={onError}
            onWarnings={onWarnings}
            refreshTick={refreshTick}
            onActivityRun={onActivityRun}
            tabs={tabs}
            hidden={hidden}
            onLoadingChange={onLoadingChange}
            registerPanel={registerPanel}
          />
        ))}
      </div>
    );
  }

  const config = slotConfigs[panel.id] ?? null;
  const manifest = config ? componentManifests[config.componentName] : null;
  // A named slot says so on its element — what a tab click scrolls to.
  const tabName = config?.tabName?.trim() || undefined;

  return (
    <div style={{ ...style, position: 'relative' }} data-tab-name={tabName} ref={ref}>
      {manifest && config ? (
        <ComponentContainer
          runtime={runtime}
          manifest={manifest}
          config={config}
          pageCtx={pageCtx}
          onContextChange={onContextChange}
          onError={onError}
          onWarnings={onWarnings}
          refreshTick={refreshTick}
          onActivityRun={onActivityRun}
          tabs={tabs}
          slotId={panel.id}
          onLoadingChange={onLoadingChange}
          slotHeight={phone ? slotHeight : undefined}
        />
      ) : (
        <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#999', fontSize: '0.75rem', fontStyle: 'italic' }}>
          Empty slot
        </div>
      )}
    </div>
  );
}

// ── PageRunner ────────────────────────────────────────────────────────────────

interface Props {
  runtime: PageRuntime;
  pagePath: string;
  slotConfigs: Record<string, SlotConfig | null>;
  contextSchema: ContextKeyDef[];
  /**
   * The record this page is about, when the page declares one — the host
   * reads it off the URL. A pure view has none.
   */
  recordId?: string;
  /**
   * The app this page is open as — `context.app` (APPS_AND_INSTANCES §2.2).
   * A host with no app omits it, and the page sees its own path as both
   * `pageId` and `label`, and an empty definition. The Console's preview
   * passes its path the same way, with the page's example definition (§3.1).
   */
  app?: PageAppContext;
  /** Show the collapsible context.page debug strip (the editor preview turns this on). */
  debug?: boolean;
  /**
   * Where the reader was when they last left this page, to put them back
   * (2026-09-26) — the Runtime app keeps it in the history entry, so Back and
   * Forward return to the same place. Read once, when the page opens.
   */
  savedScroll?: PageScroll | null;
  /** The reader scrolled, or switched tab: where they are now, for the host to keep. */
  onScroll?: (place: PageScroll) => void;
}

export function PageRenderer({ runtime, pagePath, slotConfigs, contextSchema, recordId, app, debug, savedScroll, onScroll }: Props) {
  const phone = usePhone();
  const [pageState, setPageState] = useState<Record<string, unknown>>({});
  // Which page, about which record. The anchor and the errors are each held
  // against the key they belong to (2026-09-23): the renderer is not remounted
  // when one page opens another, so for one frame the new page's slots were
  // drawn against the *old* page's record — every `context.record.<field>` of
  // a shift report evaluated against a project — and the errors that produced,
  // like any the old page raised, stayed on the list after the page changed.
  const pageKey = `${pagePath}\u0000${recordId ?? ''}`;
  const [errors, setErrors] = useState<{ pageKey: string; componentName: string; message: string }[]>([]);
  // The page's own record, resolved before the first frame: a run's history
  // entry has to land somewhere, so a page that acts must know what it is
  // about before anything on it can act (CLIENT_TRUST_BOUNDARY §7).
  const [resolved, setAnchor] = useState<{ pageKey: string; anchor: { status: 'ready'; record: RecordInstance | null } | { status: 'failed'; message: string } } | null>(null);
  const anchor = resolved && resolved.pageKey === pageKey ? resolved.anchor : { status: 'resolving' as const };
  const pageErrors = errors.filter((e) => e.pageKey === pageKey);
  // What an activity said after saving (`warn` in an after hook): shown where
  // the errors are, in amber, until closed.
  const [warnings, setWarnings] = useState<{ pageKey: string; activityName: string; message: string }[]>([]);
  const pageWarnings = warnings.filter((w) => w.pageKey === pageKey);
  const handleWarnings = useCallback((messages: string[], activityName: string) => {
    if (messages.length === 0) return;
    setWarnings((prev) => [
      // Said again, it moves to the end rather than being listed twice.
      ...prev.filter((w) => !(w.pageKey === pageKey && w.activityName === activityName && messages.includes(w.message))),
      ...[...new Set(messages)].map((message) => ({ pageKey, activityName, message })),
    ]);
  }, [pageKey]);

  // When the page is "ready" — its record resolved and every component on it
  // done loading — is what `page_open` times (PERFORMANCE_LOGGING.md §3).
  // Held in a ref so the callback the components get never changes identity.
  const readiness = useRef<PageReadiness | null>(null);
  // Also counted here, for a scroll restore to know when the page has filled
  // in — readiness only counts when browser logging is on.
  const stillLoading = useRef(new Set<string>());
  const reportLoading = useCallback((slot: string, loading: boolean) => {
    if (loading) stillLoading.current.add(slot);
    else stillLoading.current.delete(slot);
    readiness.current?.loading(slot, loading);
  }, []);
  const panelEls = useRef(new Map<string, HTMLDivElement>());
  const registerPanel = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) panelEls.current.set(id, el);
    else panelEls.current.delete(id);
  }, []);

  const def = runtime.getPage(pagePath);
  const layout = def?.layout ?? null;
  const declaredRecord = def?.record;
  const openingActivityId = def?.openingActivityId;

  // The page's tabs: its slots' `tabName`s, and a click scrolling to one
  // inside this page's own element (pageTabs.ts).
  const rootRef = useRef<HTMLDivElement>(null);
  const tabNames = useMemo(() => collectTabNames(layout?.root, slotConfigs), [layout, slotConfigs]);
  // While a click's scroll runs it passes other sections, and the one after
  // the target may come into view at the bottom — so sections coming into view
  // are ignored until it settles, and the clicked tab stays the one lit.
  const clickScrollUntil = useRef(0);
  // A strip set to "switch" (2026-09-24) shows one section at a time instead
  // of scrolling: the page hides the rest (`hiddenBySwitch`). The page reads
  // the setting off the strip's slot so the first frame is already right.
  const switching = useMemo(
    () => Object.values(slotConfigs).some((c) => c?.componentName === 'Tabs' && c.staticConfig.tabMode === 'switch'),
    [slotConfigs],
  );
  const [chosenTab, setChosenTab] = useState<string | null>(null);
  // A page returned to by Back or Forward reopens on the tab it was left on —
  // set before its record resolves, so the panels drawn are that tab's and
  // their scroll has somewhere to land.
  const savedRef = useRef(savedScroll);
  savedRef.current = savedScroll;
  useEffect(() => setChosenTab(savedRef.current?.tab ?? null), [pageKey]);
  const activeTab = switching && tabNames.length > 1
    ? (chosenTab !== null && tabNames.includes(chosenTab) ? chosenTab : tabNames[0])
    : null;
  const hidden = useMemo(
    () => (activeTab === null ? new Set<string>() : hiddenBySwitch(layout?.root, slotConfigs, activeTab)),
    [layout, slotConfigs, activeTab],
  );
  // Made again when the view switches to or from a phone's: another panel does
  // the scrolling, and the strip looks for it once, when it starts watching.
  const tabs = useMemo<PageTabs>(
    () => ({
      names: tabNames,
      active: activeTab,
      select: (name) => {
        if (switching) { setChosenTab(name); return; }
        clickScrollUntil.current = Date.now() + 1000;
        scrollToTab(rootRef.current, name);
      },
      watch: (onEnter) => watchTabs(rootRef.current, (name) => {
        if (Date.now() >= clickScrollUntil.current) onEnter(name);
      }),
    }),
    [tabNames, activeTab, switching, phone],
  );

  useEffect(() => {
    const pageDefaults: Record<string, unknown> = {};
    for (const def of contextSchema) {
      pageDefaults[def.key] = def.defaultValue ?? null;
    }
    setPageState(pageDefaults);
  }, [pagePath, contextSchema]);

  useEffect(() => {
    let cancelled = false;
    setAnchor(null);
    stillLoading.current.clear();
    setErrors((prev) => prev.filter((e) => e.pageKey === pageKey));
    setWarnings((prev) => prev.filter((w) => w.pageKey === pageKey));
    // The page is being asked for: from here until it is ready, the calls it
    // makes carry its trace. Null when browser logging is off.
    const ready = createPageReadiness(runtime.client.pageOpen(pagePath));
    readiness.current = ready;
    void (async () => {
      // What the page starts as it opens (BOOKING §8.6), before it reads
      // anything. The page opens whether or not it worked.
      const { failure, warnings: said } = await startOpening(runtime, openingActivityId);
      if (cancelled) return;
      if (failure) setErrors((prev) => [...prev, { pageKey, componentName: 'As this page opened', message: failure }]);
      handleWarnings(said, 'As this page opened');
      try {
        const record = await resolvePageAnchor(runtime, { record: declaredRecord }, recordId);
        if (!cancelled) setAnchor({ pageKey, anchor: { status: 'ready', record } });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!cancelled) {
          setAnchor({ pageKey, anchor: { status: 'failed', message } });
          ready.failed(message);
        }
      }
    })();
    return () => {
      cancelled = true;
      ready.cancel(); // a page that went away before it was ready is not a slow page
      if (readiness.current === ready) readiness.current = null;
    };
  }, [runtime, pageKey, recordId, declaredRecord?.type, declaredRecord?.recordGetActivityId, openingActivityId]);

  // After the commit that mounts the components, so their first "loading"
  // reports (child effects run before this one) are already counted.
  const anchorStatus = anchor.status;
  useEffect(() => {
    if (anchorStatus === 'ready') readiness.current?.anchorReady();
  }, [anchorStatus, pageKey]);

  // Back to where the reader was (pageScroll.ts), once the page's panels are
  // drawn and before the first paint, so a page whose lists are already there
  // never flashes its top. What is restored is what the host held when the
  // page opened; the reader's own scrolling goes back to the host, but not
  // while a restore is still placing them.
  const restoring = useRef(false);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (anchorStatus !== 'ready' || !root) return;
    // A place kept in the other view (phone or desktop) names a panel that does
    // not scroll in this one: skipped, or the restore would wait for it.
    const saved = Object.fromEntries(Object.entries(savedRef.current?.panels ?? {}).filter(([id]) => {
      const el = panelEls.current.get(id);
      return !el || canScroll(el);
    }));
    if (Object.keys(saved).length === 0) return;
    restoring.current = true;
    return restoreScroll(root, panelEls.current, saved, () => stillLoading.current.size === 0, () => {
      restoring.current = false;
    });
  }, [anchorStatus, pageKey]);

  const onScrollRef = useRef(onScroll);
  onScrollRef.current = onScroll;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const reportPlace = useCallback(() => {
    if (restoring.current) return;
    const tab = activeTabRef.current;
    onScrollRef.current?.({ panels: readScroll(panelEls.current), ...(tab !== null ? { tab } : {}) });
  }, []);
  // A tab switch is a move too, with or without a scroll after it. Not on the
  // page's first frame: the tab it opens on is not the reader's choice.
  const tabReported = useRef<string | null>(null);
  useEffect(() => {
    if (anchorStatus === 'ready' && activeTab !== tabReported.current && tabReported.current !== null) reportPlace();
    tabReported.current = activeTab;
  }, [activeTab, anchorStatus, reportPlace]);
  useEffect(() => {
    const root = rootRef.current;
    if (anchorStatus !== 'ready' || !root) return;
    let frame = 0;
    const report = () => {
      frame = 0;
      reportPlace();
    };
    // A panel's scroll does not bubble, so the page listens on the way down.
    const onAnyScroll = () => { if (!frame) frame = requestAnimationFrame(report); };
    root.addEventListener('scroll', onAnyScroll, { capture: true, passive: true });
    return () => {
      root.removeEventListener('scroll', onAnyScroll, true);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [anchorStatus, pageKey, reportPlace]);

  const anchorRecord = anchor.status === 'ready' ? anchor.record : null;
  const pageCtx = useMemo<PageContext>(
    () => ({ app: app ?? { pageId: pagePath, label: pagePath, definition: {} }, page: pageState, record: anchorRecord }),
    [app, pagePath, pageState, anchorRecord],
  );

  const handleContextChange = useCallback((key: string, value: unknown) => {
    setPageState((prev) => ({ ...prev, [key]: value }));
  }, []);

  const handleError = useCallback((error: Error, componentName: string) => {
    setErrors((prev) => [...prev, { pageKey, componentName, message: error.message }]);
  }, [pageKey]);

  // An activity run refreshes the WHOLE page, not the component that launched
  // it (2026-09-18). The tick lived in `ComponentContainer`, so a run only
  // re-evaluated the props of the component it started from: pressing "New
  // node" — a button in its own slot — left the WBS table next to it showing
  // the list as it was before the node existed, until the page was reloaded.
  // Nothing scopes an activity's effects to one slot: a CREATE lands in
  // records any component's GET may be reading, so the page is the honest
  // blast radius. Every component's dynamic props re-evaluate, which for a
  // GET-backed prop is one round trip each.
  //
  // The page's own record is re-read first (2026-09-23): the tick re-evaluated
  // every prop, but against the record as it was when the page opened, so a
  // photo added by Modify — or any field it changed — showed only after a
  // reload. The fresh record and the tick land in one render, so each prop
  // re-evaluates once, against the new record. If the re-read fails (the run
  // removed the record, say) the page keeps what it had and still refreshes.
  const [refreshTick, setRefreshTick] = useState(0);
  const handleActivityRun = useCallback(() => {
    const current = resolved && resolved.pageKey === pageKey && resolved.anchor.status === 'ready' ? resolved.anchor.record : null;
    if (!current) {
      setRefreshTick((t) => t + 1);
      return;
    }
    void (async () => {
      try {
        // The page's record GET again (PAGE_RECORD_DATA §3) — never the
        // whole record.
        const record = await resolvePageAnchor(runtime, { record: declaredRecord }, current.id);
        setAnchor((prev) => (prev && prev.pageKey === pageKey ? { pageKey, anchor: { status: 'ready', record } } : prev));
      } catch {
        // keep the record the page has
      }
      setRefreshTick((t) => t + 1);
    })();
  }, [runtime, pageKey, resolved, declaredRecord]);

  if (!layout) {
    return <div className="pr-empty">No layout defined for this page.</div>;
  }

  // Nothing renders until the page knows its record: a component that read
  // before the anchor arrived would fire an untraceable GET and then have to
  // re-fire it, which is worse than one wait.
  if (anchor.status === 'resolving') {
    return <div className="pr-empty">Opening…</div>;
  }
  if (anchor.status === 'failed') {
    return <div className="pr-empty pr-anchor-failed">{anchor.message}</div>;
  }

  return (
    <div className="pr-root" ref={rootRef}>
      {/*
        `display: flex` is load-bearing, not decoration. The root panel asks for
        `flex: 1`, and flex is only meaningful inside a flex container — in a
        plain block this div was, the root panel fell back to `height: auto` and
        sized itself to its content. Every panel below it then had an indefinite
        height to resolve against, so `flex: 1` bottomed out at content height
        too, and the overflow landed here, where it was clipped with no
        scrollbar to say so. That is why no page could scroll however its panels
        were declared (found 2026-09-14, after `auto` alone did not fix it).
        `minHeight: 0` lets this shrink below its content, which is what gives
        the panel that declares `overflow: 'scroll'` something to scroll.
      */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}>
        <PanelNode
          phone={phone}
          isRoot
          runtime={runtime}
          panel={layout.root}
          slotConfigs={slotConfigs}
          pageCtx={pageCtx}
          onContextChange={handleContextChange}
          onError={handleError}
          onWarnings={handleWarnings}
          refreshTick={refreshTick}
          onActivityRun={handleActivityRun}
          tabs={tabs}
          hidden={hidden}
          onLoadingChange={reportLoading}
          registerPanel={registerPanel}
        />
      </div>

      {pageErrors.length > 0 && (
        <div className="pr-errors">
          {pageErrors.map((e, i) => (
            <div key={i} className="pr-error-item">
              <strong>{e.componentName}:</strong> {e.message}
              <button onClick={() => setErrors((prev) => prev.filter((x) => x !== e))}>✕</button>
            </div>
          ))}
        </div>
      )}

      {pageWarnings.length > 0 && (
        <div className="pr-errors pr-warnings" role="status">
          {pageWarnings.map((w) => (
            <div key={`${w.activityName}\u0000${w.message}`} className="pr-error-item">
              <strong>{w.activityName}:</strong> {w.message}
              <button aria-label="Close" onClick={() => setWarnings((prev) => prev.filter((x) => x !== w))}>✕</button>
            </div>
          ))}
        </div>
      )}

      {debug && (
        <details className="pr-debug">
          <summary>context.page ({Object.keys(pageState).length} keys)</summary>
          <pre>{JSON.stringify(pageState, null, 2)}</pre>
        </details>
      )}
    </div>
  );
}

export const css = `
  /* The activity dialog's wait, while the anchor record is fetched. It lives
     here rather than in ActivityFormModal because this is the css string every
     host already includes, and the dialog renders inside this tree. */
  .afm-spinner {
    width: 14px;
    height: 14px;
    flex: none;
    border: 2px solid #cbd5e1;
    border-top-color: #64748b;
    border-radius: 50%;
    animation: afm-spin 0.7s linear infinite;
  }
  /* On a filled button, where the grey would disappear. */
  .afm-spinner--light { border-color: rgba(255,255,255,0.45); border-top-color: #fff; }
  @keyframes afm-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .afm-spinner { animation-duration: 2.4s; } }

  /* An activity's form on a phone (docs/PHONE_VIEW.md §5): it fills the screen
     and scrolls, its buttons at its end, where the keyboard does not cover them.
     !important because the desktop's sizes are written on the elements. Boxes
     have 16px text: an iPhone zooms the page in on anything smaller. */
  @media ${PHONE} {
    .afm-box, .afm-box .afm-picker { position: fixed; inset: 0; width: 100% !important; min-width: 0 !important; max-width: none !important; max-height: none !important; padding: 16px !important; border-radius: 0 !important; box-sizing: border-box; overscroll-behavior: contain; }
    .afm-box .afm-title { min-height: 44px; margin: 0 44px 0 0 !important; font-size: 1.25rem !important; display: flex; align-items: center; }
    .afm-box .afm-note { font-size: 0.95rem !important; line-height: 1.45; }
    .afm-box .afm-close { display: block !important; position: absolute; top: 16px; right: 8px; width: 44px; height: 44px; padding: 0; border: none; background: none; color: #64748b; font-size: 28px !important; line-height: 1; }
    .afm-box label { font-size: 0.95rem !important; }
    .afm-box .afm-waive { display: inline-flex; align-items: center; min-height: 44px; }
    .afm-box input:not([type='checkbox']):not([type='file']), .afm-box select, .afm-box textarea { min-height: 46px; padding: 10px 12px !important; border-radius: 8px !important; font-size: 16px !important; }
    .afm-box button { min-width: 44px; min-height: 44px; font-size: 1rem !important; }
    .afm-box .afm-actions > button { flex: 1; justify-content: center; border-radius: 8px !important; }
    .afm-box .fx-tile { width: 104px !important; height: 104px !important; padding: 0 !important; font-size: 0.85rem !important; }
    .afm-box .fx-tile-remove { top: 0 !important; right: 0 !important; width: 44px !important; height: 44px !important; border-radius: 0 0 0 12px !important; font-size: 22px !important; }
  }

  .pr-root {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .pr-errors {
    flex-shrink: 0;
    background: #fef2f2;
    border-top: 1px solid #fecaca;
    padding: 6px 10px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .pr-error-item {
    font-size: 0.75rem;
    color: #991b1b;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .pr-error-item button {
    background: none;
    border: none;
    color: #991b1b;
    cursor: pointer;
    font-size: 0.65rem;
    padding: 0 2px;
    margin-left: auto;
  }
  /* The colours of a before hook's question in the form. */
  .pr-warnings { background: #fffbeb; border-top-color: #fde68a; }
  .pr-warnings .pr-error-item, .pr-warnings .pr-error-item button { color: #92400e; }
  @media ${PHONE} {
    .pr-error-item { font-size: 0.95rem; }
    .pr-error-item button { flex: none; width: 44px; height: 44px; font-size: 1.1rem; }
  }
  .pr-debug {
    font-size: 0.7rem; font-family: monospace;
    border-top: 1px solid #e5e7eb; background: #f9fafb;
    padding: 4px 8px; color: #374151; max-height: 200px; overflow-y: auto;
    flex-shrink: 0;
  }
  .pr-debug summary { cursor: pointer; font-weight: 600; color: #6b7280; padding: 2px 0; }
  .pr-debug pre { margin: 4px 0 0; white-space: pre-wrap; word-break: break-all; }
  .pr-anchor-failed { color: #991b1b; font-style: normal; padding: 0 16px; text-align: center; }
  .pr-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    font-size: 0.8rem;
    color: #666;
    font-style: italic;
  }
`;
