// PAGE_RECORD_DATA step 4 — a one-off script. Run it AFTER the code where a
// page's record comes from its record GET (step 3): until it has run, every
// page with a Page Record has its id only.
//
//   npx tsx scripts/page-record-gets.ts            # prints what it would do; writes nothing
//   npx tsx scripts/page-record-gets.ts --apply    # writes it
//
// For every page with a Page Record and no record GET, in every solution:
//
// - **a record GET** returning exactly what the page reads of its record —
//   every `context.record.<field…>` in the page, and every
//   `context.page.record.<field…>` in the forms of the activities on its list.
//   A reference read through (`context.record.quote.quoted_amount`) becomes a
//   nested object carrying the referenced record's `id` and the fields read
//   (`quote: { id: …, quoted_amount: … }`); any other field read through (a
//   geopoint's `lat`) is returned whole;
// - **the GET added** to the activity pool, the page's record type's workflow
//   and the page's list, and named as the page's record GET;
// - **a field the record type does not have** (a list activity's form reading
//   `context.page.record.project_id` on a page whose record has none) left
//   out: it always read null, and the model refuses a GET naming it;
// - **a reference read whole and also read through** (`context.record.quote`
//   handed to a component as an id) rewritten in the page to read the id
//   (`context.record.quote.id`), since it is now an object. One in an
//   activity's form is listed, not rewritten;
// - **the page republished**: a new version made from the latest published
//   definition, and its draft rewritten the same way.
//
// Everything comes from what the database holds — no solution content lives
// in this script. A page with a record GET already is skipped, so a second run
// does nothing. A page reading nothing of its record but its id needs no GET
// and is skipped too.

import { fileURLToPath } from 'node:url';
import { and, eq, sql } from 'drizzle-orm';
import { parseExpression } from '@fluxus/dsl';
import type { ActivityRawDef, SolutionModel, WorkflowRawDef } from '@fluxus/engine';
import { createDb, closeDb, type Db } from '../src/db/client';
import { getSolutionModel, listPublishedPages, modelCollections, putModelEntity, putPage } from '../src/host';
import { pageVersions, pages, solutions } from '../src/db/schema';

interface StoredPage {
  workflowId?: string;
  record?: { type?: string; recordGetActivityId?: string };
  [key: string]: unknown;
}

/** What a page reads of its record, as a tree of field keys. */
interface Node { whole: boolean; children: Map<string, Node> }
const node = (): Node => ({ whole: false, children: new Map() });

const PAGE_READ = /context\.record((?:\.[A-Za-z_]\w*)*)(?!\w)/g;
const FORM_READ = /context\.page\.record((?:\.[A-Za-z_]\w*)*)(?!\w)/g;

function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
  return out;
}

function addPath(root: Node, segs: string[]): void {
  let at = root;
  for (const seg of segs) {
    if (!at.children.has(seg)) at.children.set(seg, node());
    at = at.children.get(seg)!;
  }
  at.whole = true;
}

function readsIn(texts: string[], pattern: RegExp, root: Node): void {
  for (const text of texts) {
    for (const m of text.matchAll(pattern)) {
      const segs = m[1].split('.').filter(Boolean);
      if (segs.length === 0 || (segs.length === 1 && segs[0] === 'id')) continue; // the id the platform adds
      addPath(root, segs);
    }
  }
}

/**
 * The record GET's `returns`, and the paths that became objects — references
 * read through, whose whole reads must now say `.id`.
 */
