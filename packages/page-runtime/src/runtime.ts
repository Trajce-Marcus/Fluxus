// The PageRuntime handle — the one injected dependency the whole runtime
// cluster reaches the SDM through (page-runtime extraction, 2026-07-19).
// A host creates it once at bootstrap from its connected FluxusClient
// (platform singleton, not React context — the Fork 2 ruling) and passes it
// to PageRenderer / the editor's validation calls. The store and config are
// the client's snapshot; activity runs round-trip the server through the
// client, exactly as before the extraction.

import type { FluxusClient } from '@fluxus/client';
import type { ActivityDef, ClientSolutionModel, MemoryAdapter, RecordTypeDef, WorkflowDef } from '@fluxus/engine';
import type { Diagnostic } from '@fluxus/dsl';
import type { PageDef } from './pageDef';
import {
  evaluateCapture,
  evaluatePageExpression,
  runPageCallback,
  validatePageExpression,
  validatePageExpressionWithoutRecords,
  validatePageCallback,
  validateServerExpression,
  type CallbackPayload,
  type PageContext,
  type PageQueryFn,
  type PageServiceHandlers,
} from './pageHost';
import type { CaptureHost } from './capture/host';
import { createPublicAccess } from './capture/publicAccess';
import { validatePage, reportPageFindings, type PageFinding } from './validatePage';

export interface FoundActivity {
  activity: ActivityDef;
  /**
   * The first record type whose workflow lists it — or null for an app's own
   * activity (APPS_AND_INSTANCES step 5), which no record type's workflow
   * lists: it runs on its app, and arrives in the model in its app's list.
   */
  typeDef: (RecordTypeDef & { workflow: WorkflowDef }) | null;
}

export interface PageRuntime {
  readonly client: FluxusClient;
  readonly store: MemoryAdapter;
  /** The client's grade of the model (CLIENT_TRUST_BOUNDARY §2) — pages run on
   *  both planes, and the narrower of the two is what they may rely on. */
  readonly model: ClientSolutionModel;
  /** Resolve an activity id to its resolved def + owning record type. */
  findActivity(activityId: string): FoundActivity | null;
  /** Resolve a record type id to its def + workflow; null when the model has
   *  no such type (a page may declare one that was since renamed). */
  findRecordType(typeId: string): (RecordTypeDef & { workflow: WorkflowDef }) | null;
  /**
   * What the capture form runs against when a page opens one. No record
   * picker: choosing a reference by browsing needs records, which a page does
   * not hold — a reference is typed as an id until a GET can answer that.
   */
  readonly captureHost: CaptureHost;
  /**
   * Open an app by its id in the operation's apps list, optionally about a
   * record — what `services.app.open` and an `OpenApp` button reach
   * (APPS_AND_INSTANCES §2.7). The seam is here rather than in the container
   * because opening is the *host's* idea: the Runtime app pushes
   * `?app=&record=`, and that meaning belongs to no component. Absent in a
   * host that runs no apps (the Console's preview), where the container says
   * so rather than swallowing the call.
   */
  readonly openApp?: (appId: string, recordId: string | null) => void;
  /**
   * Back to the page before, and whether there is one (2026-09-23) — the
   * host's history, as `openApp` is the host's navigating. Absent: a host
   * with no history; the back arrow then stays greyed out.
   */
  readonly goBack?: () => void;
  readonly canGoBack?: () => boolean;
  /** Read a page definition from the client's page snapshot. */
  getPage(path: string): PageDef | null;
  listPagePaths(): string[];
  /**
   * Evaluate a dynamic-prop expression (datasource posture, reads only).
   * Async: the expression may name a GET activity, which the server answers.
   */
  evaluateExpression(source: string, pageCtx: PageContext): Promise<unknown>;
  /** Run a callback script with the payload as the `callbackData` root. */
  runCallback(
    source: string,
    callbackData: CallbackPayload,
    pageCtx: PageContext,
    handlers: PageServiceHandlers,
  ): void;
  validateExpression(source: string): Diagnostic[];
  /** validateExpression with `records` banned too — what flags a prop that
   *  reads records directly rather than naming a GET. */
  validateExpressionWithoutRecords(source: string): Diagnostic[];
  validateCallback(source: string): Diagnostic[];
  /** An expression the server works out (`server-data`). */
  validateServerExpression(source: string): Diagnostic[];
  /** Whether the model has this activity, in use or not. */
  hasActivity(activityId: string): boolean;
  validatePage(def: PageDef): PageFinding[];
  /** validatePage + console reporting, the save-time voice. */
  reportPageFindings(pagePath: string, def: PageDef): PageFinding[];
}

