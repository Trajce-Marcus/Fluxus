// The real assistant on the made-up library (docs/AI_ASSISTANT.md §8): run when
// its instructions or the Claude model change. Costs about 25 cents a run, outside
// the daily limit; no database is read. What it should find is test/assistant-library/planted.md.
//
//   npx tsx --env-file=.env scripts/try-assistant.ts ["a question instead of the review"]

import fs from 'node:fs';
import { AssistantChat } from '../../client/src/assistantChat';
import { ASSISTANT_EFFORT, ASSISTANT_MODEL, claudeAssistant, type AssistantModel } from '../src/assistant/claude';
import { costOf, tokensOf } from '../src/assistant/spending';

delete process.env.DATABASE_URL; // the database below is in memory
const { createDb } = await import('../src/db/client');
const { ensureOrg, ensureSolution } = await import('../src/host');
const { appRouter } = await import('../src/router');

const claude = claudeAssistant();
if (!claude) throw new Error('FLUXUS_ANTHROPIC_API_KEY is not set');
const { model, apps } = JSON.parse(fs.readFileSync(new URL('../test/assistant-library/model-with-apps.json', import.meta.url), 'utf8'));

const measured: AssistantModel = {
  async ask(messages) {
    const began = Date.now();
    const reply = await claude.ask(messages);
    const tokens = tokensOf(reply);
    console.error(`${ASSISTANT_MODEL} ${ASSISTANT_EFFORT}: ${Math.round((Date.now() - began) / 1000)} s, ${JSON.stringify(tokens)}, about US$${costOf(tokens).toFixed(2)}`);
    return reply;
  },
};

const db = await createDb();
await ensureOrg(db, 'default', 'City');
await ensureSolution(db, 'city/library', 'Library');
const caller = appRouter.createCaller({ db, assistant: measured });
const chat = new AssistantChat((input) => caller.assistant.ask({ solutionId: 'city/library', ...input }));
const turn = await chat.send(process.argv[2] ?? 'Review the Loans workflow.', {
  model,
  pages: apps.map((a: { page: string; activity_list: string }) => ({ pageId: a.page, workflowId: a.activity_list })),
  operation: { name: 'City Library', apps: apps.map((a: { name: string; page: string; roles: string[] }) => ({ name: a.name, pageId: a.page, roleIds: a.roles })) },
}, 'the workflow "Loans" (wf_loans); operation "City Library"');
if (turn.text) console.log(turn.text);
if (turn.review) console.log(JSON.stringify(turn.review, null, 2));
process.exit(0);
