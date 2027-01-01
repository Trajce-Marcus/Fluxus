# Workflow viewer — Spec

**Built 2026-12-29.** Written that day from the design talk with the user, and
cold-reviewed the same day (20 findings, folded in). Cold-tested 2026-12-30: 12
findings and two mistakes in the spec, all fixed. The details panel was reworked
2027-01-02, after the user had used it (§3.5). Cross-package: the engine works a
workflow out, the Console shows it. No server change.

## 1. Why

A workflow is an ordered list of activities. When each can be done, and what it
leads to, is spread over their conditions and hooks. The Workflows and
Activities screens show one item at a time, for editing. Neither answers *what
can a librarian do once a loan is out*, *how does a loan get to Returned*, or
*what creates these records*.

The viewer does. It is for a person to see and understand a workflow. **Nothing
can be edited in it**, and the Workflows screen stays as it is.

It is a first version, kept small. Test runs and an AI assistant are meant to
follow it (§7).

Examples here use a made-up library: items, members and loans.

## 2. Where it is

A new entry, **Workflow viewer**, after Workflows in the Console's *Shared Data
Model* group: one entry in `shell/sections.tsx` (`SDM_GROUP`), id
`workflow-viewer`. That group already shows only to solution admins
(`sections.tsx:88`). It is not inside `SdmView`, which adds the publish toolbar.

## 3. The screen

Three panels, each the full height of the window. The workflows list is as wide as its
names need. The middle and the details share the rest equally, until the details are made
wider or narrower by dragging their left edge.

```
┌ Workflows ──┬ Loans ──────────────────────────────────────────────────────────┬ Return ───────────────┐
│ [filter   ] │ From request to return.                                         │ Updates a loan        │
│             │ Operation [City Library ▾]                                      │ The item is back on   │
│ RECORD TYPES│ Status  [No record yet] [Cancelled] [On loan]                   │ the shelf.            │
│  Items      │         [Requested] [Returned]                                  │ ▾ Listed in workflows │
│ ▌Loans      │ Role    [Librarian 2] [Member 3] [Public user 0]  Clear         │   Record types / Loans│
│  Members    ├─────────────────────────────────────────────────────────────────┤   Pages / desk        │
│             │  Activity               Hooks          Predecessors  Successors │ ▾ Roles with access   │
│ PAGES       │  Request                                          0           2 │   Desk: Librarian     │
│  desk       │  Lend                   Before After              1           2 │ ▾ Conditions          │
│  my-loans   │  Renew                  After                     2           2 │   context.record.st…  │
│             │ ▌Return                 After                     2           1 │ ▾ Attributes          │
│             │  Cancel                 After                     1           0 │   Notes · text        │
│             │  ▸ Reads (2)                                                    │ ▾ After hook          │
│             ├ Predecessors ──────────────────┬ Successors ────────────────────┤   context.record.up…  │
│             │ Makes this possible            │ Made possible by it            │                       │
│             │   Lend → On loan               │   Withdraw (Items)             │                       │
│             │ Can also come before           │ Also possible after it         │                       │
│             │   Renew                        │   none                         │                       │
└─────────────┴────────────────────────────────┴────────────────────────────────┴───────────────────────┘
```

### 3.1 Left: the workflows

The shell's side panel (`InnerPanel`), as on the Workflows screen. A filter box,
then the workflows in two groups: **Record types**, and **Pages** (each page's
list). Workflows nothing uses come last, under **Not used**.

### 3.2 Above the grid

- **The workflow's description**, in full.
- **Operation.** Apps belong to an operation, so who can do what is a question
  about one operation. The picker offers those the person administers
  (`administeredOperations`) and starts on the one the Console is showing
  records for. If there is none it starts empty: nothing is picked for the
  person (ruled 2026-07-31). Changing it changes this screen only.
- **Status buttons.** *No record yet*, for the activities that create a record,
  then the statuses in alphabetical order, Blank last (the user, 2026-12-30).
  When the statuses of more than one record type are involved, each type has its
  own named group. No row when no status is involved.
- **Role buttons.** Every role the solution declares, and Public user. Each
  shows how many of the workflow's activities name it, in their own condition or
  this workflow's, 0 included.