export function createPageRuntime(
  { client, openApp, goBack, canGoBack, captchaSiteKey }: {
    client: FluxusClient;
    /** The Turnstile site key a visitor's form shows (PUBLIC_ACCESS §8.5). */
    captchaSiteKey?: string | null;
    openApp?: (appId: string, recordId: string | null) => void;
    goBack?: () => void;
    canGoBack?: () => boolean;
  },
): PageRuntime {
  const store = client.adapter;
  const config = client.model;
  // Every script a page runs reads dates in the operation's zone, as the
  // server does (OPERATION_TIME_ZONE §2.2).
  const { timeZone } = client;

  // The page's door to a GET activity (DATA_THROUGH_ACTIVITIES step 2): the
  // page names the activity, the model answers. Since step 3 the page's own
  // record rides along as the anchor — where the server lands the read's light
  // entry — so a page that is about something logs what it asked, and a pure
  // view still reads, untraced. The gate's warnings have nowhere to go on a
  // read, so they go to the console rather than being dropped silently.
  const query: PageQueryFn = async (activityId, params, recordId) => {
    const result = await client.query({ activityId, attributes: params, recordId });
    for (const warning of result.warnings) console.warn(`[invoke ${activityId}] ${warning}`);
    return result.data;
  };

  // The first record type whose workflow lists the activity. A shared one has
  // several, so a caller that runs it on a record takes the type from that
  // record instead (ComponentContainer). Failing that, an app's own activity:
  // the model sends it in its app's list, a workflow no record type points to.
  const findActivity = (activityId: string): FoundActivity | null => {
    const typed = new Set<string>();
    for (const rt of store.listRecordTypes()) {
      const typeDef = store.getRecordTypeDef(rt.id);
      typed.add(typeDef.workflow.id);
      const activity = typeDef.workflow.activities.find((a) => a.id === activityId);
      if (activity) return { activity, typeDef };
    }
    for (const wf of store.listWorkflows()) {
      if (typed.has(wf.id)) continue;
      const activity = wf.activities.find((a) => a.id === activityId);
      if (activity) return { activity, typeDef: null };
    }
    return null;
  };

  const findRecordType = (typeId: string): (RecordTypeDef & { workflow: WorkflowDef }) | null => {
    if (!store.listRecordTypes().some((rt) => rt.id === typeId)) return null;
    return store.getRecordTypeDef(typeId);
  };

  // The capture form's door to the same model: the page's GET query, the
  // client's upload service, and label resolution off the snapshot (which on a
  // page is empty, so a reference shows its raw id — honest, and what the
  // page's own form showed before).
  // A visitor's client (PUBLIC_ACCESS §8): the code first, files after it.
  const visitor = client.visitor ? createPublicAccess(client, captchaSiteKey ?? null) : null;
  const captureHost: CaptureHost = {
    evaluate: (source, script) => evaluateCapture(store, config, source, script, timeZone),
    timeZone,
    query,
    uploads: visitor ? visitor.uploads : client.uploads,
    ...(visitor ? { publicAccess: visitor.host } : {}),
    resolveDisplayLabel: (fkRecordType, fkDisplayField, rawId) =>
      store.resolveDisplayLabel(fkRecordType, fkDisplayField, rawId),
    resolveAttributeDisplayField: (typeId, attrKey) => store.resolveAttributeDisplayField(typeId, attrKey),
    resolveAttributeTarget: (typeId, attrKey) => store.resolveAttributeTarget(typeId, attrKey),
  };

  const runtime: PageRuntime = {
    client,
    store,
    model: config,
    captureHost,
    openApp,
    goBack,
    canGoBack,
    findActivity,
    findRecordType,
    getPage: (path) => (client.pages.get(path) as PageDef | undefined) ?? null,
    listPagePaths: () => [...client.pages.keys()].sort(),
    evaluateExpression: (source, pageCtx) => evaluatePageExpression(store, config, source, pageCtx, query, timeZone),
    runCallback: (source, callbackData, pageCtx, handlers) =>
      runPageCallback(store, config, source, callbackData, pageCtx, handlers, timeZone),
    validateExpression: (source) => validatePageExpression(config, source),
    validateExpressionWithoutRecords: (source) => validatePageExpressionWithoutRecords(config, source),
    validateCallback: (source) => validatePageCallback(config, source),
    validateServerExpression: (source) => validateServerExpression(config, source),
    hasActivity: (activityId) => store.listActivities().some((a) => a.id === activityId),
    validatePage: (def) => validatePage(runtime, def),
    reportPageFindings: (pagePath, def) => reportPageFindings(runtime, pagePath, def),
  };
  return runtime;
}
