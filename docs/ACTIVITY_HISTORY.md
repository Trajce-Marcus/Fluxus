# Activity history component — spec

**Status: built, cold-reviewed and cold-tested 2027-01-01; tried by the user on the inspections Job page the same day.** Not yet tried on a phone.
It began from the requirements in [ACTIVITY_HISTORY_COMPONENT](ACTIVITY_HISTORY_COMPONENT.md); where the two differ, this file holds. Details that
are Claude's suggestion are marked *(suggested)*.

## 1. What it is

A standard page component, `ActivityHistory`. It shows the activity history of one record, newest first. **An expression the
page's author writes says which activities it shows.** Users can search them and turn them on and off.

**It knows nothing of who is looking or what page it is on** (the user, 2027-01-01). It works the same on any page, public ones included.

It only reads. Adding a note is an ordinary activity started from an ordinary button, and the component shows it
straight after, because a page loads its components again after every activity.

Not in it: a text field to type into, live updates, unread markers, telling people about new entries, entries from several
records, editing or removing an entry, and the activity history of an app's own record.

## 2. What the author sets

| Property | | |
| --- | --- | --- |
| `title` | text | |
| `record` | data | the record's id, usually `context.record.id`. Blank shows nothing |
| `activities` | data, worked out on the server | an expression answering a list of activity ids |
| `search` | setting | show the search box |
| `emptyMessage` | text | shown when there are no entries |

**The expression** is ordinary FluxScript, written in the page builder's expression dialog. It can depend on who is looking, the
record and the app:

```
iif('role_admin' in context.user.roles,
    ['act_log_jobs', 'act_cancel_jobs'],
    ['act_cancel_jobs'])
```

- **The server works it out, never the browser** (§5), so what it leaves out is never sent. Nor is the expression: it names roles and
  conditions, which the browser never receives for actions either (BLUEPRINT *Access*).
- It reads `context.user`, `context.app`, and `context.record`, **which here is the stored record the component is about**, with all its
  fields. In the page's other expressions `context.record` is the answer of the page's record GET. It may query `records`,
  read only. It may not use `context.page`, which exists only in the browser, `invoke` or `services`: the expression dialog and
  `validatePage` refuse them. Otherwise `context.page` would quietly read as null on the server and give the wrong list.
- It has a script's ordinary limits: 1 second, 10,000 rows, 100,000 steps.
- Blank, null or an empty list shows nothing. An expression that fails, or answers something other than a list of texts, shows
  no entries, and the page shows the error. It never falls back to showing everything.

**Every attribute of a listed activity shows**, those a hook added included (the user, 2027-01-01). To keep something from someone today, the
author leaves out the whole activity.

**What the platform writes never shows**: any key starting `system_`, and the warnings a person accepted.

**Hiding attributes is for later, if it is needed** (the user). An item of the list could then be `{ activity: '…', hide: ['reason'] }`
beside the plain ids, so pages written now would go on working. Hiding has one catch: an attribute added to the activity later shows until
someone hides it.

**Where it is stored.** In the slot, under a key of its own beside `dynamicProps`: `serverProps`, for properties the
server works out. The component's description marks such a property with its own kind, `server-data`. So the browser's page code never
meets it, and the server takes `serverProps` out of every page it sends (`withoutAuthoring`, used for signed-in users and visitors alike)
without knowing any component. The page editor shows it among the data properties and keeps it there.

**Its check** is one function, used by the dialog and by `validatePage`: an ordinary expression with the three things above refused, and
no warning about reading records directly. `validatePage` also warns about a text starting `act_` that is no activity in the model
*(suggested)*. It only warns, because the entries of a deleted activity are still worth showing.

## 3. What the user sees

- **An entry**: the activity's name, the person, the date and time on the viewer's own clock, then its attributes, each
  with its label. Photos as thumbnails and files as links, opening as they do everywhere else.
- **Attributes** come in the order the activity defines them, then any a hook added. A composite shows a line per cell. An empty one is left out. One the person could not
  provide reads "can't provide", with their reason, as in the workbench.
- **Values are written for people**: dates, times and numbers as in lists, by the attribute's type. One with no type in the model, such as one only
  a hook adds, is written by what the value looks like (`formatValue`). A geopoint is its two numbers on one line.