The buttons are toggles, several can be on, and all start off. **Clear** turns
them all off. What they list is in §4.4.

### 3.3 The grid

One row per activity, in the workflow's order.

| Column | Shows |
|---|---|
| Activity | its name, and beneath it what it does: creates, updates, deletes or logs |
| Hooks | **Before** and **After**, each opening its script on the right |
| Predecessors, Successors | how many (§4.6) |

Conditions and the status an activity sets are not columns. They are on the
right, the conditions as scripts (the user, 2026-12-29): a summary of a condition
misleads, since conditions vary so much.

Clicking a row selects the activity; clicking it again goes back to the workflow
itself. GET activities are not steps, so they sit in a group of their own at the
bottom, **Reads**, closed until opened, with no Predecessors or Successors. The
buttons apply to them too.

### 3.4 Beneath the grid: predecessors and successors

Two panels, filled from the selected activity, each in two parts (§4.6). A row
names the activity, its workflow when that is another one, and the status it
sets.

Clicking a row shows that activity on the right. The grid and both panels stay
where they are. **Go to it**, on the right, selects it in the grid, opening its
record type's workflow when this one does not list it, so a person can walk
through step by step. Opening another workflow turns the buttons off, and so does
**Go to it** when they would hide the activity.

### 3.5 Right: the details

In sections that open and close, as in the VS Code Explorer: a heading bar with a
triangle (the user, 2027-01-02, as it was hard to see where one ended and the next
began). All start open. One that is closed stays closed from one activity to the next,
until the Console is loaded again. Clicking **Before** or **After** in the grid opens that
hook's.

For an activity, beneath its name, what kind it is and its description:

1. **Listed in workflows:** each with its kind before it, *Pages / desk*.
2. **Started by:** the activities whose hooks start it, if any.
3. **Roles with access:** each app in the operation that offers it, and each of the
   app's roles. A role that still cannot do it is listed with the reason: *cannot
   read Loans*, or *its condition rules it out* (the user, 2026-12-29).
4. **Conditions:** *On the activity*, and *On this workflow*.
5. **Attributes:** each with its type, whether it is required, its
   condition, its validation, and where its value comes from if it is not asked. A
   reference says what it points at: *reference to Items*. It says attributes, not
   form, because that is what they are (the user).
6. **Before hook** and **After hook**, and for a GET, **Returns**.
7. **Functions it calls**, each opening to its text.

There is no summary of what the activity does, and nothing marks a hook that can refuse
(both dropped by the user, 2027-01-02). The description, attributes and hooks say it, and a
summary by status misleads: a create said "Sets no status".

Scripts are shown as they are saved, never spaced out for reading, so they look the same
here as in an editor ([conventions](conventions.md), *FluxScript*).

With no activity selected, the workflow itself:

1. Its description, and what uses it.
2. **What creates its records**, in this workflow and in others.
3. **What it creates**: records of other types its activities create.
4. **Where it ends**: the statuses none of its activities moves a record out of
   (deleting it does not count),
   and beside them any activity in another workflow whose hook sets this type's
   status, since that may.
5. **Checks** (§4.7).

For a page's list, 2 to 4 are replaced by the apps made from the page, their
roles, and the record types its activities act on.

## 4. What it works out

Everything comes from reading the stored model. No script is run. **Where
something cannot be worked out, the screen says so. It never guesses.**

Measured on the three solutions on dev (2026-12-29: 62 conditions, 40 after
hooks): no condition calls a named function, no function changes records, and
every status a hook sets is plain text. So this version does not follow
functions, except to look for `fail` (§4.5).

### 4.1 Statuses

A record's status is its field keyed `status`. A record type's statuses come
from four places, because no one place has them all:

1. the field's `default`, which a new record starts with, whoever creates it;
2. what hooks set;
3. what a form fills in: on a create or an update, an attribute keyed `status`
   fills the field, if the keys match exactly, capitals included. Its values are
   known when it chooses from a plain list (the stored values, not the text
   shown) or its `source` is plain text;
4. what conditions compare it with.

