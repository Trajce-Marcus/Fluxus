# Testing and deploying a solution — guiding design

Discussed with the user 2026-12-30, who called it "the right handling", while
expecting it to be difficult. **Not a build spec, and nothing here is built.** It
records the principles and what is still open. The detail is worked out in its own
session, which turns this into two specs: the test operation, then cloning and
deploying.

## 1. Why

- A saved change to a model is live at once in every operation of the solution.
  Pages are not: they are published. So a half-finished workflow change reaches
  real people.
- There is nowhere to try a workflow without touching real records.
- Two people saving the same item: the last save wins, and the first one's change
  is lost with no warning.

## 2. The idea

1. **Clone** the solution and make a **test operation** on the clone.
2. Change and test there. Real operations run the original, so they see nothing.
3. If anything was deployed since the clone was made, **bring it in**, and test again.
4. **Deploy**: the clone's changes go into the original, and its real operations
   have them.

A solution holds the model, pages and roles. An operation holds records, people, its
apps list and its app menu. So changes are found by comparing solutions, not
operations, except for §6.

A brand-new solution nobody uses yet needs no clone: work on it directly, with a test
operation beside it.

## 3. Principles

- **Solutions are worked on where they run.** Dev is for changes to the platform
  itself; solutions and configuration are built, tested and run on the one platform
  (the user). For now, dev is that platform.
- **A test operation is an ordinary operation.** Same server code, its own records.
  What already keeps two operations apart keeps a test away from real data.
- **Once a solution has a real operation, changes reach it only through a clone.**
- **What was tested is what goes live**: hence step 3 before step 4.
- **Not another Git** (the user). Three actions: clone, bring in, deploy. No clones of
  clones, no history of every save, no merging inside an item.
- **A clone is short-lived**, one per piece of work, and expires once deployed.
- **People and ordinary records never move** between operations by a deploy.

## 4. The test operation

- Made from one dialog: a name, which **test users** (one or more per role), how many
  **dummy records** of each record type, or a copy of records from a real operation.
- **Test users are ordinary users** on plus addresses of one inbox
  (`you+inspector@gmail.com`), so they can sign in to the real app. The dialog asks for
  the inbox: Yahoo has no plus addresses.
- **Dummy records come from doing the create activities**, not from writing records
  directly. Their email fields get plus addresses too. A hook may refuse a made-up
  value, and records start at the first status.
- **A copy of real records** shows what a change breaks, which dummy ones cannot: they
  are made by the new version, so they always fit it. Copied with the same ids, with
  what they are linked to. Every email address is swapped for one of the tester's, the
  same one each time, or an activity would email a customer.
- **Emails are sent as normal.** Each operation has its Messages list; nothing extra.
- **Any number, for any use, for as long as wanted**: one per tester or shared. One on
  a clone ends with the clone.
- **Expired, not deleted**: nobody can open it, and it is out of the lists.
- **Marked as a test**, so that it is kept out of the lists of a real organisation's
  Console people, its PDFs are free test documents everywhere, and its records do not
  block removing a record type.
- The solution's builders may make one; today only an organisation admin may create an
  operation.

A testing view for workflows comes later, on top of this: switch user without signing
in, see what happened and why something is not offered, undo.

## 5. Finding the changes

A clone keeps every id, and pages keep their paths. The platform keeps a **starting
copy**: the solution as it was when cloned. Each item is then compared three ways.

| Compared with the starting copy | Result |
|---|---|
| Changed only in the clone | goes in |
| Changed only in the original | stays, and is brought into the clone |
| Changed in both | the person sees both and picks one |
| In one and not the other | in the starting copy: it was deleted. Not in it: it was added |

- An **item** is one attribute, record type, activity, workflow, function, role,
  document template or page.
- The combined model goes through the whole-model check every save already goes
  through. That catches a missing attribute, not faulty logic; testing again does.
- A renamed id looks like a delete and an add.
- **Early warning.** Nothing logs changes as they happen. When an item is opened, the
  platform compares it in every other clone with that clone's starting copy, and says
  who else has changed it. It sees saved changes only.

## 6. What lives in the operation

- **Values written in the model**, such as a dropdown's choices, are part of their
  item and go with it.
- **Lists kept as records** (areas, defect codes) belong to the operation. A record
  type is **marked as a list** in the solution; deploy then shows what was added,
  changed or deleted, to tick. Records added in the real operation meanwhile are left
  alone. With several real operations, the person picks which receive them.
- **The apps list and app menu** go the same way.

**An exception to two rules.** Records change only through activities, and nothing sets
a record's id. A list record must keep its id to stay linked, so deploy writes it
directly, for record types marked as lists only, with an entry in its activity history.
Proposed by Claude, agreed by the user 2026-12-30.

## 7. Tried so far

Throwaway scripts on the server's own code and an in-memory database, 2026-12-30.
Worked:

- copying linked records and apps into another operation with the same ids, the
  original untouched, a made-up person refused on the real one;
- two operations of one solution using different versions of its model side by side;
- listing added, changed and removed items between two versions of a model;
- saving a model under another solution's id with every item id kept;
- one person's items deployed alone, and refused when they needed another's attribute;
- swapping email addresses in copied records;
- a copied record made before a change showing a fault in the new version.

**Not tried:** the three-way comparison, two clones that clash, deploying pages, lists
or apps, dummy records on a real model, a sign-in code to a plus address, files on
copied records.

## 8. Open, for the next session

Start by trying the three-way comparison with two clones, a clash included. It is what
the rest depends on.

1. **Existing records that need changing** when the model does, such as a renamed
   status. Perhaps a one-off activity at deploy, tried on a copy first. The hardest
   part, and the same open problem releases have (BLUEPRINT *Versioning and upgrades*).
2. Whether saving on an original with real operations is refused or only warned about.
3. How a list record is matched when the same area was added in both places, under two
   ids.
4. A list record deleted in the clone that real records still point to.
5. Two real operations on one solution always change together. Letting each choose when
   is what releases are for; how the two fit.
6. Attachments: an attachment's id is unique across operations, so a copied record's
   files need rows of their own.
7. Undoing a deploy.
8. Two people sharing one clone can still overwrite each other: a warning on save.
9. Where the starting copy is kept, and the marks for test, expired, clone and list.
   New storage, so agreed with the user first.
10. A hook in a test that adds a user adds them to the real organisation.
11. Our email service reaches only verified addresses until Amazon grants production
    access, and whether a plus address counts is unconfirmed.

## 9. Considered and dropped

- **Testing in memory**: PDFs, files, users and hook-started activities do not work
  there, so a pass could still fail for real.
- **A copy of the whole database**: brings every organisation's data, still sends
  emails, ties us to one provider.
- **One solution with a saved and a deployed version**, and **separate sets of changes**
  on top of it: a clone does both jobs, and an operation already belongs to one
  solution, so a test operation on a clone needs nothing new.
- **One person at a time**, or **authors agreeing not to overlap**: the user ruled both
  out as unworkable.
- **All of a test's emails to one inbox**: not needed (the user).
