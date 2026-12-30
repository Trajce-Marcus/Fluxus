// The real assistant on the made-up library (docs/AI_ASSISTANT.md §8): run when
// its instructions or the Claude model change. Costs about 25 cents a run, outside
// the daily limit; no database is read. What it should find is test/assistant-library/planted.md.
//
//   npx tsx --env-file=.env scripts/try-assistant.ts [--out model.json] ["what to say instead" "and then" ...]
//
// A change it proposes is checked and approved, so what is said next follows it.

import fs from 'node:fs';
import { createWorkflowReading, itemChanges, withItemChanges, type ItemChange, type ModelChanges, type SolutionModel } from '@fluxus/engine';
import { AssistantChat } from '../../client/src/assistantChat';
import { ASSISTANT_EFFORT, ASSISTANT_MODEL, claudeAssistant, type AssistantModel } from '../src/assistant/claude';
import { costOf, tokensOf } from '../src/assistant/spending';

delete process.env.DATABASE_URL; // the database below is in memory
const { createDb } = await import('../src/db/client');
const { ensureOrg, ensureSolution, getSolutionModel, putModel } = await import('../src/host');
const { appRouter } = await import('../src/router');

const claude = claudeAssistant();
if (!claude) throw new Error('FLUXUS_ANTHROPIC_API_KEY is not set');
const { model: library, apps } = JSON.parse(fs.readFileSync(new URL('../test/assistant-library/model-with-apps.json', import.meta.url), 'utf8'));

const measured: AssistantModel = {
  async ask(messages, tell) {
    const began = Date.now();
    const reply = await claude.ask(messages, tell);
    const tokens = tokensOf(reply);
    console.error(`${ASSISTANT_MODEL} ${ASSISTANT_EFFORT}: ${Math.round((Date.now() - began) / 1000)} s, ${JSON.stringify(tokens)}, about US$${costOf(tokens).toFixed(2)}`);
    return reply;
  },
};

const SOLUTION = 'city/library';
const db = await createDb();
await ensureOrg(db, 'default', 'City');
await ensureSolution(db, SOLUTION, 'Library');
await putModel(db, SOLUTION, library);
const caller = appRouter.createCaller({ db, assistant: measured });
const chat = new AssistantChat((input) => caller.assistant.ask({ solutionId: SOLUTION, ...input }));
const pages = apps.map((a: { page: string; activity_list: string }) => ({ pageId: a.page, workflowId: a.activity_list }));
const operationApps = apps.map((a: { name: string; page: string; roles: string[] }) => ({ name: a.name, pageId: a.page, roleIds: a.roles }));
const checksOf = (model: SolutionModel) => {
  const reading = createWorkflowReading({ model, pageLists: pages, apps: operationApps.map((a: { name: string; pageId: string; roleIds: string[] }) => ({ id: a.pageId, label: a.name, ...a })) as never });
  return [...new Set(model.workflows.flatMap((w) => reading.summary(w.id).checks.map((c) => `${c.activityId}: ${c.message}`)))];
};

const args = process.argv.slice(2);
const out = args[0] === '--out' ? args.splice(0, 2)[1] : null;
for (const words of args.length > 0 ? args : ['Review the Loans workflow.']) {
  const model = await getSolutionModel(db, SOLUTION);
  const change = (changes: ItemChange[], note: string | null) => caller.model.change({ solutionId: SOLUTION, changes: changes as never, note });
  let changes: ItemChange[] = [];
  let toldProblems = false;
  const began = Date.now();
  const at = () => `${((Date.now() - began) / 1000).toFixed(1)} s`;
  let written = false;
  console.log(`\n> ${words}\n`);
  const turn = await chat.send(words, { model, pages, templates: [], operation: { name: 'City Library', apps: operationApps } }, 'the workflow "Loans" (wf_loans); operation "City Library"', {
    onProgress: (p) => {
      if (p.type === 'doing') console.error(at(), p.doing);
      else if (!written) { written = true; console.error(at(), 'the answer begins'); }
    },
    // As the Console does (checkProposal.ts), without the pages: the library has none.
    check: async (proposal) => {
      written = false;
      changes = itemChanges(model, proposal as unknown as ModelChanges);
      try {
        await change(changes, null);
      } catch (err) {
        console.error(at(), 'REFUSED', (err as Error).message);
        return `Not shown to the person. Correct this, and propose the change again in full.\n${(err as Error).message}`;
      }
      const had = checksOf(model);
      const added = checksOf(withItemChanges(model, changes)).filter((c) => !had.includes(c));
      if (added.length > 0) console.error(at(), 'ADDS PROBLEMS', added);
      if (added.length === 0 || toldProblems) return null;
      toldProblems = true;
      return `It can be saved, but it adds these problems:\n${added.join('\n')}\nCorrect them and propose the change again in full.`;
    },
  });
  if (turn.text) console.log(turn.text);
  if (turn.review) console.log(JSON.stringify(turn.review, null, 2));
  if (turn.proposal) {
    const { put: _put, delete: _delete, call: _call, ...said } = turn.proposal;
    console.log(JSON.stringify(said, null, 2));
    for (const c of changes) console.log(!c.before ? 'new    ' : !c.after ? 'deleted' : 'changed', c.collection, (c.after ?? c.before as { id?: string; key?: string })!['id' as never] ?? (c.after as { key?: string }).key);
    await change(changes, turn.proposal.understood); // approved, in memory
    chat.note('They approved the change, and it is saved.');
  }
}
if (out) fs.writeFileSync(out, JSON.stringify(await getSolutionModel(db, SOLUTION), null, 1));
process.exit(0);
