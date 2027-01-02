# Booking by slots: history

**Replaced on 2027-01-02 by booking by hours: [BOOKING](../BOOKING.md).** The slots, their record type and their activities are gone from dev. Kept as it was. What the
platform gives (§8) has the same numbers in the new spec.

**Status: agreed with the user 2026-12-31, reviewed by a separate agent, and built the same day: the
platform's part, and the booking itself in `inspections-dev`** (§10). It takes the place of a scheduling
service on the platform ([SCHEDULING](../../../../docs/SCHEDULING.md), parked). The name Booking Slots
and the codes AM1 to PM3 are the user's. The other names are Claude's.

## 1. How it works

- **Each inspector has usual working days**, such as Monday, Tuesday and Thursday. Each of those days
  gets four booking slots: AM1 at 7:30, AM2 at 10:00, PM1 at 12:30 and PM2 at 3:00. A booking slot is
  an ordinary record: one time at which one inspector can take a job.
- **The slots are kept two weeks ahead** by a small check as a customer opens their job, or the office
  or an inspector opens the calendar. Whoever comes first that day sets it off, and nobody has to
  press anything.
- **Inspectors look after their own availability**: their usual days, days or part days off, extra
  days and extra slots. The office can do the same for any of them.
- **A fifth is added by hand**, AM3 or PM3, with its own start time, on a day when the jobs are
  short enough. Five a day is the most.
- **The first booking sets a day's area.** Another customer is offered that day only if every
  job on it is within 30 minutes' drive of theirs.
- **A customer picks a time from a list**, "Tuesday 12 January, late morning". They are told the
  part of the day, never the exact time.
- **Booking fills the slot.** Changing the booking frees it and fills another. Cancelling the job
  frees it.
- **A day off closes the slots.** Jobs already booked on that day are listed for the office, and
  a person moves them.
- **The office can put any job in any free slot**, whatever the travel, and a longer job in two.

No time ever moves by itself. For 2-hour jobs half an hour apart, four slots a day come to the
same times the parked service would have worked out.

## 2. Agreed with the user

- **The slots are AM1, AM2, AM3, PM1, PM2 and PM3** (2026-12-31). The third of each is optional,
  and a day has five at most.
- **Customers see the part of the day in words**, and it is indicative: early morning, late morning,
  early afternoon or late afternoon.
- **Customers change their own booking**, as a new attempt at one, but not within 3 days of the
  booked time. Closer than that, they contact the office.
- **They are emailed each time**, as a reminder that is easy to find on a phone.
- **The hours are on the job**, not the job type, and start at 2. Working them out from the house,
  and the price from them, waits for Nick's list of fields.
- **A job longer than 2 hours takes two slots, and the office books it.**
- **Nick nominates the days he works**, and may vary them, as there is not enough demand for every day.
- **The slots are kept two weeks ahead by a check when a customer uses the booking system**
  (2026-12-31): once a day at most, and not on a day when nobody uses it. It is one function that can
  be called from anywhere, such as when the office looks at the schedule.