- **A reference** is the other record's name, as it is today, never its id. One deleted since reads "Deleted record". One with no name to show, because the name is
  blank, the model does not say which field names it, or it is an app's record, reads "Record". This holds inside a composite and for several references too.
- **A record a hook put in an attribute** is shown by its name only. Such a value is stored as a pointer, as the whole record with every
  field, or, from a GET's answer, as an object of its id and fields. The server sends none of these. The last looks like any other object, so
  every object with an `id` is taken for a record (§10).
- **A choice from a list** shows the value that was saved, which for some lists is a code and not the words the person chose. The words are not
  saved today; accepted for now (the user).
- **A button per activity**, which hides or shows it, all on to start with. There is one for each listed activity the record
  has an entry of, and none when that is only one *(suggested)*. An activity turned off earlier that has no button now counts as on.
- **Search**: a box that looks through every entry the user may see, not only the ones loaded so far. It asks the server
  once typing pauses, from two characters, as the record picker does.
- **More entries**: §6.
- **It keeps its place**: the search and the hidden activities are kept in the browser tab, by app, place on the page and record, as
  `Calendar` keeps its own. Without this they would be lost each time an activity is done. What was loaded goes back to
  the newest entries, where the new one is. This happens whenever the page loads its components again, which a change on the page does too.
- **Messages**: none yet, "No activity yet." unless the author wrote their own; nothing found, "Nothing matches."; every button off, "No activities are turned on."
- **On a phone**: one column, the search box full width, the buttons wrapping under it and big enough to tap, photos
  three across. The sizes are PHONE_VIEW's. It keeps its height while it loads (`heldHeight`), so the page does not jump.

**An activity renamed since**: an entry keeps the name it was saved with, as in the workbench. Its button has
today's name, or the newest entry's when the activity has been deleted. An attribute has the label the model gives it now, or its key
when the model does not have it.

## 4. People

An entry holds the id of whoever did it. The server turns it into a name from `users`, for this organisation only.
People's rows there are never deleted, so this works for someone who has left.

| The entry's author | Shows |
| --- | --- |
| a user | their name |
| a user with no name set | "Unnamed user", never their email |
| a hook (`automation`) | "Automation" |
| a visitor on a public page, whose id is their email | the name of the user with that email if they have since become one, otherwise "Visitor" |
| an id that matches nobody | "Unknown user" |
| nobody, or `demo`: saved with no sign-in | nothing |

**Only the name is sent**, never the author's id or a visitor's email.

**A fault fixed with this: only the `default` organisation's people would have been found.** An entry holds the person's sign-in id, and that id was written on their
row in `users` when they first signed in, but only in `default`. In any other organisation
everyone would have read "Unknown user". It is now written on the person's row in every organisation that has their email (`bindAuthUser`). Entries already saved
then find their names, for each person once they have signed in again. It also turns those people from *invited* to *active* there, which is what they are.

Names show to everyone who can see the component. Hiding them belongs with hiding attributes (§2), for later.

## 5. How it asks the server

**A call of its own, `page.activityHistory`**, beside `page.activities`, which says what actions a record offers.

It is not a GET, although [PAGE_RECORD_DATA](PAGE_RECORD_DATA.md) §6 expected one. A GET would need scripts to read activity history, and every author to write the
names, the search and the loading by hand. Each GET also leaves an entry on the record, so every search would add one
to the list being searched. This call leaves no entry, as `page.activities` and `activities.activityValues` leave none.

It does extend PAGE_RECORD_DATA's rule that a page gets only what a GET returns or what an activity needs to start. The rule gains
a third item: **or what a placed `ActivityHistory` was set to show.**