function buildReturns(root: Node, model: SolutionModel, typeId: string): { returns: string; objects: string[][]; dropped: string[] } {
  const objects: string[][] = [];
  const dropped: string[] = [];
  const build = (n: Node, expr: string, type: string | undefined, path: string[], indent: string): string => {
    const fields = model.recordTypes.find((rt) => rt.id === type)?.custom_fields ?? [];
    const lines: string[] = [];
    for (const [key, child] of [...n.children.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (key === 'id' && path.length > 0) continue; // the nested object's own id, added below
      const field = fields.find((f) => f.key === key);
      // A field the type does not have always read null; the model refuses a
      // GET naming one, so it is left out and still reads null.
      if (!field) { dropped.push([...path, key].join('.')); continue; }
      const at = `${expr}.${key}`;
      if (child.children.size > 0 && field?.type === 'fk_ref' && field.fk_record_type) {
        objects.push([...path, key]);
        const inner = build(child, at, field.fk_record_type, [...path, key], `${indent}  `);
        lines.push(`${indent}  ${key}: {\n${indent}    id: ${at},\n${inner}\n${indent}  }`);
      } else {
        lines.push(`${indent}  ${key}: ${at}`);
      }
    }
    return lines.join(',\n');
  };
  return { returns: `{\n${build(root, 'context.record', typeId, [], '')}\n}`, objects, dropped };
}

/** A whole read of `path` — not followed by a member — now reads its id. */
function wholeRead(path: string[], prefix = 'context\\.record'): RegExp {
  return new RegExp(`${prefix}\\.${path.join('\\.')}(?![\\w.]|\\s*\\.\\s*\\w)`, 'g');
}

function rewriteDef(def: StoredPage, objects: string[][], getId: string): StoredPage {
  let text = JSON.stringify(def);
  for (const path of objects) text = text.replace(wholeRead(path), `context.record.${path.join('.')}.id`);
  const out = JSON.parse(text) as StoredPage;
  return { ...out, record: { ...out.record, recordGetActivityId: getId } };
}

interface PagePlan {
  solutionId: string;
  path: string;
  typeId: string;
  listId: string;
  get: ActivityRawDef;
  objects: string[][];
  /** Fields read that the type does not have — left out, still null. */
  dropped: string[];
  /** The objects some page string reads whole — rewritten to `.id`. */
  rewritten: string[][];
  published: { version: number; def: StoredPage } | null;
  draft: StoredPage | null;
}

async function plan(db: Db): Promise<{ plans: PagePlan[]; unresolved: string[] }> {
  const plans: PagePlan[] = [];
  const unresolved: string[] = [];
  const ids = (await db.select({ id: solutions.id }).from(solutions)).map((r) => r.id).sort();
  for (const solutionId of ids) {
    const model = await getSolutionModel(db, solutionId);
    const published = await listPublishedPages(db, solutionId);
    const drafts = await db.select({ path: pages.path, def: pages.def }).from(pages).where(eq(pages.solutionId, solutionId));
    const latest = await db
      .select({ path: pageVersions.path, version: sql<number>`max(${pageVersions.version})` })
      .from(pageVersions).where(eq(pageVersions.solutionId, solutionId)).groupBy(pageVersions.path);
    const versionOf = new Map(latest.map((r) => [r.path, Number(r.version)]));
    const paths = [...new Set([...published.map((p) => p.path), ...drafts.map((d) => d.path)])].sort();

    for (const path of paths) {
      const pub = published.find((p) => p.path === path)?.def as StoredPage | undefined;
      const draft = drafts.find((d) => d.path === path)?.def as StoredPage | undefined;
      const needs = (d: StoredPage | undefined): d is StoredPage => !!d?.record?.type && !d.record.recordGetActivityId;
      if (!needs(pub) && !needs(draft)) continue;
      const defs = [pub, draft].filter(needs);
      const typeId = defs[0].record!.type!;
      const listId = defs[0].workflowId;
      if (defs.some((d) => d.record!.type !== typeId || d.workflowId !== listId)) {
        unresolved.push(`${solutionId} · ${path}: its draft and published version differ in record type or list — give it a record GET by hand`);
        continue;
      }

      // What the page reads, and what the forms of its list's activities read of it.
      const root = node();
      readsIn(defs.flatMap((d) => strings(d)), PAGE_READ, root);
      const list = listId ? model.workflows.find((w) => w.id === listId) : undefined;
      const formTexts: string[] = [];
      for (const ref of list?.activities ?? []) {
        const act = model.activities.find((a) => a.id === ref.activity_ref);
        for (const usage of act?.attributes ?? []) {
          if (!('attribute_ref' in usage)) continue;
          const pool = model.attributes.find((a) => a.key === usage.attribute_ref);
          formTexts.push(...strings({ pool, usage }));
        }
      }
      readsIn(formTexts, FORM_READ, root);
      if (root.children.size === 0) continue; // its id only: no record GET needed

      if (!listId || !list) {
        unresolved.push(`${solutionId} · ${path}: it reads its record but has no list to put a record GET on — give it one by hand`);
        continue;
      }
      const type = model.recordTypes.find((rt) => rt.id === typeId);
      if (!type || !model.workflows.some((w) => w.id === type.workflow_ref)) {
        unresolved.push(`${solutionId} · ${path}: its record type ${typeId} or its workflow is missing — give it a record GET by hand`);
        continue;
      }

      const { returns, objects, dropped } = buildReturns(root, model, typeId);
      try {
        parseExpression(returns);
      } catch (err) {
        unresolved.push(`${solutionId} · ${path}: the record GET built for it does not parse (${(err as Error).message}) — give it one by hand`);
        continue;
      }
      const rewritten = objects.filter((o) => defs.some((d) => wholeRead(o).test(JSON.stringify(d))));
      for (const obj of objects) {
        if (formTexts.some((t) => wholeRead(obj, 'context\\.page\\.record').test(t))) {
          unresolved.push(`${solutionId} · ${path}: an activity's form reads context.page.record.${obj.join('.')} whole, now an object — make it read .id by hand`);
        }
      }
      const slug = path.replace(/^pages\//, '').replace(/[^A-Za-z0-9]+/g, '_').toLowerCase();
      const getId = `act_get_${slug}_page`;
      const name = `Get ${slug.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')} Page`;
      const description = `What the ${path} page shows of its record (PAGE_RECORD_DATA step 4).`;
      const existing = model.activities.find((a) => a.id === getId);
      // One this script wrote before (same description) is rewritten.
      if (existing && existing.description !== description && (existing.record_map !== 'GET' || (existing as { returns?: string }).returns !== returns)) {
        unresolved.push(`${solutionId} · ${path}: an activity '${getId}' exists already and is not this record GET — give it one by hand`);
        continue;
      }
      plans.push({
        solutionId, path, typeId, listId, objects, rewritten, dropped,
        get: {
          id: getId, name, description,
          record_map: 'GET', attributes: [], before_hook: null, after_hook: null, returns,
        } as ActivityRawDef,
        published: needs(pub) ? { version: versionOf.get(path) ?? 0, def: rewriteDef(pub, objects, getId) } : null,
        draft: needs(draft) ? rewriteDef(draft, objects, getId) : null,
      });
    }
  }
  return { plans, unresolved };
}

async function withActivity(db: Db, solutionId: string, workflowId: string, activityId: string): Promise<boolean> {
  const model = await getSolutionModel(db, solutionId);
  const wf = model.workflows.find((w) => w.id === workflowId) as WorkflowRawDef | undefined;
  if (!wf || wf.activities.some((u) => u.activity_ref === activityId)) return false;
  await putModelEntity(db, solutionId, modelCollections.workflows, { ...wf, activities: [...wf.activities, { activity_ref: activityId }] }, undefined, 'migration');
  return true;
}

async function apply(db: Db, p: PagePlan): Promise<string[]> {
  const written: string[] = [];
  const model = await getSolutionModel(db, p.solutionId);
  const held = model.activities.find((a) => a.id === p.get.id) as { returns?: string } | undefined;
  if (!held || held.returns !== (p.get as { returns?: string }).returns) {
    await putModelEntity(db, p.solutionId, modelCollections.activities, p.get, undefined, 'migration');
    written.push(`activity ${p.get.id}`);
  }
  const typeFlow = model.recordTypes.find((rt) => rt.id === p.typeId)!.workflow_ref;
  if (await withActivity(db, p.solutionId, typeFlow, p.get.id)) written.push(`added to ${typeFlow}`);
  if (await withActivity(db, p.solutionId, p.listId, p.get.id)) written.push(`added to ${p.listId}`);
  if (p.published) {
    await db.insert(pageVersions).values({
      solutionId: p.solutionId, path: p.path, version: p.published.version + 1, def: p.published.def,
      readme: `Its record comes from its record GET ${p.get.id} (PAGE_RECORD_DATA step 4)`, publishedBy: 'migration',
    });
    written.push(`published v${p.published.version + 1}`);
  }
  if (p.draft) {
    const [row] = await db.select({ def: pages.def }).from(pages).where(and(eq(pages.solutionId, p.solutionId), eq(pages.path, p.path)));
    if (row) { await putPage(db, p.solutionId, p.path, p.draft); written.push('draft'); }
  }
  return written;
}

if (!process.env.DATABASE_URL) {
  try { process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url))); } catch { /* PGlite */ }
}
const applying = process.argv.includes('--apply');
const db = await createDb({ dataDir: process.env.PGLITE_DATA_DIR ?? '.data/fluxus' });
console.log(`database: ${process.env.DATABASE_URL ? 'DATABASE_URL (Neon)' : 'PGlite'} — ${applying ? 'APPLYING' : 'dry run, nothing written'}\n`);

const { plans, unresolved } = await plan(db);
for (const p of plans) {
  console.log(`── ${p.solutionId} · ${p.path}  (${p.typeId}, list ${p.listId})`);
  console.log(`   record GET ${p.get.id} "${p.get.name}" — returns:`);
  console.log((p.get as { returns: string }).returns.split('\n').map((l) => `     ${l}`).join('\n'));
  if (p.dropped.length > 0) console.log(`   left out (not fields of ${p.typeId}, always null): ${p.dropped.join(', ')}`);
  if (p.rewritten.length > 0) console.log(`   whole reads rewritten to read .id: ${p.rewritten.map((o) => `context.record.${o.join('.')}`).join(', ')}`);
  console.log(`   ${p.published ? `published v${p.published.version} → v${p.published.version + 1}` : 'no published version to change'}; ${p.draft ? 'draft rewritten' : 'draft unchanged'}`);
  if (applying) console.log(`   written: ${(await apply(db, p)).join(', ')}`);
}
if (unresolved.length > 0) {
  console.log('\nFor the author, by hand:');
  for (const u of unresolved) console.log(`  - ${u}`);
}
console.log(`\n${plans.length} page(s)${applying ? ' written' : ' to write'}.`);
await closeDb(db);