- **Inspectors enter their own days off**, with a type of leave and no approval, even over a
  booking. Everyone with the Admin role is emailed (the user's idea, in place of a stored address).
- **Everything that booking needs is in this spec** (2026-12-31), including inspectors updating their
  availability and changing which types of job each one does.
- **All of it is built in this solution**, except what any solution can use, such as the time zone and
  driving times (§8).
- **A page can start something as it opens** (2026-12-31), which is how the check runs.
- **Driving:** 30 minutes between a day's jobs; an hour from home to the first and from the last
  to home. A job in between is not checked against home.
- **Up to two weeks ahead** (Nick, 2026-12-31).
- **Booked or not booked**, with nothing tentative.
- **Instructions have nothing to do with scheduling.**

Claude's proposals, agreed 2026-12-31:

- **See additional days**, for a customer whom none of the first times suit. The user worded it (§4).
- **The office picks a free slot** when it schedules a job, instead of typing a date and time.
- **Edit Job**, to correct a job's address, hours or instructions.
- **Emails to the inspector** when a job is booked with them, moved to someone else or cancelled, and
  **to the customer** when their booked job is cancelled.

Raised by the review, and agreed as Claude recommended, 2026-12-31:

- **Notice:** customers are offered times from the day after tomorrow, so that nobody books at 11 at
  night for 7:30 the next morning. The office can still book tomorrow. It is a number in the settings.
- **Only customers have Book and Change Booking.** The office uses Schedule, which can pick any free
  slot. It does not show which days have jobs nearby; the Schedule page has their addresses.
- **Edit Job emails the inspector** when the job is booked.

## 3. Records

**`rt_booking_slots`, Booking Slots.** Read by Admin and Inspector.

| Field | Type | |
| --- | --- | --- |
| `inspector` | ref → `rt_inspectors` | |
| `day` | date | |
| `part_of_day` | text | AM1, AM2, AM3, PM1, PM2 or PM3. An inspector has each only once in a day |
| `starts_at` | datetime | |
| `job` | ref → `rt_jobs` | blank while it is free |
| `closed` | text | blank while it is open; otherwise the type of leave |
| `work_day` | text | the inspector and the day in one text, so that a script can ask about a whole day. Set by the scripts, never shown |

**New fields:**

| Record | Field | |
| --- | --- | --- |
| inspector | `home` (text) | their home address, on Create and Update Inspector. Blank: the drive from home is not checked. Never shown to a customer |
| inspector | `job_types` (text, several) | the types of job they do, ticked on Create and Update Inspector, at least one. Customers are offered them for those only |
| inspector | `work_days` (text, several) | the weekdays they usually work, ticked on Create Inspector and Set Working Days. None: no slots are made for them, and their days are opened by hand |
| inspector | `open_until` (date), `open_weekdays` (text, several) | how far ahead their slots have been made, and for which weekdays. Set by the scripts |
| enquiry, job | `duration_hours` (decimal) | 2 to start with. Quote and Requote ask for it, and Accept Quote copies it to the job |
| job | `part_of_day` (text) | the slot's code. Blank on a job scheduled before slots existed |

The job keeps its `inspector` and `scheduled_at`, now filled from the slot, so the pages and the
inspection steps that use them do not change.

**In words, for customers:** AM1 is early morning, AM2 and AM3 late morning, PM1 early afternoon,
PM2 and PM3 late afternoon.

**What the business may want to change is in two functions** (§12), so each change is one edit in the
Console. `bookingSettings()` has the two weeks (four at most), the notice, the 30 and 60 minutes, the
3 days, the 2 hours, and a usual day's slots with their start times. `jobTypes()` has the types of job, for the enquiry's Service and
the inspectors' tick boxes alike.

### How the slots are made

**One function does it, `topUpSlots()`, and any activity's hook can call it.** It looks at `open_until`
on each current inspector. If that is less than two weeks ahead, it makes the missing slots on their
usual days. When nothing is missing it does nothing, so it can be called as often as anyone likes, and
the slots are made once a day at most.

| When | How it is called |
| --- | --- |
| a customer opens their job | the page starts it as it opens, and waits for it (§6), so they always see the full two weeks |
| the office opens the Schedule page or a job, or an inspector My Jobs | the same |
| an inspector is added, or their usual days change | in the hooks of Create Inspector and Set Working Days |

- **It catches up.** After days when nobody came, the next call makes all that is missing.
- **It only adds.** A slot that is already there, free, booked or closed, is left as it is.
- **Days off can be entered as far ahead as they like.** Slots not made yet are made then, already
  closed, so those days are left alone later. That is every day of the period, not only their usual
  ones, so the leave still holds if their usual days change afterwards.
- **An extra day** is opened by hand, and so is a day off that they will work after all.
- **When the usual days change**, an added day is made at once, and the free slots on a dropped one
  go. Booked jobs stay, and so do extra days opened by hand.
- **Two people at the same moment** cannot make the slots twice. The first one to move `open_until`
  makes them (§8.4).

## 4. Which times a customer is offered

Free slots from the day after tomorrow to two weeks ahead, of inspectors who do that type of job and
are between their start and finish dates:

1. On days that have jobs, when **every one of those jobs is within 30 minutes' drive** of theirs.
2. If there are none of those, on **empty days**.
3. On both, once the customer ticks **See additional days**, for someone whom none of the first ones
   suit. Beside it the form says: "These days may be subject to change. Please choose your preferred
   one anyway." It is a booking like any other. If the office has to move it, the customer is emailed.

**Home:** a slot that would be the inspector's first or last job of the day is offered only when
the customer is within an hour of the inspector's home.

When two free slots read the same to a customer (two inspectors, or one inspector's AM2 and AM3),
that part of the day is shown once. One on a day that has jobs nearby is taken before one on an empty
day, so ticking the box never sends a second inspector to the same area. After that it is the one that
starts first, and if they start together, the first inspector by name. When there is nothing to offer,
or the address cannot be found, the customer is told so and asked to contact the office.

**At Submit the server works the list out again**, so a time that has gone in the meantime is
refused and the customer picks another.

## 5. Activities

| Activity | Who | What |
| --- | --- | --- |
| **On a job** | | |
| Book `act_book_jobs` | the job's customer, if it is no longer than 2 hours; job Accepted | takes a slot from §4's list |
| Change Booking `act_change_booking_jobs` | the same; job Scheduled, at least 3 days away | the same |
| Schedule `act_schedule_jobs` (today's) | Admin; Accepted or Scheduled | picks from every free slot, and a second one for a longer job, instead of typing a date and time. Nothing insists on the second, but it has to be the next slot after the first (the user, 2026-12-31): the job starts when the first one does |
| Cancel Job `act_cancel_jobs` (today's) | as today | also frees its slots, and tells the customer and the inspector (§7) |
| Edit Job `act_edit_jobs` | Admin; Accepted or Scheduled | address, hours, instructions. The booking stays as it is, and the inspector is told (§7). Nothing checks a new address against the day's other jobs |
| **On an inspector** | | |
| Create and Update Inspector (today's) | as today | gain the home address, refused if the map does not know it, and the types of job. Create also asks for the usual working days |
| Set Working Days `act_set_working_days_inspectors` | an Admin, or the inspector themselves | the weekdays they usually work, with the present ones already ticked |
| Open Days `act_open_days_inspectors` | the same | an extra day, or a day off they will work after all: first and last day, up to two weeks at a time |
| Add Days Off `act_add_days_off_inspectors` | the same | first and last day, up to four weeks at a time, and the type of leave; for part of a day, or a single slot, which of AM1 to PM3. The Admins are emailed when an inspector enters their own (§7) |
| Add Slot `act_add_slot_inspectors` | the same | day, AM1 to PM3, start time. A slot that is already there and free takes the new start time, and opens again if it was closed. Refused if it is booked, or if the day would have both AM3 and PM3 |
| **On a slot** | | |
| Book a Job `act_book_booking_slots` | Admin; the slot has not started, and the inspector works then | from a free slot on the Schedule page: picks a job that is waiting for a time (Accepted), and for a longer one the next slot after this. It then starts Schedule on that job, so the checks and emails are the same |
| **On an app itself** | | |
| Check Booking Slots `act_check_booking_slots` | whoever may use the app, when slots are missing | calls `topUpSlots()`. The page starts it, and nobody presses it. Its entry goes on the app, not on a job |

**Where each one is listed.** An app starts only what is on its page's list, and a call about a record
needs the activity in that record type's workflow. In the wrong place it is refused.

| | Record map | In the workflow of | On the lists of these pages |
| --- | --- | --- | --- |
| Book, Change Booking | UPDATE | Jobs | the customer's Job |
| Edit Job | UPDATE | Jobs | Job |
| Set Working Days | UPDATE, so that the present days come ticked | Inspectors | Inspector, My Jobs |
| Open Days, Add Days Off, Add Slot | none | Inspectors | Inspector, My Jobs |
| Check Booking Slots | none | no record type, so that it is the app's own | the customer's Job, Schedule, Job, My Jobs |
| `act_list_times`, `act_list_free_booking_slots` | GET | Jobs | none needed: the forms of Book, Change Booking and Schedule ask them |
| `act_list_bookings_to_sort_out` | GET | Jobs | Jobs |
| Book a Job | none | Booking Slots | Schedule, Inspector |
| `act_list_booking_slots`, `act_list_trips` | GET | Booking Slots | Schedule |
| `act_list_own_booking_slots`, `act_list_own_trips` | GET | Booking Slots | My Jobs |
| `act_list_waiting_jobs`, `act_list_second_slots` | GET | Booking Slots | none needed: the form of Book a Job asks them |
| `act_get_own_inspector` | GET | Inspectors | My Jobs |
| `act_get_inspector_page`, `act_list_inspector_booking_slots`, `act_list_inspector_trips` | GET | Inspectors | Inspector |

Booking Slots and the Schedule page each need a new workflow, `wf_booking_slots` and
`wf_app_pages_calendar`.

**Why the office picks a slot too:** every booked job is then in a slot, so a customer can never be
offered a time the office has already used. For an odd time, the office gives a free slot that start
time, then picks it.

**Why tick boxes, and not a page of job types against inspectors:** the Inspectors list shows each one's
types beside their name, which gives a small team the same picture with no page to build.

**Nothing checks that a day's slots leave room for each other.** Whoever adds or moves one sees to
it: for five short jobs, the others may have to move as well.

**Why Edit Job:** nothing can correct a job's address today, and instructions, which are
a note to the inspector about the job, are only on the Schedule form. They move here.

Jobs scheduled before this hold no slot. On dev they are test jobs, and the office schedules them
again. The inspectors there now are offered to nobody until the office ticks their types of job and
sets their usual days. Whoever is to hear about days off needs the Admin role in that operation.

## 6. Pages

| Page | Change |
| --- | --- |
| Customer's job | the day and part of the day; Book or Change Booking, which appears by itself, as the buttons on their enquiry do (`RecordActivities`); beside it a line saying what they can do, `{{ context.record.note }}` |
| Customer Portal | the Jobs list's Appointment column shows the day and part of the day |
| Schedule (new, office; called Calendar until 2027-01-01, still `pages/calendar`) | a drawn calendar ([CALENDAR](../../../../docs/CALENDAR.md) §4): booked jobs and time off from four weeks back, free slots and drives from today. A booked job opens the job; a free slot starts Book a Job. Its app names the app that opens a job, `jobLinkId` |
| Jobs (office) | *Bookings to sort out*, above the list: jobs booked on a day since taken off, or after their inspector's finish date. One leaves it when it is moved. AM1 to PM3, beside the time |
| Job (office) | AM1 to PM3, beside the time. The buttons appear by themselves |
| Inspectors (office) | each one's types of job and usual working days, and Open. The buttons moved to the Inspector page (the user, 2027-01-01) |
| Inspector (new 2027-01-01, office) | one inspector: Update Inspector, Set Working Days, Open Days, Add Days Off and Add Slot; their details, home address among them; and their own drawn calendar, where a free slot starts Book a Job |
| My Jobs (inspector) | their own drawn calendar, above the list of their jobs; the same buttons, for their own record (`RecordActivities`, `record`: `invoke('act_get_own_inspector', {}).id`); AM1 to PM3, beside the time |

**The check:** the customer's Job, the office's Schedule and Job, and My Jobs have *Start as it opens*
(§8.6) set to `act_check_booking_slots`.

## 7. Emails and words

| When | To | Says |
| --- | --- | --- |
| Book, Change Booking, Schedule | the customer | the address, the day and part of the day, what they can still do about it, and the link to their portal |
| the same | the inspector | the job, the address, the day and start time |
| the same, when it moves to someone else | the inspector it was with | that it is no longer theirs |
| Edit Job, when it is booked | the inspector | the address, hours and instructions as they now are |
| Cancel Job, when it was booked | the customer and the inspector | which booking is cancelled |
| Add Days Off, entered by an inspector for themselves | everyone else with the Admin role in the operation | who, which days, or which part of them, the type of leave, and how many jobs are booked then |

Without the inspector's email, nobody in the business hears of a booking.

Accept Quote's email gains the agreed line "The next step is to book your inspection using the link
below." The public page's "We will contact you to book the inspection" goes. SPEC and
CUSTOMER_PORTAL change with the build: this reverses "Only the office schedules" (2026-12-29).

## 8. What the platform needs first

Any solution can use all of it.

1. **The operation's time zone**, all of [OPERATION_TIME_ZONE](../../../../docs/OPERATION_TIME_ZONE.md),
   because these scripts compare days. They were right with the clock on UTC, as on the deployed
   site. On Melbourne time, as on the user's own computer, opening the same days twice made two of
   every slot, and a day off found no days to close.
2. **Two functions in `services.time`.** `format(value, pattern)` is the formatter that page columns
   and PDFs already use, opened to scripts, and it learns the day's name (`EEEE` gives Tuesday).
   `at(day, time)` gives the moment of a clock time on a day, in the operation's zone.
3. **Driving times: `services.travel.within(address, addresses, minutes)`** gives back those of the
   addresses that are within so many minutes' drive of the first, without traffic.
   - It asks Google once, however many addresses there are (more than 50 are split up), and once more only
     when none of them could be found, to learn whether it is the first address that cannot be. With nothing to
     compare, it asks nothing and gives an empty list.
   - An address in the list that is blank or cannot be found is left out, so that day is not offered.
     If the first one cannot be found it gives null, and the script says what that means.
   - When Google cannot be asked, or takes more than 5 seconds: "Travel times are not available
     just now. Please try again later." It never guesses. The time is short because Submit asks while
     it holds the job.
   - Only addresses are sent, never names, and nothing is kept. Google's prices and terms, the
     account and its daily limit are in SCHEDULING §8.1. For Nick, the free amount should cover
     about 200 bookings a month or more (an estimate).
   - Someone signed in could ask over and over and use up the day's amount, and then nobody can book
     until the next day. The rate limits due before real customers (PUBLIC_ACCESS §4 D) must cover it.
4. **Two people at the same moment.** Nothing for an author to do. It changes `dsl`, `engine` and
   `server`, because a filter is lost today before the row is written.
   - **Two activities on one record take turns.** The first holds the record until it is saved. The
     second waits, and works from what the first saved, even if the server had read the record earlier
     in the same call. A job cannot then be booked and cancelled at once, a day opened twice, or a
     quote accepted twice.
   - **An update or delete with a filter**, `records.….where(…).update(…)`, holds the rows it finds. If
     someone is changing one, it waits, and leaves that row out if it no longer fits. The number it
     gives back is the rows it really changed. The second of two customers taking one slot then changes
     nothing, and is told the time has gone. The filter has to be written on the records themselves: a
     list kept with `let` was read earlier.
   - **If two activities each wait for the other**, the database stops one. Its person reads "Someone
     else was changing this at the same moment. Please try again.", and nothing of theirs is saved.
5. **The standard form, before customers use it.**
   - Plain words. A choice that has gone reads "Time: that is no longer available. Please choose
     another.", and a list that cannot be filled says why in its own words. Today they read "… is not
     in the datasource for 'Time'" and "Datasource error: …".
   - A list asks again only when what it asks about changes. Today picking a time asks Google again.
   - **Tick boxes.** A list marked as taking several (`multi`) is drawn as tick boxes, with those the
     record already has ticked, and its description under its label. The model allows such a list today
     and the server checks it, but the form draws a drop-down that takes one, and shows no description.
   - With it, a choice that goes takes only its own tick with it (today the whole answer is cleared),
     and several values show with commas between them, in tables (`drawCell`, which prints them as code
     today) and in the workbench's records and activity history (`ValueCell`).
6. **Starting an activity as a page opens.** A page gets a setting, *Start as it opens*
   (`openingActivityId`), beside its record GET. When someone opens an app of that page, the server
   starts the activity if its condition holds. Otherwise nothing is started or recorded, and nobody
   sees an error. The page waits for it, then opens as usual, so what it shows is up to date.
   - It happens once each time the page is opened, not when the page reads its data again.
   - If it fails, the page opens all the same, with the error in its banner.
   - It must be one of the app's own activities and ask for nothing, checked when the page is published.
   - It does nothing in the Console's preview, where opening a page must not change anything.
   - A GET cannot do this job: it is not allowed to change records, and pages repeat their GETs.
7. **Who holds a role: `services.users.withRole(roleId)`** gives the email addresses of the people who
   hold that role in the operation, for an after hook to write to. An empty list when nobody does, and
   a role the solution does not declare is refused, as `services.users.add` refuses one. People who are
   suspended are left out. Each operation has its own people, so a test operation never emails the
   real office.

Two customers far apart who take the same empty day in the same second would both get it. That is
rare, and the office can move one.

## 9. Not in this version

- Customers booking a longer job, a fifth slot added or jobs moved by themselves, the hours worked out from
  the house, a price worked out from the hours.
- A customer cancelling a booking themselves. They contact the office, which cancels the job.
- Public holidays. They are taken off by hand, as days off.
- Days and parts laid out as buttons for a customer, and looking up an address as it is typed.
- **A big team.** With all fourteen days open and four slots in ten booked, ten inspectors were no
  trouble. For a job more than an hour from everyone's home, six were fine and eight were too much for
  a script. That, or a second solution wanting the same thing, is when the parked service is worth
  another look.

## 10. Order of building

Each step is tested before the next.

1. The operation's time zone (§8.1). *Built 2026-12-31.*
2. The two time functions, and who holds a role (§8.2, §8.7). *Built 2026-12-31.*
3. Two people at the same moment (§8.4), tried by a script on a throwaway Neon branch: the tests'
   in-memory database has one connection, so there the problem never shows. To try: two customers on one
   slot, a day's first two visitors, Accept Quote pressed twice, and Change Booking against Add Days Off.
   *Built 2026-12-31, and tried on a real Postgres on the user's own computer instead of a Neon branch,
   with small stand-in scripts: `packages/server/scripts/try-same-moment.ts`.*
4. Driving times (§8.3). *Built 2026-12-31, and tried with Google the same day.* Where its key is not set,
   customers are told "Travel times are not available just now", and the office can still schedule.
   **What Google does with a bad address:** nonsense is "not found", and the customer is told so. A wrong
   street or number in a real suburb is placed in that suburb, near enough. But when only the state can
   be made out, it is quietly placed in the middle of Victoria, so that customer is not told: they are
   offered empty days, or none.
5. The standard form, and starting an activity as a page opens (§8.5, §8.6). *Built 2026-12-31.*
6. This solution, on dev. *Built 2026-12-31, all in one change, after being played through on an in-memory
   copy of dev behind the real server.* Not tried in a browser.
7. Cold test, then the user tries it. *Cold-tested 2026-12-31, by two separate agents.*

**Settled while building step 6** (Claude's calls, none of them asked):

- Accept Quote's email has "The next step is to book your inspection using the link below." only when the
  customer can book online. For a longer job it says "We will contact you to arrange a time."
- The public page now says only "Thank you, your quote is accepted."
- Hours are shown on the office's and the inspector's Job pages.
- The office's lists call AM1 to PM3 "Slot".
- `act_search_inspectors`, and the attributes `scheduled_at` and `inspector`, stay in the model although
  Schedule no longer asks for them.

**Cold-tested 2026-12-31.** An address the map cannot find could be booked when there were no other jobs
and no home addresses to measure it from; `timesFor` now asks about the address itself then. A script
could also read another record as it was before waiting its turn (§8.4); that is fixed too.

**Fixed on dev 2026-12-31**, three more points from the cold test, agreed by the user: leave holds when the
usual days change (§3), an Admin who is also an inspector tells the other Admins of their days off (§7), and
ticking "See additional days" keeps the inspector who is already nearby (§4).

## 11. To ask Nick

- The four start times.
- His usual working days, and the other inspector's.
- The full list of enquiry fields, which are mandatory, and any surcharges.

## 12. The scripts

**Tried 2026-12-31**, again after the review's changes, on an in-memory copy of the live model, with
stand-ins for the functions in §8 and the clock on UTC. The model check had nothing to say. Booking,
changing, scheduling in two slots, moving to another inspector, cancelling, editing, days and part days
off, an inspector leaving, keeping the slots two weeks ahead, changing the usual days, the types of job,
the notice, an address the map does not know, every email and the 3-day rule all did what this spec
says, and so did asking about someone else's job, which is refused. The expressions in §6 were run
through the page's own checker. **Not tried:** two people at the same moment, Google, the server's own
checks of who may call what (§5's second table comes from reading the code), and anything in a browser.

### What the business may want to change

```
function bookingSettings() {
  return {
    days_ahead: 14,
    days_notice: 2,
    minutes_between_jobs: 30,
    minutes_from_home: 60,
    days_to_change: 3,
    hours_online: 2,
    usual_slots: [
      { part: 'AM1', starts: '07:30' },
      { part: 'AM2', starts: '10:00' },
      { part: 'PM1', starts: '12:30' },
      { part: 'PM2', starts: '15:00' }
    ]
  }
}
```

```
function jobTypes() {
  return ['Pre-purchase inspection']
}
```

```
function allDays() {
  return ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
}
```

```
function allParts() {
  return ['AM1', 'AM2', 'AM3', 'PM1', 'PM2', 'PM3']
}
```

### Keeping the slots two weeks ahead

```
function topUpSlots() {
  let last = dayFromNow(bookingSettings().days_ahead)

  for each who in shortOfSlots() {
    let claimed = records.inspectors.where(id = who.id and (open_until is null or open_until < last))
      .update({ open_until: last, open_weekdays: who.work_days })

    if claimed > 0 and who.work_days is not null {
      makeDays(who.id, dayFromNow(1), last, who.work_days, allParts(), null)
    }
  }
}
```

```
function shortOfSlots() {
  let last = dayFromNow(bookingSettings().days_ahead)
  return records.inspectors.where((open_until is null or open_until < last)
    and (finish_date is null or finish_date > now()))
}
```

```
function dayFromNow(n) {
  return date(services.time.format(now().addDays(n), 'yyyy-MM-dd'))
}
```

`act_check_booking_slots`, offered when:

```
shortOfSlots().count > 0
```

`act_check_booking_slots`, after (someone else may have made the slots a moment before, and then it does nothing):

```
topUpSlots()
```

`act_create_inspectors`, after:

```
topUpSlots()
```

`act_set_working_days_inspectors`, after (so that it looks at all their days again):

```
dropDays(context.record)
context.record.update({ open_until: null })
topUpSlots()
```

```
function dropDays(who) {
  let gone = ''

  for each s in records.booking_slots.where(inspector = who.id and day > now() and job is null and closed is null) {
    let weekday = services.time.format(s.day, 'EEEE')

    if weekday in who.open_weekdays and (who.work_days is null or weekday not in who.work_days) {
      gone = gone + s.id + ' '
    }
  }

  records.booking_slots.where(gone like '%' + id + '%' and job is null).delete()
}
```

### Making slots

```
function makeDays(who, first, last, weekdays, parts, leave) {
  let usual = bookingSettings().usual_slots
  let there = records.booking_slots.where(inspector = who and day >= first and day <= last).values(work_day + part_of_day)

  for each week in [0, 1, 2, 3] {
    for each n in [0, 1, 2, 3, 4, 5, 6] {
      let on_day = first.addDays(week * 7 + n)

      if on_day <= last and services.time.format(on_day, 'EEEE') in weekdays {
        for each slot in usual {
          if slot.part in parts {
            makeSlot(who, on_day, slot.part, slot.starts, leave, there)
          }
        }
      }
    }
  }
}
```

```
function makeSlot(who, on_day, code, start_time, leave, there) {
  if (workDay(who, on_day) + code) not in there {
    records.booking_slots.create({ inspector: who, day: on_day, work_day: workDay(who, on_day), part_of_day: code,
      starts_at: services.time.at(on_day, start_time), closed: leave })
  }
}
```

```
function workDay(who, on_day) {
  return who + ' ' + services.time.format(on_day, 'yyyy-MM-dd')
}
```

### Offering times

A home address the map does not know would quietly keep that inspector's days off the list, so it is
refused when it is typed in. The script finds out by asking how far it is from itself:

```
function checkHome(address) {
  if address is not null and services.travel.within(address, [address], 1) is null {
    fail('We could not find this home address on the map. Please check it, or leave it blank.')
  }
}
```

```
function timesFor(booking, additional_days) {
  let rules = bookingSettings()
  let first_day = dayFromNow(rules.days_notice)
  let last_day = dayFromNow(rules.days_ahead)
  let booked = records.booking_slots.where(day >= first_day and day <= last_day and job is not null and job != booking.id)
  let jobs = records.jobs.where(id in booked.values(job))
  let close = services.travel.within(booking.address, jobs.values(address), rules.minutes_between_jobs)
  let staff = records.inspectors.where(finish_date is null or finish_date > now())
  let homes = services.travel.within(booking.address, staff.values(home), rules.minutes_from_home)
  let unknown = close is null or homes is null

  if jobs.count = 0 and staff.where(home is not null).count = 0 {
    unknown = services.travel.within(booking.address, [booking.address], 1) is null
  }

  if unknown {
    fail('We could not find your address on the map. Please contact us to arrange a time.')
  }

  let able = whoDoes(staff, booking.job_type)
  let far_jobs = jobs.where(address not in close).values(id)
  let far_days = booked.where(job in far_jobs).values(work_day)
  let near = booked.where(work_day not in far_days)
  let near_days = near.values(work_day)
  let free = records.booking_slots
    .where(day >= first_day and day <= last_day and job is null and closed is null and work_day not in far_days
      and inspector.start_date <= day and (inspector.finish_date is null or inspector.finish_date > day)
      and able like '%' + inspector.id + '%')
    .orderBy(starts_at, inspector.name)
  let fits = free.where(inspector.home is null or inspector.home in homes
    or (work_day in near_days and isBetween(work_day, starts_at, near)))
  let times = fits.where(work_day in near_days)

  if times.count = 0 or additional_days.count > 0 {
    times = fits
  }

  if times.count = 0 {
    fail('We have no times to offer online just now. Please contact us to arrange one.')
  }

  let shown = eachOnce(times.where(work_day in near_days), times.where(work_day not in near_days))
  return times.where(shown like '%' + id + '%').select(id, name: slotName(day, part_of_day))
}
```

The ids of the inspectors who do that type of job, in a text. A query cannot look inside a field that
holds several values, so this is asked of each inspector in turn:

```
function whoDoes(staff, job_type) {
  let ids = ''

  for each who in staff {
    if job_type in who.job_types {
      ids = ids + who.id + ' '
    }
  }

  return ids
}
```

Whether a slot sits between two jobs, so that the drive from home does not matter:

```
function isBetween(on_work_day, start, near) {
  let before = false
  let after = false

  for each b in near {
    if b.work_day = on_work_day and b.starts_at < start { before = true }

    if b.work_day = on_work_day and b.starts_at > start { after = true }
  }

  return before and after
}
```

The ids of the slots to show, so that a day and part of the day are listed once, on a day with jobs
nearby if there is one. They are gathered in a text, since a script cannot add to a list:

```
function eachOnce(nearby, others) {
  let said = ''
  let ids = ''

  for each times in [nearby, others] {
    for each t in times {
      let name = slotName(t.day, t.part_of_day)

      if not (said like '%' + name + '%') {
        said = said + name + '; '
        ids = ids + t.id + ' '
      }
    }
  }

  return ids
}
```

```
function slotName(on_day, code) {
  return services.time.format(on_day, 'EEEE d MMMM') + ', ' + inWords(code)
}
```

```
function inWords(code) {
  if code = 'AM1' { return 'early morning' }

  if code = 'PM1' { return 'early afternoon' }

  if code in ['AM2', 'AM3'] { return 'late morning' }

  return 'late afternoon'
}
```

### Taking a slot

```
function takeSlot(booking, slot_id) {
  records.booking_slots.where(job = booking.id).update({ job: null })
  let taken = records.booking_slots.where(id = slot_id and job is null and closed is null).update({ job: booking.id })

  if taken = 0 {
    fail('That time has just gone. Please choose another.')
  }

  let slot = records.booking_slots.where(id = slot_id).first
  booking.update({ status: 'Scheduled', inspector: slot.inspector.id, scheduled_at: slot.starts_at, part_of_day: slot.part_of_day })
}
```

```
function takeSecondSlot(booking, slot_id, second_id) {
  let next = nextSlot(records.booking_slots.where(id = slot_id).first)
  let taken = 0

  if next.id = second_id {
    taken = records.booking_slots.where(id = second_id and job is null and closed is null).update({ job: booking.id })
  }

  if taken = 0 {
    fail('The second time must be the next one after the first, that day and with the same inspector, and it must be free.')
  }
}
```

```
function nextSlot(slot) {
  return records.booking_slots.where(inspector = slot.inspector.id and day = slot.day and starts_at > slot.starts_at)
    .orderBy(starts_at).first
}
```

### Telling people

```
function appointment(at, code) {
  if at is null {
    return null
  }

  if code is null {
    return services.time.format(at, 'EEEE d MMMM, h:mm a')
  }

  return slotName(at, code)
}
```

```
function tellBooked(booking, before) {
  let when = appointment(booking.scheduled_at, booking.part_of_day)
  services.notify.email({
    to: booking.customer.email,
    subject: 'Your inspection is booked: ' + booking.address,
    body: 'Your inspection of ' + booking.address + ' is booked for ' + when + '.

' + bookingNote(booking) + '

Your customer portal: ' + services.users.signInLink()
  })
  services.notify.email({
    to: booking.inspector.email,
    subject: 'Booked: ' + booking.address,
    body: 'Job ' + booking.job_no + ', ' + booking.address + ', is booked with you for '
      + services.time.format(booking.scheduled_at, 'EEEE d MMMM, h:mm a') + '.'
  })

  if before is not null and before != booking.inspector.email {
    services.notify.email({
      to: before,
      subject: 'No longer yours: ' + booking.address,
      body: 'Job ' + booking.job_no + ', ' + booking.address + ', is now booked with someone else.'
    })
  }
}
```

```
function tellCancelled(booking) {
  services.notify.email({
    to: booking.customer.email,
    subject: 'Your inspection is cancelled: ' + booking.address,
    body: 'Your inspection of ' + booking.address + ' was booked for '
      + appointment(booking.scheduled_at, booking.part_of_day) + '. It is now cancelled. If you did not expect this, please contact us.'
  })
  services.notify.email({
    to: booking.inspector.email,
    subject: 'Cancelled: ' + booking.address,
    body: 'Job ' + booking.job_no + ', ' + booking.address + ', booked with you for '
      + services.time.format(booking.scheduled_at, 'EEEE d MMMM, h:mm a') + ', is cancelled.'
  })
}
```

```
function tellEdited(job) {
  services.notify.email({
    to: job.inspector.email,
    subject: 'Changed: ' + job.address,
    body: 'The office has changed job ' + job.job_no + ', booked with you for '
      + services.time.format(job.scheduled_at, 'EEEE d MMMM, h:mm a') + '. It now says:

Address: ' + job.address + '
Hours: ' + job.duration_hours + '
Instructions: ' + iif(job.instructions is null, 'none', job.instructions)
  })
}
```

```
function tellAdminsDaysOff(who, first, last, parts, leave) {
  let slots = records.booking_slots.where(inspector = who.id and day >= first and day <= last
    and part_of_day in parts and job is not null)
  let booked = records.jobs.where(id in slots.values(job)).count
  let first_day = services.time.format(first, 'EEEE d MMMM')
  let last_day = services.time.format(last, 'EEEE d MMMM')
  let days = iif(first = last, 'on ' + first_day, 'from ' + first_day + ' to ' + last_day)
  let only = ''

  if parts.count < allParts().count {
    for each part in parts { only = only + ' ' + part }

    only = ',' + only + ' only'
  }

  let jobs = iif(booked = 0, 'No jobs are booked then.',
    'Jobs booked then: ' + booked + '. They are under Bookings to sort out, on the Jobs page.')

  for each address in services.users.withRole('role_admin') {
    if address != who.email {
      services.notify.email({
        to: address,
        subject: 'Days off: ' + who.name,
        body: who.name + ' is off ' + days + only + ' (' + leave + '). ' + jobs
      })
    }
  }
}
```

```
function ownJob(job) {
  return job.customer.email = context.user.email and job.customer.status = 'Active'
}
```

### The activities

What a customer can do about a booking, which decides the two activities and the words:

```
function customerBooking(job) {
  if job.duration_hours is not null and job.duration_hours > bookingSettings().hours_online {
    return null
  }

  if job.status = 'Accepted' {
    return 'Book'
  }

  if job.status = 'Scheduled' and job.scheduled_at >= now().addDays(bookingSettings().days_to_change) {
    return 'Change Booking'
  }
}
```

The line on their job page, which their email also carries:

```
function bookingNote(job) {
  let choice = customerBooking(job)

  if choice = 'Book' {
    return 'Please choose a time for your inspection.'
  }

  if choice = 'Change Booking' {
    return 'You can change your booking until ' + bookingSettings().days_to_change + ' days before.'
  }

  if job.status = 'Accepted' {
    return 'We will contact you to arrange a time.'
  }

  if job.status = 'Scheduled' {
    return 'To change your booking, please contact us.'
  }
}
```

`act_book_jobs`, offered when:

```
ownJob(context.record) and customerBooking(context.record) = 'Book'
```

`act_change_booking_jobs`, offered when:

```
ownJob(context.record) and customerBooking(context.record) = 'Change Booking'
```

`act_book_jobs` and `act_change_booking_jobs`, after:

```
let before = context.record.inspector.email
takeSlot(context.record, attributes.booking_time)
tellBooked(context.record, before)
```

`act_schedule_jobs` and `act_edit_jobs`, offered when:

```
(context.record.status = 'Accepted' or context.record.status = 'Scheduled') and 'role_admin' in context.user.roles
```

`act_schedule_jobs`, after:

```
let before = context.record.inspector.email
takeSlot(context.record, attributes.booking_slot)

if attributes.second_booking_slot is not null {
  takeSecondSlot(context.record, attributes.booking_slot, attributes.second_booking_slot)
}

tellBooked(context.record, before)
```

`act_edit_jobs`, after:

```
if context.record.status = 'Scheduled' {
  tellEdited(context.record)
}
```

`act_cancel_jobs`, after:

```
if context.record.scheduled_at is not null {
  tellCancelled(context.record)
}

context.record.update({ status: 'Cancelled' })
records.booking_slots.where(job = context.record.id).update({ job: null })
```

`act_create_inspectors` and `act_update_inspectors`, before (added to today's):

```
checkHome(attributes.home)
```

`act_set_working_days_inspectors`, `act_open_days_inspectors`, `act_add_days_off_inspectors` and `act_add_slot_inspectors`, offered when:

```
'role_admin' in context.user.roles or context.record.email = context.user.email
```

`act_open_days_inspectors`, before:

```
if attributes.last_day < attributes.first_day or attributes.last_day > attributes.first_day.addDays(13) {
  fail('Open up to two weeks at a time.')
}
```

`act_open_days_inspectors`, after:

```
records.booking_slots
  .where(inspector = context.record.id and day >= attributes.first_day and day <= attributes.last_day)
  .update({ closed: null })
makeDays(context.record.id, attributes.first_day, attributes.last_day, allDays(), allParts(), null)
```

`act_add_days_off_inspectors`, before:

```
if attributes.last_day < attributes.first_day or attributes.last_day > attributes.first_day.addDays(27) {
  fail('Take off up to four weeks at a time.')
}
```

`act_add_days_off_inspectors`, after:

```
let parts = iif(attributes.parts_of_day.count > 0, attributes.parts_of_day, allParts())
makeDays(context.record.id, attributes.first_day, attributes.last_day, allDays(), parts, attributes.leave_type)
let closed_now = records.booking_slots
  .where(inspector = context.record.id and day >= attributes.first_day and day <= attributes.last_day
    and part_of_day in parts)
  .update({ closed: attributes.leave_type })

if closed_now = 0 {
  fail('There are no slots then, so there is nothing to take off.')
}

if context.record.email = context.user.email {
  tellAdminsDaysOff(context.record, attributes.first_day, attributes.last_day, parts, attributes.leave_type)
}
```

`act_add_slot_inspectors`, before:

```
let thirds = ['AM3', 'PM3']
let other_third = records.booking_slots.where(work_day = workDay(context.record.id, attributes.slot_day)
  and part_of_day in thirds and part_of_day != attributes.part_of_day)

if attributes.part_of_day in thirds and other_third.count > 0 {
  fail('A day has five slots at most: AM3 or PM3, not both.')
}
```

`act_add_slot_inspectors`, after:

```
let that_day = workDay(context.record.id, attributes.slot_day)

if records.booking_slots.where(work_day = that_day and part_of_day = attributes.part_of_day).count = 0 {
  makeSlot(context.record.id, attributes.slot_day, attributes.part_of_day, attributes.start_time, null, [])
} else {
  let moved = records.booking_slots.where(work_day = that_day and part_of_day = attributes.part_of_day and job is null)
    .update({ starts_at: services.time.at(attributes.slot_day, attributes.start_time), closed: null })

  if moved = 0 {
    fail(attributes.part_of_day + ' is already booked that day.')
  }
}
```

### The lists

| Attribute | On | Its choices come from |
| --- | --- | --- |
| `booking_time`, "Time" | Book, Change Booking | `invoke('act_list_times', { additional_days: attributes.additional_days })` |
| `additional_days`, "Additional days" (tick box, optional), described as in §4 | the same | `['See additional days']` |
| `booking_slot`, "Time" | Schedule | `invoke('act_list_free_booking_slots', {})` |
| `second_booking_slot`, "Second time, for a longer job" (optional) | the same | the same |
| `waiting_job`, "Job" | Book a Job | `invoke('act_list_waiting_jobs', {})` |
| `next_booking_slot`, "Second time, for a longer job" (optional) | the same | `invoke('act_list_second_slots', {})` |
| `part_of_day`, "Slot" | Add Slot | `allParts()` |
| `parts_of_day`, "Only these slots" (tick boxes, optional), "Leave them all blank for whole days." | Add Days Off | `allParts()` |
| `leave_type`, "Type of leave" | Add Days Off | `['Annual leave', 'Sick leave', 'Public holiday', 'Other']` |
| `work_days`, "Usual working days" (tick boxes, optional) | Create Inspector, Set Working Days | `allDays()` |
| `job_types`, "Types of job" (tick boxes) | Create and Update Inspector | `jobTypes()` |
| `service` (today's) | the enquiry forms | `jobTypes()` |

`act_list_times`, offered when:

```
ownJob(context.record)
```

`act_list_times`, returns (marked *Reads all records*):

```
timesFor(context.record, attributes.additional_days)
```

`act_list_free_booking_slots`, `act_list_booking_slots` and `act_list_bookings_to_sort_out`, offered when:

```
'role_admin' in context.user.roles
```

`act_list_free_booking_slots`, returns (the job's own slots are among them, so it can keep one):

```
records.booking_slots
  .where(day > now().addDays(-1) and closed is null and (job is null or job = context.record.id)
    and inspector.start_date <= day and (inspector.finish_date is null or inspector.finish_date > day))
  .orderBy(starts_at, inspector.name)
  .select(id, name: services.time.format(day, 'EEEE d MMMM') + ', ' + part_of_day + ', '
    + services.time.format(starts_at, 'h:mm a') + ', ' + inspector.name)
```

`act_list_booking_slots`, returns (the office's Schedule page):

```
calendarBlocks(records.inspectors.values(id), true)
```

`act_list_own_booking_slots`, returns (the signed-in inspector's):

```
calendarBlocks(records.inspectors.where(email = context.user.email).values(id), false)
```

`act_list_trips`, offered when:

```
'role_admin' in context.user.roles
```

`act_list_trips`, returns (the office's drives):

```
calendarTrips(records.inspectors.values(id), true)
```

`act_list_own_trips`, returns (the signed-in inspector's):

```
calendarTrips(records.inspectors.where(email = context.user.email).values(id), false)
```

`act_list_inspector_booking_slots` and `act_list_inspector_trips`, offered when:

```
'role_admin' in context.user.roles
```

`act_list_inspector_booking_slots`, returns (the Inspector page's calendar):

```
calendarBlocks(records.inspectors.where(id = context.record.id).values(id), false)
```

`act_list_inspector_trips`, returns (its drives):

```
calendarTrips(records.inspectors.where(id = context.record.id).values(id), false)
```

`act_get_inspector_page`, offered when:

```
'role_admin' in context.user.roles
```

`act_get_inspector_page`, returns (the dates in words, as a page's own scripts cannot write them):

```
{
  name: context.record.name,
  email: context.record.email,
  home: context.record.home,
  start_date: iif(context.record.start_date is null, null, services.time.format(context.record.start_date, 'd MMMM yyyy')),
  finish_date: iif(context.record.finish_date is null, null, services.time.format(context.record.finish_date, 'd MMMM yyyy')),
  job_types: context.record.job_types,
  work_days: context.record.work_days
}
```

The blocks of a calendar (docs/CALENDAR.md §4), for these inspectors, as four lists: a query costs a script
nothing for the rows it leaves out, where sorting out each row in turn reached the limit at a few hundred jobs.
A job longer than 2 hours in two slots is drawn once, from its second slot, since the job itself says when it
starts and in which slot. `record` is what a click opens, or books into. The names are for the office, whose
calendar has a choice of person:

```
function calendarBlocks(who, named) {
  let since = now().addDays(-29)
  let seconds = records.booking_slots.where(inspector in who and day > since and job is not null
    and starts_at > job.scheduled_at and job.duration_hours > 2)
  let long_jobs = seconds.values(job)
  let first_off = records.booking_slots.where(job in long_jobs and closed is not null and starts_at <= job.scheduled_at)
  return [
    records.booking_slots.where(inspector in who and day > since and job is not null and job not in long_jobs)
      .select(id, state: 'Booked', start: starts_at, hours: iif(job.duration_hours > 0, job.duration_hours, 2),
        title: job.job_no, text: [job.job_type, closed, job.address], time_label: part_of_day, directions_to: job.address,
        person: iif(named, inspector.name, null), record: job.id),
    seconds.select(id, state: 'Booked', start: job.scheduled_at, hours: job.duration_hours,
      title: job.job_no, text: [job.job_type, iif(closed is null, leaveOf(job.id, first_off), closed), job.address],
      time_label: job.part_of_day + ' + ' + part_of_day, directions_to: job.address, person: iif(named, inspector.name, null), record: job.id),
    records.booking_slots.where(inspector in who and starts_at > now() and job is null and closed is null
        and inspector.start_date <= day and (inspector.finish_date is null or inspector.finish_date > day))
      .select(id, state: 'Free', start: starts_at, hours: 2, title: part_of_day, person: iif(named, inspector.name, null), record: id),
    records.booking_slots.where(inspector in who and day > since and job is null and closed is not null
        and inspector.start_date <= day and (inspector.finish_date is null or inspector.finish_date > day))
      .select(id, state: 'Time off', start: starts_at, hours: 2, title: closed, text: part_of_day, person: iif(named, inspector.name, null))
  ]
}
```

The leave, when it is only the first of a job's two slots that is taken off:

```
function leaveOf(job_id, first_off) {
  for each s in first_off {
    if s.job.id = job_id {
      return s.closed
    }
  }

  return null
}
```

The drives, from today on. `work_day` is the inspector and the day, so it is one route:

```
function calendarTrips(who, named) {
  let booked = records.booking_slots.where(inspector in who and day > now().addDays(-1) and job is not null)
  let visits = booked.where(not (starts_at > job.scheduled_at))
    .select(id, route: work_day, person: iif(named, inspector.name, null), address: job.address,
      start: starts_at, hours: iif(job.duration_hours > 0, job.duration_hours, 2), home: inspector.home)
  return services.travel.trips(visits)
    .select(id, state: 'Travel', start, end, person, colour: iif(fits, null, 'red'),
      title: minutes + ' min, ' + km + ' km', directions_from: from, directions_to: to)
}
```

`act_book_booking_slots` (Book a Job), offered when:

```
'role_admin' in context.user.roles and (context.record.starts_at > now()
  and context.record.inspector.start_date <= context.record.day
  and (context.record.inspector.finish_date is null or context.record.inspector.finish_date > context.record.day))
```

`act_book_booking_slots`, after. It holds the job first, since Schedule's own condition is not asked when another
activity starts it:

```
if records.booking_slots.where(id = context.record.id and job is null and closed is null).count = 0 {
  fail('That time has just gone. Please choose another.')
}

let held = records.jobs.where(id = attributes.waiting_job and status = 'Accepted').update({ status: 'Scheduled' })

if held = 0 {
  fail('That job is no longer waiting for a time.')
}

records.jobs.where(id = attributes.waiting_job).first.addActivity('act_schedule_jobs',
  { booking_slot: context.record.id, second_booking_slot: attributes.next_booking_slot })
```

`act_list_waiting_jobs` and `act_list_second_slots`, offered when:

```
'role_admin' in context.user.roles
```

`act_list_waiting_jobs`, returns:

```
records.jobs.where(status = 'Accepted').orderBy(job_no)
  .select(id, name: job_no + ', ' + address + iif(duration_hours is null, '', ', ' + duration_hours + ' hours'))
```

`act_list_second_slots`, returns (the next slot that day, when it is free):

```
records.booking_slots.where(id = nextSlot(context.record).id and job is null and closed is null)
  .select(id, name: part_of_day + ', ' + services.time.format(starts_at, 'h:mm a'))
```

`act_get_own_inspector`, returns (so that My Jobs can show the buttons for their own record; for someone who is no inspector, nothing):

```
{ id: records.inspectors.where(email = context.user.email).first.id }
```

`act_list_bookings_to_sort_out`, returns:

```
records.jobs.where(status = 'Scheduled' and id in records.booking_slots
    .where(day > now().addDays(-1) and job is not null and (closed is not null or inspector.finish_date <= day))
    .values(job))
  .orderBy(scheduled_at)
  .select(id, job_no, address, customer_name: customer.name, inspector: inspector.name, scheduled_at)
```

`act_get_customer_job_page`, returns (today's, with the last three):

```
{
  job_no: context.record.job_no,
  status: context.record.status,
  address: context.record.address,
  duration_hours: context.record.duration_hours,
  appointment: appointment(context.record.scheduled_at, context.record.part_of_day),
  note: bookingNote(context.record)
}
```

`act_list_customer_jobs` gives `appointment(scheduled_at, part_of_day)` in place of `scheduled_at`.
