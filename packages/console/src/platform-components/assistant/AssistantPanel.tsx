// The AI assistant's panel (docs/AI_ASSISTANT.md §2): the chat beside the
// Workflow viewer. It reviews, answers and proposes; only Approve saves.

import { useEffect, useRef, useState } from 'react';
import type { AssistantReview } from '@fluxus/client';
import { useViewer, viewer } from '../workflow-viewer/store';
import { Proposal, ProposalWords } from './Proposal';
import { assistant, isSaving, openWorkflow, shownModel, shownPreview, useAssistant, type ChatEntry } from './store';
import { Words } from './Words';

/** Select an activity in the viewer, in the open workflow if that lists it. */
function goTo(activityId: string): void {
  const { workflows, recordTypes, activities } = shownModel();
  const listing = workflows.filter((w) => w.activities.some((a) => a.activity_ref === activityId));
  const open = openWorkflow()?.id;
  const home = listing.find((w) => w.id === open)
    ?? listing.find((w) => recordTypes.some((t) => t.workflow_ref === w.id)) ?? listing[0];
  if (home) viewer.goTo(home.id, activityId, true, activities.find((a) => a.id === activityId)?.record_map === 'GET');
}

interface ReviewActions { discuss: (title: string) => void; busy: boolean; describe: () => void }

/** `actions` is absent while it is still being written. */
function Review({ review, actions }: { review: AssistantReview; actions?: ReviewActions }) {
  const { activities, workflows } = shownModel();
  return (
    <>
      <h3>How it works</h3>
      <p><Words text={review.how_it_works} /></p>
      {actions && workflows.some((w) => w.id === review.workflow_id) && <button className="panel-btn" onClick={actions.describe}>Use as the description</button>}
      {(actions || review.issues.length > 0) && <h3>{review.issues.length === 0 ? 'No issues found' : actions ? `Issues (${review.issues.length})` : 'Issues'}</h3>}
      {review.issues.map((issue, i) => {
        const main = issue.activity_ids.find((id) => activities.some((a) => a.id === id));
        return (
        <section key={i} className="as-issue">
          <h4>{main ? <button className="as-issue-title" onClick={() => goTo(main)}><Words text={issue.title} /></button> : <Words text={issue.title} />}</h4>
          <div className="as-where">
            {issue.activity_ids.map((id) => {
              const activity = activities.find((a) => a.id === id);
              return activity && <button key={id} className="as-link" onClick={() => goTo(id)}>{activity.name}</button>;
            })}
            {issue.status && <span>at {issue.status}</span>}
          </div>
          <p><Words text={issue.what_happens} /></p>
          {issue.why && <p><b>Why:</b> <Words text={issue.why} /></p>}
          {issue.suggested_change && <p><b>Suggested change:</b> <Words text={issue.suggested_change} /></p>}
          {actions && (
            <div className="as-actions">
              <button className="panel-btn" disabled={actions.busy} onClick={() => void assistant.send(`Fix this issue: "${issue.title}"`)}>Fix it</button>
              <button className="panel-btn" disabled={actions.busy} onClick={() => void assistant.send(`This is meant to be like that: "${issue.title}"`)}>It’s meant to be like that</button>
              <button className="panel-btn" onClick={() => actions.discuss(issue.title)}>Discuss</button>
            </div>
          )}
        </section>
        );
      })}
      {review.questions.length > 0 && <h3>Questions</h3>}
      {review.questions.map((q, i) => <p key={i}><Words text={q} /></p>)}
    </>
  );
}

function Entry({ entry, discuss, busy }: { entry: ChatEntry; discuss: (title: string) => void; busy: boolean }) {
  return (
    <div className={`as-entry ${entry.from}`}>
      {entry.text && <p>{entry.from === 'assistant' ? <Words text={entry.text} /> : entry.text}</p>}
      {entry.from === 'assistant' && entry.review && <Review review={entry.review} actions={{ discuss, busy, describe: () => assistant.useAsDescription(entry.id) }} />}
      {entry.from === 'assistant' && entry.proposed && <Proposal entryId={entry.id} proposed={entry.proposed} previewing={shownPreview()?.entryId === entry.id} />}
    </div>
  );
}

function Working({ since, doing }: { since: number; doing: string | null }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  return (
    <div className="as-working">
      <span>{doing ?? 'Reading the design'} <span className="as-time">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span></span>
      <button className="panel-btn" onClick={assistant.stop}>Stop</button>
    </div>
  );
}

export function AssistantPanel() {
  const { ready, entries, draft, since, doing, soFar } = useAssistant();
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
    const about = `About "${title.replace(/`/g, '')}": `;
    assistant.type(draft.trim() ? `${draft.trimEnd()}\n${about}` : about);
    box.current?.focus();
  };

  return (
    <aside className="assistant">
      <div className="as-head">
        <span className="as-title">Assistant</span>
        {entries.length > 0 && <button className="panel-btn" disabled={isSaving(entries)} onClick={assistant.newChat}>New chat</button>}
        <button className="panel-btn" onClick={assistant.toggle}>Close</button>
      </div>
      {ready === false ? (
        <p className="as-note">The assistant is not set up on this server.</p>
      ) : (
        <>
          <div className="as-list" ref={list}>
            {entries.length === 0 && (
              <p className="as-note">Ask about this solution’s workflows, or have one reviewed, or ask for a change. It sees the design and this chat, never records or people, and saves nothing until you approve. The chat is not kept. What you type goes to Anthropic, which may keep it for up to 30 days.</p>
            )}
            {entries.map((entry) => <Entry key={entry.id} entry={entry} discuss={discuss} busy={since !== null} />)}
            {soFar && (
              <div className="as-entry assistant">
                {soFar.text && <p><Words text={soFar.text} /></p>}
                {soFar.review && <Review review={soFar.review} />}
                {soFar.proposal && <ProposalWords {...soFar.proposal} />}
              </div>
            )}
            {since !== null && entries.length === 1 && !soFar && <p className="as-note">A review usually takes one to two minutes, a change longer. It appears here as it is written.</p>}
          </div>
          {since !== null && <Working since={since} doing={soFar ? 'Writing' : doing} />}
          <div className="as-foot">
            {workflow && (
              <button className="as-review" disabled={since !== null}
                onClick={() => void assistant.send(`Review the ${workflow.name} workflow.`)}>Review {workflow.name}</button>
            )}
            <textarea ref={box} rows={3} value={draft} placeholder="Ask a question, or for a change" onChange={(e) => assistant.type(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
            <button className="as-send" disabled={since !== null || !draft.trim()} onClick={submit}>Send</button>
          </div>
        </>
      )}
    </aside>
  );
}
