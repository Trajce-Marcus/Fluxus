import type {
  LayoutDefinition,
  PageDef,
  PageComponentEntry,
  ContextKeyDef,
  ContextKeyType,
  PageRecordDef,
  SlotConfig,
} from '@fluxus/page-runtime';
import { PUBLIC_ROLE } from '@fluxus/engine';
import { sdmClient, pageRuntime } from '../../sdm-runtime/engine';
import { shellStore } from '../shell/store';

/** The client's page snapshot is mutated in place, so a write is invisible to
 *  React on its own. Every page write ends here. */
function bumpPagesVersion(): void {
  shellStore.set((prev) => ({ ...prev, pagesVersion: prev.pagesVersion + 1 }));
}

// Pages live on @fluxus/server (config pipeline; no localStorage, hard
// cutover like stage 2). The client snapshots the scope's page set at
// connect, so reads here stay synchronous; writes update the snapshot and
// round-trip in the background — a failed write logs loudly, same posture
// as validatePage findings. Everything renders after initSdmRuntime()
// resolves, so sdmClient is always assigned by the time these run.
//
// The page-def types and validatePage moved to @fluxus/page-runtime at the
// extraction; this module keeps the Console-side write path (save/delete)
// and re-exports the types for the editor's existing import paths.

export type { PageDef, PageComponentEntry, ContextKeyDef, ContextKeyType, PageRecordDef, SlotConfig };

// ── Persistence functions ─────────────────────────────────────────────────────

/**
 * Persist + validate: every save runs validatePage and reports findings to
 * the console — the page-file counterpart of the engine's config-save-time
 * check (DSL_SPEC §9). Findings never block the save; a page mid-edit is
 * allowed to be broken, loudly.
 */
export function savePage(path: string, def: PageDef): void {
  sdmClient.savePage(path, def).catch((err) => {
    console.error(`savePage('${path}') failed to persist to the server`, err);
  });
  pageRuntime.reportPageFindings(path, def);
  bumpPagesVersion();
}

export function loadPage(path: string): PageDef | null {
  return pageRuntime.getPage(path);
}

export function savePageLayout(path: string, layout: LayoutDefinition): void {
  const existing = loadPage(path) ?? {};
  savePage(path, { ...existing, layout });
}

export function loadPageLayout(path: string): LayoutDefinition | null {
  return loadPage(path)?.layout ?? null;
}

export function loadPageComponents(path: string): PageComponentEntry[] {
  return loadPage(path)?.componentDependencies ?? [];
}

export function savePageComponents(path: string, components: PageComponentEntry[]): void {
  const existing = loadPage(path) ?? {};
  savePage(path, { ...existing, componentDependencies: components });
}

export function loadContextSchema(path: string): ContextKeyDef[] {
  return loadPage(path)?.contextSchema ?? [];
}

export function saveContextSchema(path: string, schema: ContextKeyDef[]): void {
  const existing = loadPage(path) ?? {};
  savePage(path, { ...existing, contextSchema: schema });
}

export function loadSlotConfigs(path: string): Record<string, SlotConfig | null> {
  return loadPage(path)?.slotConfigs ?? {};
}

export function saveSlotConfigs(path: string, slotConfigs: Record<string, SlotConfig | null>): void {
  const existing = loadPage(path) ?? {};
  savePage(path, { ...existing, slotConfigs });
}

/**
 * The record the page is about (DATA_THROUGH_ACTIVITIES step 3): which record
 * type, its record's id coming in the URL. Absent ⇒ a pure view. Stored absent
 * rather than as a half-filled object.
 */
export function loadPageRecord(path: string): PageRecordDef | null {
  return loadPage(path)?.record ?? null;
}

export function savePageRecord(path: string, record: PageRecordDef | null): void {
  const existing = loadPage(path) ?? {};
  savePage(path, { ...existing, record: record ?? undefined });
}

/**
 * The page's list (APPS_AND_INSTANCES §2.2): the workflow its apps offer and
 * run from. Absent ⇒ none, and the page offers nothing. Stored absent rather
 * than empty, like the page record.
 */
export function loadPageWorkflow(path: string): string | null {
  return loadPage(path)?.workflowId ?? null;
}

export function savePageWorkflow(path: string, workflowId: string | null): void {
  const existing = loadPage(path) ?? {};
  savePage(path, { ...existing, workflowId: workflowId ?? undefined });
}

/**
 * *Start as it opens* (BOOKING §8.6): the activity the server starts each time
 * an app of the page is opened, if its conditions hold. None is stored absent.
 */
export function loadPageOpening(path: string): string | null {
  return loadPage(path)?.openingActivityId ?? null;
}

export function savePageOpening(path: string, activityId: string | null): void {
  const existing = loadPage(path) ?? {};
  savePage(path, { ...existing, openingActivityId: activityId ?? undefined });
}

/** The activities a page may start as it opens: on its list, in no record
 *  type's workflow, not a GET, and asking for nothing. */
