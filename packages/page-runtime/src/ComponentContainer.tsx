import { useState, useEffect, useRef, createElement, useCallback, useMemo } from 'react';
import { APPS_RECORD_TYPE, RecordAccessDeniedError, type ActivityDef, type RecordInstance, type ReferenceLabel, type RunActivityResult } from '@fluxus/engine';
import type { ComponentManifest } from './manifest';
import type { SlotConfig } from './pageDef';
import type { PageRuntime } from './runtime';
import { ActivityFormModal } from './ActivityFormModal';
import { withLabels } from './capture/withLabels';
import { fill, hasHoles, holes } from './interpolate';
import { NO_TABS, type PageTabs } from './pageTabs';
import {
  definitionValue,
  packCallbackData,
  type AttributeSeed,
  type PageContext,
  type PageServiceHandlers,
} from './pageHost';

interface Props {
  runtime: PageRuntime;
  manifest: ComponentManifest;
  config: SlotConfig;
  pageCtx: PageContext;
  onContextChange: (key: string, value: unknown) => void;
  onError: (error: Error, componentName: string) => void;
  /** What an activity's after hook said once it had saved (`warn`). */
  onWarnings: (warnings: string[], activityName: string) => void;
  /**
   * Bumped by the page whenever ANY component's activity run lands, so every
   * component's dynamic props re-evaluate — not only those of the one that
   * launched it. It was this component's own `useState` until 2026-09-18,
   * which is why "New node" never refreshed the table beside it.
   */
  refreshTick: number;
  /** The page's tab names and the scroll to one (pageTabs.ts). */
  tabs?: PageTabs;
  /** Tell the page a run landed. */
  onActivityRun: () => void;
  /**
   * This slot, and the page's way of hearing that it started or finished
   * loading — how the page knows when it is "ready" (PERFORMANCE_LOGGING.md §3).
   */
  slotId?: string;
  onLoadingChange?: (slotId: string, loading: boolean) => void;
  /**
   * On a phone only: the slot's height now, kept while the component loads
   * again. The whole page is as tall as its content there, so a slot shrinking
   * to "Loading…" would move the reader (docs/PHONE_VIEW.md §3).
   */
  slotHeight?: () => number;
}

interface PendingForm {
  activity: ActivityDef;
  anchorRecord: RecordInstance | null;
  /** The activity's owning record type — the form resolves reference labels
   *  against it. */
  recordTypeId: string;
  /** Records the control was about, filling one named attribute. */
  seed?: AttributeSeed;
  /** Names for the records the anchor's reference fields point to, sent with
   *  the activity values — the browser holds no referenced records. */
  labels?: ReferenceLabel[];
  /**
   * The anchor record is still being fetched. The dialog opens on the click and
   * says so, rather than the click doing nothing visible until the round trip
   * lands (2026-09-21, the user's call: the indicator belongs in the dialog,
   * not on the button).
   */
  loading?: boolean;
}