Spellings that differ only in capitals are one status, as in the language
(`looseEquals`, `evaluator.ts:829`). **Blank** is a status too, when anything
can leave the field empty: a create with no default, a hook that sets null, or a
form that need not be filled in.

A field that works like a status under another name gets no buttons. A condition
on it is shown like any other. If the blueprint's idea of a status on every
record type is taken up, the list comes from the record type instead.

### 4.2 Ways in

An activity is reached in one of two ways (BLUEPRINT *Workflows — one kind*):

- **Through an app:** an active app in the operation whose page's list has the
  activity. The person needs one of the app's roles, and the activity's own
  condition and that list's must pass (`apps.ts:231`, `:278`). They must also be
  able to read the record's type (`access.read` on the record type,
  `router.ts:1544`), except for a create, or a public visitor. **An app may also
  run any GET its listed activities' forms call**, though the page's list does
  not have it (`appListOf`, `apps.ts`).
- **In the workbench:** operation admins only. The activity's own condition and
  the record type's workflow's must pass.

On a record type's workflow, every way in counts. On a page's list, only the
apps made from that page do.

With no operation chosen, or none the person administers, the apps are not
known. The screen then goes by the workflow on it, its conditions and who can
read the type, and says so. If no app in the operation uses the page, it says
that.

Pages' lists come from the drafts the Console already holds, as on the Workflows
screen (`WorkflowsEditor.tsx:26`), so a page given a different list shows it
before it is published. Accepted: a page's list is made with the page and seldom
changes.

### 4.3 Whether it could run

A condition is read with only what is known filled in: whether there is a
record, the statuses being asked about, and the roles that are on. Everything
else is left open. Each part of it is true, false, or *depends on something
else*, and **an activity could run unless its conditions come out false**.
Nothing marks the ones that depend: the condition is there to be read.

- `and`, `or` and `not` combine the three. Any other part goes to the language's
  own evaluator (`evaluateAst`) when everything in it is known, so capitals,
  blanks, `in`, `like` and `lower` behave exactly as they do when it runs.
  Otherwise that part depends.
- A result that is known but not `true` counts as false, as in the engine
  (`engine.ts:277`).
- A record's own status is `context.record.status`. The status of a record it
  points to is reached through references: `context.record.item.status`, on a
  loan. When a condition looks at two records of one type, a status is tried on
  each in turn, the other left open. One of the activity's own type (a parent,
  say) is always left open.
- An activity's own record type is the one whose workflow lists it. One shared
  by two types counts for both.
- A create has no record when it runs (the server refuses one,
  `router.ts:1491`). Its condition is read with none, and it belongs to *No
  record yet* only. Its button may also show on an open record, but it still
  starts a new one.
- A GET can be run with a record or without one, so with no status on it counts
  if it could run either way.
- **An activity can be done at all** when some workflow lists it, and its
  conditions could pass with its record, and those it looks at, at statuses that
  the default or another activity that can be done sets. Or when a hook starts
  it, which skips conditions. Not caught: a closed circle, where two activities
  each need the status only the other sets.

### 4.4 What the buttons list

- **Nothing on:** every activity.
- **No record yet:** the creates, alone or beside what a status lists.
- **A status:** what could run at it, among the type's own activities and any
  others whose conditions test it. The rest drop out. Two statuses of one type
  mean either. Statuses of two types must both hold, for an activity that looks
  at both.
- **Roles:** what one person holding all the roles that are on could do. One
  role on is a person with only that role.
- **A status and a role:** that person, at that status.

With no role on, a condition that names a role depends on something else.

### 4.5 What an activity does

Used for the status buttons and for what comes before and after; the details no longer
list it (§3.5). Read from the form and the after hook of creates, updates and activities that
only log. A delete ends before its after hook (`engine.ts:736`), so the details
mark that hook *never runs*.

- **The status it leaves:** the last one its hook sets; if none, what the form
  fills in; if none, the default for a create and no change for the rest.
- **Records it creates**, with the status the hook gives them, or their type's
  default.
- **Other records whose status it sets.** A hook that changes only other fields
  of another record is shown in its script and counts for nothing else here.
- **Records it deletes**, its own included.
- **Activities it starts** (`addActivity`). What they do counts as its own, with
  the values the hook passes them.

