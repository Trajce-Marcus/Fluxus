// The real save check: putModel on an in-memory PGlite database. usage, from packages/server: npx tsx test/assistant-library/check.mts <model.json> [proposal.json]
import fs from 'node:fs';
if (process.env.DATABASE_URL) throw new Error('refusing: DATABASE_URL is set');
const R = new URL('../../..', import.meta.url).pathname;
const { createDb } = await import(`${R}server/src/db/client.ts`);
const { ensureOrg, ensureSolution, putModel } = await import(`${R}server/src/host.ts`);
const { createEngine, MemoryAdapter, createWorkflowReading } = await import(`${R}engine/src/index.ts`);
const raw = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const model = raw.model ?? raw;
const name: any = { attributes: 'key' };
if (process.argv[3]) {
  const p = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  const list = (c: string) => (c === 'roles' ? model.access.roles : (model[c] ??= []));
  for (const [c, items] of Object.entries(p.put ?? {})) for (const it of items as any[]) {
    const k = name[c] ?? 'id', l = list(c), i = l.findIndex((x: any) => x[k] === it[k]);
    console.log(i < 0 ? '  new    ' : '  replace', c, it[k]); if (i < 0) l.push(it); else l[i] = it;
  }
  for (const [c, ids] of Object.entries(p.delete ?? {})) for (const id of ids as string[]) {
    const k = name[c] ?? 'id', l = list(c), i = l.findIndex((x: any) => x[k] === id); console.log('  delete ', c, id); if (i >= 0) l.splice(i, 1);
  }
  fs.writeFileSync(process.argv[3].replace('.json', '.applied.json'), JSON.stringify(model, null, 1));
}
const db = await createDb();
await ensureOrg(db, 'default', 'Trial'); await ensureSolution(db, 'trial/library', 'Library');
try { await putModel(db, 'trial/library', model); console.log('SAVE CHECK: passes'); }
catch (e: any) { console.log('SAVE CHECK: refused\n' + e.message); process.exit(0); }
try {
  const apps = (raw.apps ?? []).map((a: any, i: number) => ({ id: 'a' + i, label: a.name, pageId: a.page, roleIds: a.roles }));
  const r = createWorkflowReading({ model, pageLists: (raw.apps ?? []).map((a: any) => ({ pageId: a.page, workflowId: a.activity_list })), apps });
  for (const w of model.workflows) { const s = r.summary(w.id); console.log('viewer', w.id, JSON.stringify(s.checks), s.checksSkippedFor.length ? 'skipped ' + s.checksSkippedFor : ''); }
} catch (e: any) { console.log('viewer:', e.message); }
process.exit(0);