**It is asked with** the operation, the app, the place on the page (the slot's id), the record's id, the activities turned
off, the search text, and the last entry already shown. **The browser never says which activities are allowed.**

**What the server does, in order:**

1. Checks the app and that the caller may run it, as for every call through an app (`callAccess`).
2. Checks that the caller may read the record, by its type: otherwise "Record access denied". An app's own record is refused the same way.
3. Takes the `activities` expression from that slot of the app's **latest published page**. No such slot, or another component in it: "This page has
   changed. Please reload it."
4. Works out the expression, for this caller and this record.
5. Takes the entries of the activities it answered, less those turned off.
6. With no search, takes one part now. With a search, keeps them all until step 8.
7. Takes out what the platform wrote, and adds labels, people's names, the names of referenced records, and the files' details (`fillStoredFiles`).
   An entry holds only a file's id, so its name is known only from here.
8. With a search, searches what is left (below) and takes one part.

The expression is worked out again on every call, a search and Show more included, so a change of role or of the record's state counts at once.

**Search comes last, so it cannot reveal anything the user could not see.** It looks in the activity's name, the
person's name, and the attributes: text, choices, numbers, file names, names of referenced records, and the reason for a value not provided.
Numbers match as saved, so `2400` and not `2,400`. Capitals do not matter. The search text is at most 200 characters. Dates are not searched *(suggested)*: they are written on the viewer's clock, which the server does not know.

**It travels in a request of its own**, as the assistant's calls do, not in a batch with the page's others: they share one address line, which has a
length limit, and the preview's expression could fill it.

**It answers** the entries (id, activity, name, time, person, and for each attribute its key, label, type and value), whether
there are more, and the listed activities this record has, with their names, for the buttons.

**In the Console's preview** no app is open and the page may not be published, so the browser sends the expression itself, up to 4,000
characters, as the DSL Editor does (`scripts.query`). This is allowed only with no app named, which only the operation's admins may do, and they
can already read the whole record and run any read-only script. With no app there is no `context.app`, so an expression that reads the app's
definition can show less in the preview than in the Runtime.

**On a public page** a visitor may use it, for the one record of their session (`requireSessionRecord`). It joins the short list of calls a
visitor may make (`VISITOR_CALLS`). The expression decides what they see, as for anyone.

**The record's id comes from the browser**, as it does for a GET, so a changed browser can ask about any record of a type the caller may read.
It gets what the expression answers for that record and no more. When read conditions are built, they apply to this record as
to any other, and to the expression's queries as to a GET's.

**Two things an author should know:**
- The name of a referenced record shows even to someone who may not open that record, as on an activity's form.
- A photo arrives with its details, including when and where it was taken, as photos on a page do today.

## 6. Loading a part at a time

**The newest 20, and a Show more button** that adds the next 20 below (the user, 2027-01-01). The wider discussion about lists
that keep growing is still to come, and this does not settle it for other lists.

- The browser sends the id of the last entry it shows, not a page number, so an activity done meanwhile
  neither repeats an entry nor skips one. The server finds it in the whole stored list,
  before leaving anything out, so the place holds even if the expression's answer has changed since. An entry's position would also work, but would tell the user how many they are not being shown.
- **Newest first goes by position in the stored list**, not by the time: an activity and those its hooks start can share a moment.

**What it costs the database.** A record's activity history is one list inside its row, so the database opens all of it however
little is asked for. With no search, only one part travels from the database to the server. With a search, all the listed activities'
entries do, with their file details and the names of the records they refer to, and the browser still gets one part. The user does not expect this to be slow, and nor does Claude
for hundreds of entries. It has not been measured, so the build includes a quick check. If it proves slow, the answer is how activity history is stored, which is a
decision of its own. The `rpt_` tables are left alone.

## 7. What it shares with the workbench

- **How an entry is drawn** is one piece in page-runtime: name, person, time, a line per attribute, and room underneath. **Only the drawing is shared.** For the
  component, the server prepares the lines. The workbench goes on preparing its own from the whole entry (`displayRows`), so it looks the same: attributes by
  key, unformatted, `system_log` among them, and below them the values not provided, the warnings and the messages. `ValueCell` moves to
  page-runtime.
- **People's names in the workbench** (approved by the user, 2027-01-01). It shows the first 8 characters of an id today. `records.get` answers, beside the record, the
  names of its entries' authors by id, worked out by §4's table, except that a visitor shows as their email, which an admin can read already.
  The client keeps them beside the record it read.
- The workbench lists the oldest entry first and the component the newest. That stays.

## 8. Building it

1. **A quick check of the speed**: a made-up record with 1,000 entries, files and references among them, on a test database, with and without a search.
2. **Sign-in ids in every organisation** (§4), tested with an organisation that is not `default`.
3. **Server**: `page.activityHistory`, working out the expression, the names, and the labels of referenced records, taken out of `activityValues` so that both use one
   piece of code. It reads only each record's id, type and fields; today's takes the whole row, activity history included. Also `serverProps` taken out of the pages sent.
4. **Client and page-runtime**: the client's call; the component, its place in the component lists, and the shared entry. The container gives the component the call with its slot already filled in, as it gives `RecordActivities`
   its own. Scripts cannot use it.
5. **Console**: the component in the page builder's lists, the `server-data` property in the editor, and §2's check in the dialog. The scripts that
   check stored pages (`check-pages.ts`, `check-query-filters.ts`) learn `serverProps`.
6. **Workbench**: the shared entry, and the names.
7. **Cold test**, then the user tries it, on a phone too.

**What the tests must show:**

- An entry of an activity the expression did not answer, and every `system_` key, are absent from the **server's answer**, not just from the screen.
- Searching for a word that is only in one of those finds nothing.
- Two people with different roles, on the same page and record, get what the expression says for each.
- A call that names an app and also sends an expression is refused.
- An expression that fails, or answers something other than a list of texts, gives no entries.
- A caller who may not read the record's type gets "Record access denied", and a visitor gets their own record only.
- Every row of §4's table, in an organisation that is not `default`. No author's id and no visitor's email is in the answer.
- The expression is in no page the Runtime receives, a public page included.
- A record a hook put in an attribute is answered as its name, with none of its fields.
- A file is found by its name.
- Show more, with an activity done in between, neither repeats nor skips an entry.
- Opening, searching and loading more leave no entry on the record.

**Other specs it changes**, agreed by the user (§9): PAGE_RECORD_DATA (§2's rule, §6),
[PUBLIC_ACCESS](PUBLIC_ACCESS.md) (§7.2, the visitor calls), [RECORD_READ_CONDITIONS](RECORD_READ_CONDITIONS.md) (§4: one more place that
checks the record, when those are built), and the page-runtime, server, client, console and workbench SPECs.
The BLUEPRINT has it since 2027-01-01.

**First use**: the Activity history tab on the office's Job page in the inspections solution (2027-01-01). What a note holds is still to be designed, in that solution's docs.

## 9. Decided by the user, 2027-01-01

1. **The newest 20, with Show more** (§6).
2. **A call of its own**, which leaves no entry when someone reads the activity history (§5).
3. **The workbench shows people's names** instead of ids (§7).
4. **The names** `ActivityHistory`, `page.activityHistory` and `activities`.
5. **No assumption about where it is used or who looks** (§1). This replaced a setting for hiding names on pages customers see, and the
   question whether public pages may have it.
6. **An expression says which activities show** (§2), in place of ticking them in a dialog.
7. **Every attribute shows for now.** The requirements had the author pick the attributes. Hiding some is looked at later, if it is needed.
8. **Sign-in ids are saved in every organisation that has the person's email** (§4), as part of this build.
9. **Choices from a list show the saved value** (§3), accepted for now.
10. **The names** `serverProps` and `server-data` (§2).

## 10. Settled while building

- **Speed** (§6): on a made-up record with 1,000 entries, each with a file and a reference, on a test database in memory, the newest 20 took about 7 ms and a search about
  35 ms. A real database adds the time to send the entries.
- **An expression that fails** says why only in the Console's preview. Through an app the page says "The activity history could not be shown — its
  list of activities failed", and the reason goes to the server's log, because it can quote the expression.
- **A composite's line** is labelled with both names, "Visit: Note". A file whose details are gone reads "File not found".
- **A reference inside a composite** can only come from a hook today: the model does not allow a reference attribute there.
- **An object a hook makes itself, with an `id` that is no record's**, reads "Deleted record" rather than its contents. The other way round would
  send another record's fields, which the cold test found happening with a GET's answer.
- **An activity in no workflow any more** counts as in the model, not as deleted.
- **After an activity the component asks once.** The container tells it when its data was loaded again (`loads`).
