# The AI assistant — Spec

**Written 2026-12-30, agreed by the user 2026-12-31, cold-reviewed the same day**
and corrected. Built the same day: the date fix (§6), reviewing and chat
(part 1), and proposing changes (part 2). Cold-tested and corrected the same day (§8).
Part 2 has not been used in a browser yet.

**This is a trial version, most likely thrown away** (the user, 2026-12-31). It is
for finding out how close the assistant gets to being useful, so it is kept small:
where a simple way and a thorough way both answer that, take the simple one.

## 1. What it is

A chat panel in the Console that reviews what a person has set up, answers
questions about it, and proposes changes. The person makes no edits: they
approve a change or they don't.

It helps only with **configuration**, the things a person can set up by hand. It
can't write platform code or make new components, and says so when a request
needs one.

It is one assistant. Each screen it is on supplies four things:

| | On the Workflow viewer |
|---|---|
| What it needs to know | the guide to workflows and FluxScript, and how to review and change |
| What is open | the workflow, activity, buttons and operation chosen |
| What it may change | record types and their fields, attributes, activities, workflows (a page's list included), named functions, roles |
| How a change is checked and shown | the server's save check, then the viewer drawn as it would be |

Everything else is shared, so the page builder comes next by supplying its own
four. This spec covers the Workflow viewer only.

**What the trial settled** ([results](drafts/assistant-trial-results.md)): the
guide, the review instructions and the change instructions work. All three are now
in the server package (`src/assistant/`), and a test puts the guide's examples
through the real save check. The guide follows [conventions](conventions.md),
*FluxScript*: a blank line before and after each `if` and `for each` (2027-01-02).

## 2. The panel

- An **Assistant** button on the Workflow viewer opens it on the right, 380px
  wide. The left menu and the list of workflows fold away while it is open, to
  leave room; a button brings each back.
- Two ways to start: **Review this workflow**, or type a question or a request.
- While it works, the panel shows how long it has been, with **Stop**. Stop only
  stops waiting: the call still finishes, is charged and is counted.
- **The answer shows as it comes** (the user, 2026-12-31, after waiting over a minute
  on a first review): first a short title of what it is thinking about, then the
  answer as it is written. A plain answer comes word by word; a review or a proposal
  comes a part at a time, each when it is finished. It can't be acted on until it is
  all there. A review takes about a minute, a change one to three.
- The chat belongs to the solution, not to one workflow. It survives a save and
  moving between screens. It is gone on reload, on **New chat**, or when another
  solution is opened. It is stored nowhere on our side.

### A review

*How it works*, then the issues, then its questions, worded as in the trial.
Clicking an issue's title selects its main activity in the viewer, and each activity it
names is a link. Each issue has three
buttons:

- **Fix it**: it proposes a change (§3).
- **It's meant to be like that**: it proposes a sentence for the description, so
  the next review doesn't raise it again. That is approved like any change.
- **Discuss**: carries on in the chat about that issue.

**Use as the description**, under *How it works*, offers that text as the workflow's
description, to be approved like any change (§3) but without a call to Claude. The review
says which workflow it is about, so it is that one's, whichever is open.
The description is where a review starts, and is taken as what is *meant*, while *How
it works* is what the workflow does now. So the offer says to fix what is wrong first.

## 3. A change

1. The assistant proposes whole items, new, replaced or deleted. It never deletes
   a record type or a role. Apps in other operations may use a role, and nothing
   would warn about them.
2. The server checks the change without saving it, exactly as a save would. Any
   error goes back to the assistant, which corrects it, up to three times. After
   that it says it couldn't, and why. An answer in the wrong shape is treated the same,
   counted on its own.
3. The viewer's own checks (WORKFLOW_VIEWER §4.7) run on the result, and so does
   the check the Pages screen already runs over every draft page. The save check
   doesn't look inside pages, so without this an approved change could break one
   unnoticed. Any problem the change adds goes back to the assistant once. If it is
   still there, the person sees it with the proposal, pages by name, and may approve
   anyway: often the page is what gets changed next. If asking again brings nothing
   better, or fails, they see the proposal it had, with its problems, unless the design
   has moved on from it. A fault that was already there is not one the change adds, even
   if the activity or record type is renamed.
4. The person sees *What I understood*, *I assumed*, *What changes* and *Worth
   knowing*. Each changed item opens to show before and after. **A description it
   changes can be edited there** before approving (the user, 2026-12-31), and it is told
   to keep descriptions true whenever a change makes one wrong. **Show in the
   viewer** draws the workflow as it would be, with the changed activities marked
   and a line across the top saying it is not saved. If the open workflow is not among
   those changed, a record type's workflow opens before a page's list.
5. **Approve** saves everything or nothing. **Discard** drops it. Typing carries
   on the discussion, and a new proposal replaces the old one.

**Approve is live at once**, for every operation using the solution, as any model
save is today. The button says so.

**If someone else changed the same item meanwhile**, Approve is refused, naming
the item. That goes for anything saved since the assistant was given the design, so a
proposal made from an older design is refused when it arrives, not only at Approve.
The assistant can then propose again from the newer one. Changes to
other items don't matter: the whole model is checked again as it saves.

**Going back:**
- **Undo**, on the approved change in the chat, puts back exactly the items it
  changed. It is checked like any change, and refused if one was edited since, or if
  it would remove a record type that has records by now. The panel says which. If it
  would break a page, the panel names the page first, and **Undo anyway** goes ahead.
- **The version history** the Console already has. Approving publishes a version
  with the change's summary as its note. If there were unpublished edits, they
  are published first as their own version. All of it is one transaction with the
  save. Going back this way restores the whole model, so it also drops anything
  saved after that version.

Neither one changes records already made.

## 4. What it sees

- The solution's whole model, except its document templates, of which it sees the ids and
  names.
- The names of all its pages, each page's workflow if it has one, and for the chosen operation its
  apps and their roles. **Not what is on a page**, only the problems the page check
  finds (§3). When it can tell that a page needs changing too, it says so under
  *Worth knowing*.
- What is open on the screen, and the chat.

Never records, people, files or activity history. Whatever someone types in the
chat does go to Anthropic, which may keep what it is sent for up to 30 days.

## 5. Who, the key and the cost

- **Who:** solution admins, the same people who can save the model. The server
  checks this on every call. Someone suspended is not one until reinstated.
- **The key** is ours, and stays on the server. Without one the panel says the
  assistant isn't set up.
- **Limits:** US$5 a day for everyone together (`ASSISTANT_DAILY_LIMIT_USD`), a day
  starting at midnight in Melbourne. The server adds up the day's calls before each
  one. The call that crosses the limit finishes, and a failed call isn't counted, so
  the hard stop is the prepaid credit with Anthropic, with auto-reload off. When
  either runs out, the panel says the assistant is unavailable. Everything else in the
  Console works as usual, and an open proposal can still be approved. The limit is
  one for everybody, so one organisation can use it up for all.
- **Cost:** in the trial, about 40 cents a review and 35 to 70 cents a change. A
  bigger solution costs more. These were estimates; the first real review of the same library cost 22.
- **Counting:** each call's tokens go in the performance log, which is kept 30 days.
  It has a place for the organisation that nothing fills yet; these entries fill it.
  With the log switched off nothing would be counted, so the assistant doesn't run.
  Charging for use
  would need a lasting record, which waits for the commercial layer.

## 6. Two gaps the trial found

- **Dates: fixed 2026-12-31.** A stored date is text, so comparing it with a date
  failed when run, though the save check passed it. The script engine now reads it as
  the date it holds (GRAMMAR §3.3), in functions too, so no `date(...)` is needed. The
  save check now refuses subtracting one, where it can tell a field is a date.
- **A status set inside a named function.** The viewer can't follow it, so it
  skips two checks for that record type. The assistant is told to set statuses in
  the hook, never in a function. The viewer stays as it is.

## 7. How it is built

- **Claude Opus 5.6 on high effort**, as in the trial, with both set in one place.
- **Anthropic's Messages API with a small loop of our own.** Their hosted agent
  service would keep the chats and adds a workspace this has no use for.
- **The browser runs the loop**, one call to the server at a time, because the
  change is drawn and its pages checked there. The server adds the key and the
  instructions, and streams the reply back. Vercel ends a call at 300 seconds unless set otherwise, and the paid
  plan allows 800. The server stops a call shortly before the limit, which is one
  setting, and the panel says so.
- **The assistant has two tools**: give a review, and propose a change. The server
  checks the shape of both. Neither saves.
- **The chat is only ever added to.** The model goes in with the first message;
  after a save, the items that changed are added. This keeps follow-ups cheap
  (Anthropic remembers the earlier part for an hour, when asked to), and the API
  refuses a chat whose earlier part was altered. So reviewing and changing share one
  set of instructions and tools, and if we deploy new ones, an open chat can't go on:
  the panel says to start a new one.
- **An answer that is refused or cut off is reported as that**, never shown as a
  finished review or proposal.
- **One new server call for changes** (`model.change`), used to check, approve and undo. It takes
  the items and what each was before, under the same lock as any model save. A
  check is the same save, not kept. The rule against deleting record types and roles
  is on the assistant's tool, not here, since Undo may need to remove one it added.
- **The panel sits outside the part of the Console a save rebuilds**, with its
  state in a store. Its calls are sent alone, so nothing else waits behind them.
- **No new tables.**
- **Docs in the same commits:** the server, client and
  Console SPECs; WORKFLOW_VIEWER, GLOSSARY, STACK (Anthropic's SDK), DEPLOYMENT (the
  key), BLUEPRINT and ROADMAP.

## 8. Order

0. The date fix (§6): done 2026-12-31.
1. **Reviewing and chat: built 2026-12-31**, with **Discuss** the only button on an
   issue until part 2. The trial's library went through the real assistant the same
   day (`packages/server/scripts/try-assistant.ts`) and passed, in 54 seconds for 22
   cents, on one run. What it had to do: all nine planted faults found, neither
   deliberate oddity reported. This also retests the two instructions reworded
   after the trial, and measures the cost and the time.
2. **Proposing and approving**, with undo: built 2026-12-31. The trial's three requests
   went through the real assistant again, with a three-message conversation
   (`try-assistant.ts`), one run each. Every proposal passed the save check first time,
   and the two the trial had played on the engine worked. The biggest took 134 seconds
   and 42 cents; the six calls came to about a dollar. For the automatic text it said
   a timer is not configuration and offered a button instead. Two people changing one
   item, a refused save, a change that breaks a page and undo were run through the
   Console's own code against a server in memory, with a stand-in for Claude.
3. **Cold test against this spec: done 2026-12-31**, with canned replies, a database in
   memory and the made-up library. 16 findings; 14 fixed the same day and written in
   above. A final cold review of the code followed, also the same day; the Console's part
   now has tests of its own (`packages/console/test/`). The one about answers arriving a part at a time was settled by correcting this
   spec (§2). A date looked for in a list is found only when the server runs in UTC,
   which is left to the work on the operation's time zone.
4. The page builder with its own four things.

**Not in this version:** trying a change before proposing it (waits for test
operations, [TEST_AND_DEPLOY](TEST_AND_DEPLOY.md)), changing pages, keeping chats,
and building a whole solution from a description.

## 9. Where the design comes from

- **The user:** one assistant set up per screen, configuration only, they approve
  every change, workflows first, not waiting for test operations.
- **Suggested by Claude, agreed by the user:**
  - Named functions are among what it may change.
  - Approve goes live at once, even where a solution has real users, as every save
    by hand does today.
  - The description is enough of a spec for changing a workflow. The blueprint's
    *no spec, no build* applies to building a whole solution.
  - Answers arrive whole, until the wait bothers people. It did, on the user's first
    review, so they now show as they are written (§2).
  - Every approved change becomes a version in the model's history.
  - The trial's made-up library stays in the repo as test material, so the assistant
    can be tried again whenever its instructions or the Claude model change. An
    exception to the rule against sample models in the repo: it is never installed.
- **Claude's, not discussed one by one:** the rest, such as the panel's layout, how
  often it retries, Undo, and where tokens are counted.
- **The user:** a stored date should compare as a date, rather than the save check
  refusing it.
- **Suggested by Claude, agreed by the user 2026-12-31:** the daily limit. A monthly
  one with Anthropic isn't needed while credit is prepaid.
- **The user, 2026-12-31:** *How it works* is worth keeping as documentation, and a
  description can be edited before it is saved. **Claude's:** keeping it in the
  workflow's description rather than somewhere new, and the button for it.
- **From the cold review:** the page check, versions in the same
  transaction, and what happens to an open chat when we deploy.

**Raised by the review, suggested by Claude, agreed by the user 2026-12-31:**

1. The assistant never deletes a role. A person still can.
2. A change that breaks a page is shown with a warning, not blocked.
3. One limit shared by every organisation is enough for now (monthly then; a daily
   one and the prepaid credit since, §5).
4. The five-minute limit stays for now. Part 1 shows how long real changes take, and
   the paid Vercel plan raises it if they need longer.