*May:* when a status is set inside an `if` or a `for each`, or after an `if`
that can return early, both outcomes count, set and not set. An `if` and `else`
that set different statuses give one outcome each.

A variable, an `iif` of plain texts and a value from the activity's own form are
followed, so they count as known when what they hold is. A form question that is
hidden or waived is blank to a script. **What is not followed is not known**, not
guessed: an object or a form value the script changes after setting it, for one.

*Not known:* a status worked out any other way, or that a function sets, is
*worked out in the script*. One chosen in a form whose choices cannot be read is
*chosen in an attribute*.

*Which record:* `context.record`, a record reached from it by reference, one
from `records.<type>`, or a variable or loop holding one of these. A change to
anything else is shown as *changes a record that cannot be worked out*.

A hook **can refuse** when it, or a function it calls, contains `fail(…)`. In an
after hook that undoes the whole activity. The engine still answers this
(`canRefuse`); nothing shows it since 2027-01-02.

### 4.6 Predecessors and successors

Take each status an activity could start from, of those that something sets, and
each outcome it could have. **One that can never be done (§4.3) is in neither
list**, and what only it sets counts as not set.
**A successor is any activity that could run afterwards** on its record, on a
record it created, on one whose status it set, or on a record that points to one
of these and tests its status. It may be in another workflow.

- **Made possible by it:** from at least one of those starting statuses, it
  could not run before and could after. Everything on a record the activity
  creates is here.
- **Also possible after it:** the rest. An activity that can be repeated is
  here, listed under itself.

For another record whose status the hook sets, *before* is any other status that
type has.

Predecessors are the same, read backwards: **Makes this possible**, and **Can
also come before**. (Not to be confused with `predecessorId` on an activity
history entry, which names the entry whose hook started it.)

- When one hook sets its own record's status and that of a record it points to,
  both count together.
- An activity counts when it could run through any way in (§4.2). The buttons
  and roles are ignored: the next step is often someone else's.
- When an activity deletes its own record, nothing on that record follows.
- **A create is never a successor.** It starts a new record, and what has to
  come first, if anything, is in its hooks and attributes, not in a status of its own.
  Its Predecessors panel says so rather than showing an empty list.
- When a status is not known (§4.5), the panel says that what follows cannot be
  listed in full.

### 4.7 Checks

Only what the stored model proves. Each check names the activity, and clicking
selects it. They are things to look at, not errors, and they block nothing.

1. **A condition names a status that nothing that can be done sets.**
2. **A condition names a role the solution does not have.** Saving a model
   catches neither this nor the first.
3. **An activity nobody can do** (§4.3). GETs are left out.
4. **An activity no app in the operation offers**, and no hook starts. Record
   types' workflows only, and GETs are left out, since forms call them too. An
   operation admin may still reach it in the workbench, so it may be meant.
5. **A script that cannot be read**, a function's included.

For a record type with a status that is not known (§4.5), 1 and 3 are skipped
and the screen says so.

Whether a workflow makes sense, such as a missing step or a name that misleads,
takes judgement. That is the assistant's job (§7).

## 5. How it is built

- **Engine:** `packages/engine/src/workflowReading.ts`, `createWorkflowReading`.
  In go the stored model, each page's list (`{ pageId, workflowId }`) and, when
  an operation is chosen, its active apps. Out come the answers in §4. No store,
  no network, no React.
- **Two small readers.** `conditionReading.ts` reads conditions (§4.3), handing the known
  parts to `evaluateAst`. `hookReading.ts` reads hooks (§4.5) and follows record types
  through references, queries and variables. The validator works record types out
  too, but exports only its findings.
- **One bad script never breaks the screen.** A script that does not parse, or a
  hook that is not text, is *cannot be read*, and everything else still shows.
  Check for text first: `activityHooks` passes an old-shape hook through (some
  on dev are objects), and `parseScript` reads one as an empty script without
  complaint.
- **Why the engine:** it has tests and the Console has none, and the assistant
  and test runs will need the same answers.
- **Tests:** one small made-up model, the library, with a test for every rule in
  §4.