export function openingCandidates(workflowId: string | null): { id: string; name: string }[] {
  if (!workflowId) return [];
  const { workflows, recordTypes, activities } = sdmClient.model;
  const refs = (id: string) => workflows.find((w) => w.id === id)?.activities.map((u) => u.activity_ref) ?? [];
  const typed = new Set(recordTypes.flatMap((rt) => refs(rt.workflow_ref)));
  const listed = new Set(refs(workflowId));
  return activities.filter((a) => listed.has(a.id) && !typed.has(a.id) && a.record_map !== 'GET' && !a.attributes.some((u) => 'attribute_ref' in u));
}

/**
 * The page's example definition (APPS_AND_INSTANCES §3.1): JSON text the
 * preview runs with as `context.app.definition`, and a new app starts with.
 * Blank is stored absent.
 */
export function loadPageExample(path: string): string {
  return loadPage(path)?.exampleDefinition ?? '';
}

export function savePageExample(path: string, example: string): void {
  const existing = loadPage(path) ?? {};
  savePage(path, { ...existing, exampleDefinition: example.trim() === '' ? undefined : example });
}

/** What a page's default roles may be: the roles the solution declares, and
 *  the built-in Public user (PUBLIC_ACCESS §6.1). */
export function solutionRoles(): { id: string; name: string }[] {
  const declared = (sdmClient.model as { access?: { roles?: { id: string; name: string }[] } }).access?.roles ?? [];
  return [...declared, PUBLIC_ROLE];
}

/**
 * The page's default roles (APPS_AND_INSTANCES §3.3): the roles a new app made
 * from it starts with. Saving drops any id the solution no longer declares —
 * it has no checkbox to untick. None is stored absent.
 */
export function loadPageRoles(path: string): string[] {
  return loadPage(path)?.roleIds ?? [];
}

export function savePageRoles(path: string, roleIds: string[]): void {
  const declared = new Set(solutionRoles().map((r) => r.id));
  const kept = roleIds.filter((r) => declared.has(r));
  const existing = loadPage(path) ?? {};
  savePage(path, { ...existing, roleIds: kept.length > 0 ? kept : undefined });
}

/** The workflows a page's list may be — those no record type points to. */
export function pageListCandidates(): { id: string; name: string }[] {
  const config = sdmClient.model as { workflows?: { id: string; name: string }[]; recordTypes?: { workflow_ref: string }[] };
  const typed = new Set((config.recordTypes ?? []).map((rt) => rt.workflow_ref));
  return (config.workflows ?? []).filter((w) => !typed.has(w.id));
}

/**
 * Make the page a list of its own — an empty workflow, `wf_app_<path>`,
 * numbered when that is taken — and answer its id. Saved at once, and added to
 * the model this Console holds, so the page and the Workflows editor see it.
 */
export async function createPageList(path: string): Promise<string> {
  const workflows = sdmClient.model.workflows;
  const base = `wf_app_${path.replace(/[^A-Za-z0-9_]/g, '_')}`;
  let id = base;
  for (let n = 2; workflows.some((w) => w.id === id); n++) id = `${base}_${n}`;
  const def = { id, name: path.split('/').pop() || path, description: '', activities: [] };
  await sdmClient.putWorkflow(def);
  workflows.push(def);
  return id;
}

/** The GETs a page's record GET may be — those on the page's list and in its
 *  record type's workflow (PAGE_RECORD_DATA §3). Publishing checks the rest. */
export function recordGetCandidates(workflowId: string | null, typeId: string | null): { id: string; name: string }[] {
  if (!workflowId || !typeId) return [];
  const config = sdmClient.model as {
    workflows?: { id: string; activities: { activity_ref: string }[] }[];
    activities?: { id: string; name: string; record_map?: string }[];
    recordTypes?: { id: string; workflow_ref: string }[];
  };
  const refs = (id: string | undefined) => new Set(config.workflows?.find((w) => w.id === id)?.activities.map((u) => u.activity_ref) ?? []);
  const listed = refs(workflowId);
  const typed = refs(config.recordTypes?.find((rt) => rt.id === typeId)?.workflow_ref);
  return (config.activities ?? []).filter((a) => a.record_map === 'GET' && listed.has(a.id) && typed.has(a.id));
}

/** The record types a page may be about — every type in the solution's model. */
export function solutionRecordTypes(): { id: string; name: string }[] {
  return (sdmClient.model as { recordTypes?: { id: string; name: string }[] }).recordTypes ?? [];
}

export function listPagePaths(): string[] {
  return pageRuntime.listPagePaths();
}

export function deletePage(path: string): void {
  sdmClient.deletePage(path).catch((err) => {
    console.error(`deletePage('${path}') failed to persist to the server`, err);
  });
  bumpPagesVersion();
}

export function pageExists(path: string): boolean {
  return sdmClient.pages.has(path);
}
