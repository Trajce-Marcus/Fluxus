// The AI assistant's panel (docs/AI_ASSISTANT.md §2): the chat beside the
// Workflow viewer. It reviews and answers; it changes nothing.

import { useEffect, useRef, useState } from 'react';
import type { AssistantReview } from '@fluxus/client';
import { sdmClient } from '../../sdm-runtime/engine';
import { useViewer, viewer } from '../workflow-viewer/store';
import { assistant, openWorkflow, useAssistant, type ChatEntry } from './store';

/** Its text as written, with what it put in backticks shown as script. */
function Words({ text }: { text: string }) {
  return <>{text.split(/`([^`]+)`/).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}</>;
}

/** Select an activity in the viewer, in the open workflow if that lists it. */
function goTo(activityId: string): void {
  const { workflows, recordTypes, activities } = sdmClient.model;
  const listing = workflows.filter((w) => w.activities.some((a) => a.activity_ref === activityId));
  const open = openWorkflow()?.id;
  const home = listing.find((w) => w.id === open)
    ?? listing.find((w) => recordTypes.some((t) => t.workflow_ref === w.id)) ?? listing[0];
  if (home) viewer.goTo(home.id, activityId, true, activities.find((a) => a.id === activityId)?.record_map === 'GET');
}

function Review({ review, discuss }: { review: AssistantReview; discuss: (title: string) => void }) {
  const { activities } = sdmClient.model;
  return (
    <>
      <h3>How it works</h3>
      <p><Words text={review.how_it_works} /></p>
      <h3>{review.issues.length === 0 ? 'No issues found' : `Issues (${review.issues.length})`}</h3>
      {review.issues.map((issue, i) => (
        <section key={i} className="as-issue">
          <h4><Words text={issue.title} /></h4>
          <div className="as-where">
            {issue.activity_ids.map((id) => {
              const activity = activities.find((a) => a.id === id);
              return activity && <button key={id} className="as-link" onClick={() => goTo(id)}>{activity.name}</button>;
            })}
            {issue.status && <span>at {issue.status}</span>}
          </div>
          <p><Words text={issue.what_happens} /></p>
          <p><b>Why:</b> <Words text={issue.why} /></p>
          <p><b>Suggested change:</b> <Words text={issue.suggested_change} /></p>
          <button className="panel-btn" onClick={() => discuss(issue.title)}>Discuss</button>
        </section>
      ))}
      {review.questions.length > 0 && <h3>Questions</h3>}
      {review.questions.map((q, i) => <p key={i}><Words text={q} /></p>)}
    </>
  );
}

function Entry({ entry, discuss }: { entry: ChatEntry; discuss: (title: string) => void }) {
  return (
    <div className={`as-entry ${entry.from}`}>
      {entry.text && <p>{entry.from === 'assistant' ? <Words text={entry.text} /> : entry.text}</p>}
      {entry.from === 'assistant' && entry.review && <Review review={entry.review} discuss={discuss} />}
    </div>
  );
}

function Working({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  return (
    <div className="as-working">
      <span>Working, {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>
      <button className="panel-btn" onClick={assistant.stop}>Stop</button>
    </div>
  );
}

export function AssistantPanel() {
  const { ready, entries, draft, since } = useAssistant();
  useViewer(); // the name on the review button follows the workflow on screen
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const workflow = openWorkflow();

  // The start of the newest answer, not its end: a review is read from the top.
  useEffect(() => {
    const last = list.current?.lastElementChild;
    last?.scrollIntoView({ block: entries[entries.length - 1]?.from === 'assistant' && since === null ? 'start' : 'nearest' });
  }, [entries.length, since]);

  const submit = () => {
    if (!draft.trim() || since !== null) return;
    assistant.type('');
    void assistant.send(draft);
  };
  const discuss = (title: string) => {
    assistant.type(`About "${title.replace(/`/g, '')}": `);
    box.current?.focus();
  };

  return (
    <aside className="assistant">
      <div className="as-head">
        <span className="as-title">Assistant</span>
        {entries.length > 0 && <button className="panel-btn" onClick={assistant.newChat}>New chat</button>}
        <button className="panel-btn" onClick={assistant.toggle}>Close</button>
      </div>
      {ready === false ? (
        <p className="as-note">The assistant is not set up on this server.</p>
      ) : (
        <>
          <div className="as-list" ref={list}>
            {entries.length === 0 && (
              <p className="as-note">Ask about this solution’s workflows, or have one reviewed. It sees the design and this chat, never records or people, and it changes nothing. The chat is not kept. What you type goes to Anthropic, which may keep it for up to 30 days.</p>
            )}
            {entries.map((entry, i) => <Entry key={i} entry={entry} discuss={discuss} />)}
            {since !== null && <Working since={since} />}
          </div>
          <div className="as-foot">
            {workflow && (
              <button className="as-review" disabled={since !== null}
                onClick={() => void assistant.send(`Review the ${workflow.name} workflow.`)}>Review {workflow.name}</button>
            )}
            <textarea ref={box} rows={3} value={draft} placeholder="Ask a question" onChange={(e) => assistant.type(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
            <button className="as-send" disabled={since !== null || !draft.trim()} onClick={submit}>Send</button>
          </div>
        </>
      )}
    </aside>
  );
}
