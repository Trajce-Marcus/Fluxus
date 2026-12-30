// The real assistant on the made-up library (docs/AI_ASSISTANT.md §8): run when
// its instructions or the Claude model change. Costs about 40 cents a run; no
// database is read. What it should find is test/assistant-library/planted.md.
//
//   npx tsx --env-file=.env scripts/try-assistant.ts ["a question instead of the review"]

import fs from 'node:fs';
import { AssistantChat } from '../../client/src/assistantChat';
import { ASSISTANT_EFFORT, ASSISTANT_MODEL, claudeAssistant, type AssistantModel } from '../src/assistant/claude';

delete process.env.DATABASE_URL; // the database below is in memory
const { createDb } = await import('../src/db/client');
const { ensureOrg, ensureSolution } = await import('../src/host');
const { appRouter } = await import('../src/router');

const claude = claudeAssistant();
if (!claude) throw new Error('FLUXUS_ANTHROPIC_API_KEY is not set');
const { model, apps } = JSON.parse(fs.readFileSync(new URL('../test/assistant-library/model-with-apps.json', import.meta.url), 'utf8'));

// US$ per million tokens, Claude Opus 5.6: written for an hour at twice the input price.
const PRICE = { input: 4, output: 20, write: 8, read: 0.2 };
const measured: AssistantModel = {
  async ask(messages) {
    const began = Date.now();
    const reply = await claude.ask(messages);
    const { input_tokens: input, output_tokens: output, cache_creation_input_tokens: write, cache_read_input_tokens: read } = reply.usage;
    const cost = (input * PRICE.input + output * PRICE.output + (write ?? 0) * PRICE.write + (read ?? 0) * PRICE.read) / 1e6;
    console.error(`${ASSISTANT_MODEL} ${ASSISTANT_EFFORT}: ${Math.round((Date.now() - began) / 1000)} s, in ${input} + ${write} written + ${read} read, out ${output}, about US$${cost.toFixed(2)}`);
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
