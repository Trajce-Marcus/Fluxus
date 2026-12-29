// The platform's verbs, as buttons.
//
// A page can already run an activity or open an app — but only from a script
// the author wired to a callback. These are the same two calls with a button
// in front, so they can be placed rather than scripted: on their own in a page
// slot, or drawn once per row by an action column in RecordList.
//
// They add no capability. `services.runActivity` and `services.openApp` are
// the identical handlers ComponentContainer already hands to callback scripts,
// and the server authorises every run regardless of what the browser asked
// for. What they add is placement — the same button, wherever it is wanted.
//
// `record` is whichever record the button is about, and that depends on where
// it sits: RecordList fills it from the row, and a button standing alone on a
// page has it bound to the page's record. Same prop, different filler.

import type { FunctionComponent } from 'react';
import type { PropSchema } from '../manifest';
import { PHONE } from '../phone';
import type { PageServiceHandlers } from '../pageHost';

export interface ActionProps {
  /** What the button says. `RunActivity`: blank draws no button. */
  label?: string;
  /**
   * What this component acts on: the activity id (`RunActivity`), or the key
   * in the app's definition holding the id of the app to open (`OpenApp`).
   */
  target?: string;
  /** The record the act is about. Null for a CREATE, which has no anchor. */
  record?: string | null;
  /**
   * `RunActivity` only: an attribute of the activity that the record fills, so
   * an act can be *about* a record without being anchored on it — which is how
   * a CREATE ("add a child here") carries its parent. Blank leaves the record
   * as the anchor alone, exactly as before.
   */
  attribute?: string;
  /** Supplied by the host, not by the author (see ComponentContainer). */
  services?: PageServiceHandlers;
  /** Placed on a page by itself: full width on a phone. */
  alone?: boolean;
}

const buttonClass = (alone: boolean | undefined): string =>
  alone ? 'fx-action-btn fx-action-btn--alone' : 'fx-action-btn';

const anchor = (record: string | null | undefined): string | null =>
  record === null || record === undefined || record === '' ? null : String(record);

// Exported because a component's css reaches the page only when that component
// is the one mounted (ComponentContainer injects `manifest.css`). A button
// drawn *inside* another component — a RecordList row, its toolbar — is
// therefore unstyled unless the host component carries these rules too.
export const actionCss = `
  /* A panel is a flex container, so a bare button placed in one stretches to
     its full width — the cross axis of a column. align-self keeps a button
     the size of its label wherever it is put (2026-09-14). Inside a table cell
     it is not a flex item and this is simply ignored. */
  .fx-action-btn { align-self: flex-start; padding: 2px 10px; border: 1px solid #cbd5e1; border-radius: 4px; background: #fff; color: #334155; cursor: pointer; font-size: 0.7rem; font-family: inherit; white-space: nowrap; }
  .fx-action-btn:hover { background: #f1f5f9; }
  @media ${PHONE} {
    .fx-action-btn { min-height: 44px; padding: 0 16px; border-radius: 8px; font-size: 1rem; font-weight: 500; }
    /* On its own on a page, not in a list or a row of actions. */
    .fx-action-btn--alone { align-self: stretch; }
  }
`;

// Shown whether or not it has a target (ruled 2026-08-26): a control that
// disappears because nobody finished configuring it is indistinguishable from
// one hidden by access control, and only that is an answer to "may I do this?".
const css = actionCss;

const schema = (what: string): PropSchema[] => [
  { name: 'label',  kind: 'static-config', type: 'string', required: false, description: 'What the button says' },
  { name: 'target', kind: 'static-config', type: 'string', required: true,  description: what },
  { name: 'record', kind: 'dynamic-data',  type: 'string', required: false, description: 'The record this is about — a row supplies its own' },
];

const runSchema: PropSchema[] = [
  { name: 'label',  kind: 'static-config', type: 'string', required: false, description: 'What the button says — blank for no button' },
  ...schema('Activity id to run — the record anchors it, or fills the attribute below').filter((p) => p.name !== 'label'),
  { name: 'attribute', kind: 'static-config', type: 'string', required: false, description: 'Activity attribute the record fills — needed when the activity is a CREATE, which takes no anchor' },
  // Run by ComponentContainer, which is what learns that the activity is done;
  // the button itself never hears.
  { name: 'onDone', kind: 'callback', type: 'function', required: false, silentUnwired: true, description: 'The activity is done — emits its id' },
];

function RunActivityComponent({ label = 'Run', target, record, attribute, services, alone }: ActionProps) {
  const run = () => {
    if (!target) return;
    const id = anchor(record);
    // The seed is always a list — one record here, forty from a bulk action —
    // and the attribute's own cardinality decides what it becomes.
    const seed = attribute && id ? { attribute, records: [id] } : undefined;
    services?.runActivity(target, id, seed);
  };
  // Blank draws none, as RecordList's `newLabel` does — how a page takes the
  // button away, e.g. from a form already sent.
  if (label.trim() === '') return null;
  return (
    <button className={buttonClass(alone)} title={target} onClick={run}>{label}</button>
  );
}

// Opens the app whose id this app's definition holds under `target` — the
// page is shared by every operation's apps made from it, and each operation's
// apps have their own ids, so the button names the key and each operation's
// definition says which app (APPS_AND_INSTANCES §2.7, step 6).
function OpenAppComponent({ label = 'Open', target, record, services, alone }: ActionProps) {
  return (
    <button className={buttonClass(alone)} title={target}
      onClick={() => { if (target) services?.openAppByKey(target, anchor(record)); }}>
      {label}
    </button>
  );
}

// As a page places them; a list draws the plain ones below.
export const RunActivity = Object.assign((props: ActionProps) => <RunActivityComponent {...props} alone />, { css, schema: runSchema });

export const OpenApp = Object.assign((props: ActionProps) => <OpenAppComponent {...props} alone />, {
  css,
  schema: schema("Key in this app's definition holding the id of the app to open — the record goes with it"),
});

/** The action components a RecordList column may name. */
export const actionComponents: Record<string, FunctionComponent<ActionProps>> = {
  RunActivity: RunActivityComponent,
  OpenApp: OpenAppComponent,
};