export function ComponentContainer({ runtime, manifest, config, pageCtx, onContextChange, onError, onWarnings, refreshTick, onActivityRun, tabs = NO_TABS, slotId = '', onLoadingChange, slotHeight }: Props) {
  const [dynamicData, setDynamicData] = useState<Record<string, unknown>>({});
  // Typed-in text with `{{ }}` holes in it, filled. Kept apart from the static
  // config it came from so the author's own words are never overwritten.
  const [filledText, setFilledText] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [heldHeight, setHeldHeight] = useState(0);
  // How many times this component's data has been worked out.
  const [loads, setLoads] = useState(0);
  const [hidden, setHidden] = useState(false);
  // The section's content follows a reference to a record this person may not
  // read (2026-10-12). It says so in its own place, rather than drawing a blank
  // that reads as "there is none" — the user's call; every other failure still
  // goes to the page's error banner.
  const [denied, setDenied] = useState(false);
  const [pendingForm, setPendingForm] = useState<PendingForm | null>(null);

  // Tell the page when this component is loading. The callback is stable (the
  // page holds it in a ref), and a component that goes away stops counting.
  useEffect(() => {
    onLoadingChange?.(slotId, loading);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);
  useEffect(() => () => onLoadingChange?.(slotId, false), // eslint-disable-line react-hooks/exhaustive-deps
  []);

  // The slot's `onDone` script (RunActivity), run once an activity launched
  // here is done. A ref because the script's services include launching
  // activities, which is itself built on the run below.
  const activityDone = useRef<(activityId: string) => void>(() => {});

  // Runs the pipeline server-side (the client refreshes the snapshot after).
  // A run that lands tells the page, which bumps the tick every component
  // reads — how an activity's outcome reaches the page's dynamic props.
  const runOnce = useCallback(async (
    activity: ActivityDef,
    captured: Record<string, unknown>,
    anchorRecord: RecordInstance | null,
    options?: { acknowledgedWarnings?: boolean; waived?: Record<string, string> },
  ): Promise<RunActivityResult & { becameUser?: string }> => {
    const result = await runtime.client.runActivity({
      activityId: activity.id,
      // The record type the run is about (APPS_AND_INSTANCES §2.3): its
      // record's, or — for a CREATE — the one type whose workflow lists it.
      // An app's own activity names neither: it runs on its app.
      typeId: anchorRecord?.typeRef ?? runtime.findActivity(activity.id)?.typeDef?.id,
      recordId: anchorRecord?.id,
      attributes: captured,
      waived: options?.waived,
      acknowledgedWarnings: options?.acknowledgedWarnings,
    });
    // One that made the visitor a user ends the page here (CODE_SIGN_IN §5):
    // the host is taking them to sign in, and every read would be refused.
    if (result.status === 'done' && !result.becameUser) {
      onWarnings(result.warnings, activity.name);
      onActivityRun();
      activityDone.current(activity.id);
    }
    return result;
  }, [runtime, onActivityRun, onWarnings]);

  // An attribute-less activity has no form to carry the soft stop, so the
  // platform (not the component) asks here. A form activity's warnings go to
  // the form's own Continue/Cancel instead.
  const runWithConfirm = useCallback(async (
    activity: ActivityDef,
    anchorRecord: RecordInstance | null,
  ): Promise<void> => {
    const result = await runOnce(activity, {}, anchorRecord);
    if (result.status !== 'needs-confirmation') return;
    if (!window.confirm(`${result.warnings.join('\n')}\n\nContinue anyway?`)) return;
    await runOnce(activity, {}, anchorRecord, { acknowledgedWarnings: true });
  }, [runOnce]);

  // services.activities.run — the callback contract is the anchor record
  // alone: UI activity (has attributes) → standard capture form; attribute-less
  // → straight to the hooks. Values reach the hooks only as declared
  // attributes (DATA_THROUGH_ACTIVITIES §4).
  const launchActivity = useCallback((activityId: string, record: unknown, seed?: AttributeSeed) => {
    const found = runtime.findActivity(activityId);
    if (!found) throw new Error(`Unknown activity '${activityId}'`);
    // A named attribute that the activity does not declare is an authoring
    // mistake, and a silent one would look like the ticks never happened —
    // the attribute mapping drops what it cannot match by design, so the
    // complaint has to be made here, before the run.
    if (seed && !found.activity.attributes.some((a) => a.key === seed.attribute)) {
      onError(new Error(`'${activityId}' has no attribute '${seed.attribute}'`), manifest.name);
      return;
    }
    // What the run is *about* — which is not the same as what it carries.
    //
    // A row action is about its row, so it names one. A bulk action names
    // none: the ticked rows are the data it carries, and what it is about is
    // the **page's own record** — the app record `resolvePageAnchor` resolved
    // at page open, which every GET the page fires is already logged against.
    // A page that fires activities has one of its own precisely so the entry
    // lands somewhere.
    //
    // A CREATE is the exception in the other direction: it is about the record
    // it is bringing into being, so the server refuses an anchor outright, and
    // the record a control was about reaches it as the seeded attribute
    // instead. That is what lets a row action open "add a child here".
    //
    // An app's own activity (no record type lists it, step 5) is about its
    // app, and the server puts it there: it never falls back to the page's
    // record, and one named for it is refused by the server.
    const named = record === null || record === undefined || record === '' ? null : String(record);
    const appsOwn = found.typeDef === null;
    const anchorId = found.activity.record_map === 'CREATE' ? null : appsOwn ? named : named ?? pageCtx.record?.id ?? null;
    // The callback script has already returned by the time any of this
    // resolves, so failures surface through the host error channel rather than
    // as a throw nobody is left to catch.
    // Whether a dialog opens at all is known before the fetch — it depends on
    // the activity's attributes, not on the record — so an activity with a form
    // shows its dialog immediately and fills it when the anchor lands.
    const opensDialog = found.activity.attributes.length > 0;
    if (opensDialog) {
      setPendingForm({
        activity: found.activity,
        anchorRecord: null,
        // An app's own activity's form is about its app (§2.11).
        recordTypeId: found.typeDef?.id ?? APPS_RECORD_TYPE,
        seed,
        loading: anchorId !== null,
      });
    }
    void (async () => {
      try {
        // What the activity needs to start, asked of the server
        // (PAGE_RECORD_DATA §4): the record's id and type and the fields its
        // attributes match — never the whole record. The server runs the same
        // checks as running the activity, so a record the caller may not
        // read, or an activity not available on it, comes back refused. An
        // app's own activity runs on its app, which the server puts there.
        const values = anchorId && !appsOwn
          ? await runtime.client.activityValues({ activityId: found.activity.id, recordId: anchorId })
          : null;
        const anchorRecord: RecordInstance | null = values
          ? { id: values.id, typeRef: values.typeRef, customFields: values.values, activityHistory: [] }
          : null;
        if (opensDialog) {
          // The form resolves attributes against the record type it runs on.
          // An activity shared by several types (APPS_AND_INSTANCES §1.5) has
          // no one type of its own, so the anchor's decides; `found.typeDef`
          // is only the first type listing it, right for a CREATE (which has
          // exactly one) and a stand-in while the anchor loads.
          setPendingForm({ activity: found.activity, anchorRecord, recordTypeId: anchorRecord?.typeRef ?? found.typeDef?.id ?? APPS_RECORD_TYPE, seed, labels: values?.labels });
        } else {
          await runWithConfirm(found.activity, anchorRecord);
        }
      } catch (err: unknown) {
        // The dialog cannot stay open on a record that never arrived — the form
        // would read an anchor it does not have.
        if (opensDialog) setPendingForm(null);
        onError(err instanceof Error ? err : new Error(String(err)), manifest.name);
      }
    })();
  }, [runtime, runWithConfirm, onError, manifest.name, pageCtx.record?.id]);

  // services.app.open — the one way to open an app, by its id with params
  // (APPS_AND_INSTANCES §2.7). The host decides what opening means, so an
  // absent seam is an error the author should see, not a click that does
  // nothing. The id is often read from the app's definition, where a missing
  // key is null: that, like an id the host cannot open, says the app is not
  // set up for this operation.
  const openApp = useCallback((appId: unknown, params: unknown) => {
    const fail = (message: string) => onError(new Error(message), manifest.name);
    if (!runtime.openApp) { fail('This host cannot open apps — the preview runs without one'); return; }
    if (typeof appId !== 'string' || appId === '') { fail('This app is not set up for this operation'); return; }
    const given = params ?? {};
    if (typeof given !== 'object' || Array.isArray(given)) { fail('services.app.open takes its params as an object, e.g. { recordId }'); return; }
    // FluxScript is case-insensitive and folds an object literal's keys, so
    // `{ recordId: … }` arrives as `recordid`.
    const raw = Object.entries(given as Record<string, unknown>).find(([k]) => k.toLowerCase() === 'recordid')?.[1];
    const recordId = raw === null || raw === undefined || raw === '' ? null : String(raw);
    try {
      runtime.openApp(appId, recordId);
    } catch (err) {
      onError(err instanceof Error ? err : new Error(String(err)), manifest.name);
    }
  }, [runtime, onError, manifest.name]);

  // An OpenApp button: the app whose id this app's definition holds under the
  // button's key — `services.app.open(context.app.definition.<key>, …)` with a
  // button in front (APPS_AND_INSTANCES step 6).
  const openAppByKey = useCallback((key: string, record: unknown) => {
    openApp(definitionValue(pageCtx.app.definition, key), { recordId: record });
  }, [openApp, pageCtx.app]);

  // Which activities apply to a record — asked by a component that draws them,
  // never by a script (pageHost, `listActivities`). The server decides, with
  // the signed-in user (`page.activities`, ACTIONS_OFFERED_BY_SERVER); the
  // browser no longer has the conditions. A record the caller may not read
  // answers an empty list. With no record, the app's own activities (an empty
  // `{}`, APPS_AND_INSTANCES step 5) — none where there is no app.
  //
  // It depends on `refreshTick` on purpose: the page bumps it whenever any
  // component's run lands, which hands the component a new `listActivities`
  // and so makes it ask again — "Approve WBS" disappears the moment the WBS is
  // approved, whichever component ran it.
  const listActivities = useCallback(async (record: unknown) => {
    const id = record === null || record === undefined || record === '' ? null : String(record);
    const [offered] = await runtime.client.pageActivities([id ? { recordId: id } : {}]);
    return offered ?? [];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runtime, refreshTick]);

  // Its record's activity history, asked by a component, never by a script
  // (pageHost, `activityHistory`). Which activities show is this slot's own
  // expression, which only the page editor's preview has: the server reads the
  // published page for everyone else. The same function throughout: `loads`
  // below says when to ask again, so that one activity is one question.
  const expression = config.serverProps?.activities;
  const activityHistory = useCallback<PageServiceHandlers['activityHistory']>(async (recordId, asked) => {
    try {
      return await runtime.client.pageActivityHistory({ recordId, slotId, expression, ...asked });
    } catch (err) {
      onError(err instanceof Error ? err : new Error(String(err)), manifest.name);
      return null;
    }
  }, [runtime, slotId, expression, onError, manifest.name]);

  // Handlers behind services.page (UI-local effects) and services.activities
  // (host-neutral activity runs) for this component instance.
  const serviceHandlers = useMemo<PageServiceHandlers>(() => ({
    setContext: onContextChange,
    hideComponent: () => setHidden(true),
    runActivity: launchActivity,
    openApp,
    openAppByKey,
    listActivities,
    activityHistory,
    // A stored key → a presigned address, so a component can draw a photo
    // (COMPONENT_PHOTOS §2). Like `listActivities` it is on the handler set but
    // in no service module, so a component may call it and a script may not.
    resolveUrl: (storageKey: string) => runtime.client.uploads.resolveUrl(storageKey),
    // The host's history (PageHeader's back arrow). No history, no back — a
    // greyed arrow, not an error: unlike opening a page, going back is never
    // something the author asked for that the host then failed to do.
    goBack: () => runtime.goBack?.(),
    canGoBack: () => runtime.canGoBack?.() ?? false,
    tabs: tabs.names,
    activeTab: tabs.active,
    selectTab: tabs.select,
    watchTabs: tabs.watch,
  }), [onContextChange, launchActivity, openApp, openAppByKey, listActivities, activityHistory, runtime, tabs]);

  activityDone.current = (activityId) => {
    const source = config.callbacks.onDone;
    if (!source) return;
    // The activity is saved by now, so a script that fails goes to the page's
    // banner — thrown, the form would show it as the activity having failed.
    try {
      runtime.runCallback(source, packCallbackData(activityId), pageCtx, serviceHandlers);
    } catch (err) {
      onError(err instanceof Error ? err : new Error(String(err)), manifest.name);
    }
  };

  // Re-evaluate dynamic-prop expressions whenever the page context changes or
  // an activity run completes. Expressions are opaque (ruled: ctx.page.* is
  // permissive), so the trigger is the whole page layer, not a declared slice.
  //
  // Async since a prop may name a GET activity (DATA_THROUGH_ACTIVITIES step
  // 2): the props of one component are evaluated together so two GET-backed
  // props cost one wait, not two, and a re-run that overtakes an in-flight one
  // discards the stale answer rather than painting it.
  useEffect(() => {
    let cancelled = false;
    setHeldHeight(slotHeight?.() ?? 0); // before "Loading…" replaces what is drawn
    setLoading(true);
    void (async () => {
      try {
        const entries = await Promise.all(
          Object.entries(config.dynamicProps).map(
            async ([propName, source]) => [propName, await runtime.evaluateExpression(source, pageCtx)] as const,
          ),
        );
        // Typed-in text may carry `{{ expression }}` holes (2026-09-13), and
        // they are filled here, in the same pass as the dynamic props: the
        // braces are a delimiter, so what is inside one is an ordinary
        // expression read by the ordinary evaluator. **Any** static string may
        // have them — a table's title as much as a text box — which is why
        // this asks the config rather than the component what to fill.
        const texts = await Promise.all(
          Object.entries(config.staticConfig)
            .filter(([, value]) => hasHoles(value))
            .map(async ([propName, template]) => {
              const answers = await Promise.all(
                holes(template as string).map((hole) => runtime.evaluateExpression(hole.expression, pageCtx)),
              );
              return [propName, fill(template as string, answers)] as const;
            }),
        );
        if (cancelled) return;
        setDenied(false);
        setDynamicData(Object.fromEntries(entries));
        setFilledText(Object.fromEntries(texts));
      } catch (err) {
        if (cancelled) return;
        if (err instanceof RecordAccessDeniedError) {
          setDenied(true);
          return;
        }
        onError(err instanceof Error ? err : new Error(String(err)), manifest.name);
      } finally {
        if (!cancelled) { setLoads((n) => n + 1); setLoading(false); }
      }
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(pageCtx.page), config, refreshTick]);

  if (hidden) return null;

  if (denied && !loading) {
    return (
      <div role="status" style={{ padding: '8px 2px', color: '#64748b', fontSize: '0.8rem', fontStyle: 'italic' }}>
        Record access denied
      </div>
    );
  }

  if (loading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%', minHeight: heldHeight || undefined, color: '#999', fontSize: '0.75rem' }}>
        Loading…
      </div>
    );
  }

  // Build the full props object to pass to the component
  const resolvedProps: Record<string, unknown> = { ...config.staticConfig, ...filledText };


  // Merge dynamic data
  for (const [propName, value] of Object.entries(dynamicData)) {
    resolvedProps[propName] = value;
  }

  // Wire callbacks: each named callback binds to a FluxScript script that
  // receives the emitted payload as the `callbackData` root.
  for (const prop of manifest.schema) {
    if (prop.kind !== 'callback') continue;
    const source = config.callbacks[prop.name];
    // Every declared callback gets a function, wired or not (ruled
    // 2026-08-26). A control that disappears because nobody wired it is
    // indistinguishable from one hidden by access control or a show
    // condition — and only those two are answers to "may I do this?".
    // Whether a control is visible is the model's business; whether it is
    // wired is the author's, and an unwired one is a gap that should say so
    // when used rather than hide.
    if (!source) {
      // Said to the console, not to the page (2026-09-12). An unwired callback
      // is an authoring gap, not a failure of the run: nothing was attempted
      // and nothing went wrong, so a red banner in front of an end user
      // reports someone else's unfinished work as if it were their problem.
      // The author hears it where it can be fixed — `validatePage` warns at
      // save — and here, where the click happens, in the console.
      resolvedProps[prop.name] = () => {
        console.warn(`[page] ${manifest.name}: '${prop.name}' is not wired on this page`);
      };
      continue;
    }
    resolvedProps[prop.name] = (value: unknown) => {
      try {
        runtime.runCallback(source, packCallbackData(value), pageCtx, serviceHandlers);
      } catch (err) {
        onError(err instanceof Error ? err : new Error(String(err)), manifest.name);
      }
    };
  }

  // What the host supplies rather than the author. `services` (step 2): the same
  // four verbs already handed to callback scripts. It adds no capability — a
  // script could always call all four, and the server authorises every run
  // whatever the browser asked for — but it lets a component *be* an act
  // (RunActivity, OpenApp) instead of needing a script wired behind it.
  // Assigned last so nothing declared can shadow it.
  resolvedProps.services = serviceHandlers;
  // For a component that asks the server for more once it is drawn
  // (RecordActivities), which is empty again until the answer comes. 0 on a desktop.
  resolvedProps.heldHeight = heldHeight;
  // Goes up each time the page has loaded it again, for one that then asks the
  // server itself (ActivityHistory).
  resolvedProps.loads = loads;
  // Which app and slot this is, for a component that keeps the reader's place
  // while the page loads it again (Calendar).
  resolvedProps.place = [runtime.client.appId ?? pageCtx.app.pageId, slotId].join('/');

  return (
    <>
      {manifest.css && <style>{manifest.css}</style>}
      {createElement(manifest.component, resolvedProps)}
      {pendingForm && (
        <ActivityFormModal
          activity={pendingForm.activity}
          anchorRecord={pendingForm.anchorRecord}
          recordTypeId={pendingForm.recordTypeId}
          loading={pendingForm.loading}
          pageRecord={pageCtx.record ?? null}
          seed={pendingForm.seed}
          host={pendingForm.labels && pendingForm.labels.length > 0 ? withLabels(runtime.captureHost, pendingForm.labels) : runtime.captureHost}
          onSubmit={async (captured, options) => {
            const result = await runOnce(pendingForm.activity, captured, pendingForm.anchorRecord, options);
            if (result.status === 'done') setPendingForm(null);
            return result;
          }}
          onClose={() => setPendingForm(null)}
        />
      )}
    </>
  );
}
