# Activity history on a page — requirements

**Status: requirements, agreed with the user in discussion 2027-01-01. Built the same day.** The
spec is [ACTIVITY_HISTORY](ACTIVITY_HISTORY.md), and it holds where the two differ. Changed since, by
the user: an expression says which activities show (1), and every attribute of them shows, with hiding
left for later (2).

## What it is for

A standard page component that shows a record's activity history, as the workbench does,
but only the activities the author picks. The first need is notes: a phone call with a
customer, something seen on a job. A note is an ordinary activity (Log, say, with a type,
text and photos) started from an ordinary button, and this component is where it is read.
The same component shows what was done to the record: booked, cancelled, report sent.

It is for the screens people use now. The wider idea of a chat in place of most screens is
in the [BLUEPRINT](BLUEPRINT.md) (*A chat in place of most screens*) and is **not part of this**.

## Requirements

Agreed with the user:

1. **The author picks the activities it shows.** Nothing else ever appears. What the
   platform writes (a page's reads, automation) shows only if its activity is picked.
2. **For each activity, the author picks which fields show.** A customer may see that a
   job was cancelled and not the office's reason.
3. **Users can turn the picked activities on and off**, and only those.
4. **Users can search** the entries they are allowed to see.
5. **Each entry shows** the activity, who did it, when, and the picked fields, photos and
   files included. Newest first.
6. **The server does the choosing and the searching.** An entry or a field the author did
   not pick never reaches the browser, and a search never reveals one.
7. **It loads a part at a time.** A long-running record gathers hundreds of entries.
8. **People are shown by name**, looked up from the id the entry holds.

Not in this: a text field to type into, live updates, unread markers, telling people
about new entries, entries gathered from several records, editing or removing an entry
(activity history is never edited).

## What is there today (checked in the code, 2027-01-01)

- **The workbench's history** is `ActivityHistoryList.tsx` and `ActivityCard.tsx` in
  `packages/workbench/src/components/`. The user expects much of it to be the same. It
  orders fields as the activity defines them, flattens composites, and draws photos, files,
  waived values and messages sent. The workbench already imports from `page-runtime`, never
  the other way round, so anything shared has to live in `page-runtime`. The card uses the
  workbench's own context, so it cannot be moved as it is.
- **The workbench does not show names**: it shows the first 8 characters of the user id.
  `users` (per org) has `auth_user_id`, `name` and `email`, and its rows are never deleted,
  so an id can be looked up. Sharing that with the workbench would fix it there too.
- **A page cannot read activity history.** The server loads records without it, and scripts
  see fields only. [PAGE_RECORD_DATA](PAGE_RECORD_DATA.md) §6 left this for when a page
  needed it; this is that page. Through an app the browser never gets a whole record (§1 there), and that stands.
- **A page's reads leave entries.** A GET about a record writes an entry on it, so opening
  a page adds one. This is why activities are picked, not left out.
- **An entry also holds the platform's own values**: `system_log`, `system_messages`,
  `system_users`, `system_outcome`. None should show unless the spec decides so.
- **Activity history is one list inside the record's row** (`records.activity_history`), so
  the database has to open the whole list to return part of it. The `rpt_` tables hold
  copies, but reporting is parked: leave them alone.

## For the spec to work out

- How the component asks: a GET that can read activity history, or a call of its own. Either
  way the server takes what is picked from the published page, not from the browser, and
  checks that the caller may read the record.
- Who is named for entries with no ordinary user: automation, a visitor on a public page,
  old entries with no author. And whether a customer sees staff by name.
- What search covers: the fields shown, and the person and activity names too?
- An activity picked on the page and later deleted or renamed in the model.
- **Loading a part at a time** touches a discussion the user wants to have separately, on
  lists that keep growing, with a few simple methods for every list. Raise it with them
  before choosing a method here.
- How it looks on a phone ([PHONE_VIEW](PHONE_VIEW.md)).
- Its name.

## First use

Suggested by Claude: the office's Job page in the inspections solution, with a Log activity
added to the job's workflow. That activity is the solution's, so its details go in the
solution's docs. Check with the user which types of note they want (phone call, and what else).