- **Console:** its own folder, `platform-components/workflow-viewer/`. It reads
  `sdmClient.model` (the whole model, hooks included), `sdmClient.pages`, and
  `consoleClient.listApps(operationId)`, which returns expired apps too.
- **What is open** (workflow, activity, buttons, operation) lives in a store
  (`createContextStore`), not in the component, because a model save remounts
  every solution screen (`Shell.tsx:30-33`). The store keeps the solution's id
  and starts afresh when that differs. Anything chosen that a save removed is
  dropped. The assistant reads and sets the same store.
- **Scripts** are shown as coloured text, not in Monaco, using the word lists in
  `page-builder/fluxscriptLanguage.ts`.
- **Width:** the grid and the details start equal. The handle between them is the
  DSL Editor's, shared (`shell/SideSplitter.tsx`), and leaves the grid at least 300px. The
  width, like the closed sections, is kept in the store, for another solution too.

## 6. Not in this version

Editing, the chat, test runs, saved sets of buttons, printing or exporting, and
statuses held in a field not keyed `status`. No flowchart: an activity can
depend on several conditions at once (the user).

## 7. What follows

### Test runs (the user, 2026-12-29, as a version 2)

Run a workflow with made-up records, to get it right before anyone uses it. Pick
a role, start from made-up records or none, and do the activities one after
another. After each, see the record's new status, what was created or changed,
which emails and texts would have gone, and what can be done next. Nothing is
kept.

It is the other half of this screen. The viewer reads what a workflow *should*
allow; a test run shows what it *does*, including what reading cannot settle:
conditions on other fields, and whether a before hook refuses.

**Settled 2026-12-30:** neither in memory nor undone on the server, the two ways
this section used to weigh, but in a **test operation**
([TEST_AND_DEPLOY](TEST_AND_DEPLOY.md)). The testing view is built on top of it and
needs its own spec.

This version leaves room for it. The answers come from the engine, so a test run
can compare what happened with what was expected, and it can start from the
workflow and role that are open. The blueprint's walkthroughs on sample data
(*Building by AI assistance*) are test runs that run themselves.

### The AI assistant

One assistant that attaches to any screen, set up with instructions for each,
rather than a new one per screen (the user, 2026-12-29). This screen is first,
then the page builder. The person makes no edits; it proposes and they approve.
It works from the model itself, not from this screen: the viewer is for a person
to review by (the user, 2026-12-30), though the assistant may use the answers in
§4 where that is handy. Its spec is [AI_ASSISTANT](AI_ASSISTANT.md); it is
built (2026-12-31), opened by the **Assistant** button beside the title. A change it
proposes can be drawn here before it is saved, with a line across the top saying so
and the changed activities marked.

It comes before the test operation (the user, 2026-12-30, reversing the order agreed
earlier that day). Trying a change before proposing it is added once that exists.

## 8. Done when

- Every rule in §4 has an engine test.
- A cold test against this spec passes, reading the solutions on dev without
  changing them.
- The Console and engine SPECs, GLOSSARY, BLUEPRINT and ROADMAP say it is built,
  in the same commit.

## 9. Where the design comes from

- **The user:** read-only and not a flowchart; the three panels; the grid and
  its columns; the two rows of buttons, with every role and its count;
  predecessors and successors beneath the grid, shown on the right when clicked;
  what creates a record type's records; successors in other workflows; the
  description in view; test runs.
- **Suggested by Claude, accepted by the user:** using the apps to decide what a
  role can do, and so the operation picker; statuses from hooks and defaults;
  *No record yet*; reads kept apart; predecessors and
  successors in two parts; fixed checks for what can be proven.
- **New in this spec, not yet discussed:** creates listed under *No record yet*
  only, and never as successors; buttons only for a field keyed `status`; how
  statuses of two record types combine; Blank as a status; the check for a role
  that does not exist; **Go to it**.
- **Dropped after the user first used it (2026-12-29):** the Condition column, a
  summary of statuses and roles, and the Sets column. Then, 2027-01-02, *What it does*
  and the mark for a hook that can refuse.
- **From the cold review:** the right to read a record's type counts towards what
  a role can do; several roles on mean one person holding them all; every way in
  counts on a record type's workflow; another record counts only when the hook
  creates it or sets its status.
