# Scheduling service — draft spec, parked

**Status: PARKED 2026-12-31 (the user), before any of it was built.** It is a general design
drawn from one solution, and that solution needs much less. Nick's booking is done in his
solution instead, with the hours left in each inspector's day kept as ordinary records:
[BOOKING](../solutions/inspections/docs/BOOKING.md).

**When to take it up again:** when a second solution needs the same thing, so that what is
really shared can be seen, or when a team is too big for a script to work out the times
(BOOKING §9).

**Before building it, look again at:**

- The name. `services.scheduling` claims too much: this is one way of scheduling, for a business
  that sends someone to the customer's address. The user's suggestion: `services.scheduling.visits`.
- What it needs from the platform (§8). Travel times and the time zone are now part of
  BOOKING's work, in a simpler form, and may already be there.

Written 2026-12-30 with the user, reviewed cold, then cut back the same day to the service and
how a solution uses it. What is marked *Proposed* is Claude's and was never agreed.

## 1. What it is

A solution hands the service its crew (inspectors, plumbers), the jobs already booked and
the job to book. The service works out the times that suit the business: days when someone
is already working nearby. When one is picked, the service checks it and says who goes and
when. The solution saves that on its own job.

It is part of the platform, `services.scheduling`. Any hook or GET can use it, with or
without a screen.

**Agreed with the user:**

- **Generic.** The same service must suit a plumbing company. Only the solution's
  activities and workflow differ.
- **It keeps nothing and changes nothing.** It is given everything each time and gives
  back an answer. Bookings live on the solution's jobs only.
- **Booked or not booked.** No tentative bookings: they are open to abuse, and one that
  fell through would have set a day's area for nothing.
- **The customer always confirms**, and the day and part of the day they were told are not
  changed on them.
- **No module.** The few things each solution must repeat (§2) are accepted for now.
  Modules are taken up only if the repetition proves to be a problem.

## 2. Using it

The examples are from inspections. Every name in them is the solution's own.

**What the solution keeps:**

| On | What |
| --- | --- |
| each of its crew | one text field, `scheduling_data`: what they can do, where they live, when they work (§5) |
| each job | its address, job type and hours. The hours are the job's own, not the job type's (the user) |
| each job, once booked | who, when, and the part of the day |

**One function collects it all:**

```
function schedulingInput(job) {
  return {
    job: { id: job.id, type: job.job_type, hours: job.duration_hours, address: job.address },
    crew: records.inspectors.select(id, start_date, finish_date, scheduling_data),
    jobs: records.jobs.where(status = 'Scheduled' and scheduled_at >= now())
      .select(id, member: inspector, start: scheduled_at, part: part_of_day, hours: duration_hours, address),
    settings: schedulingSettings()
  }
}
```

**Offering the times.** A GET on the job returns:

```
services.scheduling.offer(schedulingInput(context.record), false)
```

The activity that books asks for the time with an ordinary list, whose options come from
that GET. Today's standard form shows it as it is, and the server checks the pick as with
any list. **No screen has to be built.** A nicer one can come later and would be given the
same answer.

**Booking.** That activity's after hook has the service check the pick, and saves what comes
back:

```
let booking = services.scheduling.book(attributes.slot, schedulingInput(context.record))
context.record.update({
  status: 'Scheduled',
  inspector: booking.member,
  scheduled_at: booking.start,
  part_of_day: booking.part
})
for each other in booking.moved {
  records.jobs.where(id = other.id).update({ scheduled_at: other.start })
}
```

**Changing a booking** is a new attempt at one (the user): the same GET and the same hook,
on a job that is already booked. The old time is kept until the new one is saved.

**Looking after a person's details.** Each is an activity on the crew record, with one line
in its hook. Adding days off:

```
context.record.update({ scheduling_data: services.scheduling.addDaysOff(context.record.scheduling_data,
  { first: attributes.first_day, last: attributes.last_day, type: attributes.leave_type }) })
```

**What each solution repeats:** the fields, the function and its settings, the GET, the
activity that books, and the activities that look after `scheduling_data`. This list
decides whether a module is ever worth building. Only the function can go wrong in a way
that double-books: a booked job left out of the list.

## 3. Which times are offered — dynamic clustering

The first booking on a day sets the area for that day. Later customers nearby are offered
that day.

For the job to book, the service:

1. Takes the crew who can do its **job type**.
2. Takes each one's **working days**, from the notice period to the furthest day ahead:
   their availability (§5), between their start and finish dates.
3. Looks at the days that already have a booking. A day is **nearby** when the job is
   within the travel limit of **every** job already on it. Checking only one would let a
   day spread: 30 minutes north, then 30 minutes south.
4. Offers the parts of each nearby day where the job **fits** (§4).
5. Offers the parts of **empty** days only when there are none of those, or when it is asked
   for more (*Proposed*, for a customer whom none of the first ones suit). A booking on an
   empty day opens that day's area.

A day with a booking further away is not offered at all. When there is nothing to offer, the
customer is told to contact the business.

Nearby days come first, then empty ones, each soonest first. The same time free with two
people is shown once, and it is not said who is coming. The booking goes to the one already working nearby
that day, then to the one who lives closer.

## 4. Fitting a job into a day

**The customer picks a part of the day**, and it is indicative: "10 to 12 or a little bit
either side" (the user). The time to arrive is worked out, and may move within that part as
the day fills up.

The parts, with the times a job may start in each (*Proposed*, for Nick to correct):

| Part | Starts between |
| --- | --- |
| Early morning | 7:30 and 9:30 |
| Late morning | 9:30 and 12:00 |
| Early afternoon | 12:00 and 2:30 |
| Late afternoon | 2:30 and 5:00 |

Work ends by 5:30. *Proposed:* on a day when someone works only some parts, the work must be
finished before the next part they do not work begins, so "Thursday mornings" means
finished by 12:00.

**A job fits when the day still works with it in.** The day is laid out in order: each job
starts when the one before is finished and the drive is done, or when its part begins if
that is later. Times are rounded up to 5 minutes. Every job must start within its own part
and be finished in time.

*Proposed:* **the order.** Jobs go in the order of their parts. Within a part, those already
booked keep their order and the new one is tried in each place among them. Of the places
that work, the one with the least driving is used. A drive is taken to be the same in both
directions, which halves the lookups.

What follows from this, with no special rules:

- **Four 2-hour jobs half an hour apart fill a day**: 7:30, 10:00, 12:30, 3:00.
- **A fifth fits when jobs are shorter.** Two can be "late morning".
- **A long job takes the room it needs.**

**An exact time is never moved** (the user), but nothing is designed around exact times: they
are not expected. Where a solution sets one itself, the job has no part of the day. The
others must fit around it, and it is not judged: it may be after hours, or over another job.

*Proposed:* **nothing already on a day closes the rest of it.** A booked job that the rules
can no longer place (its person now works mornings only, say) is treated like an exact time:
left where it is, with the others fitted around it.

**The day starts and ends within reach of home** (the user: no two-hour drive home). When the
new job would be the day's **first**, the drive to it from home must be within its own limit
(§7); when it would be the **last**, so must the drive home. These limits are looser than the
one between jobs: with few jobs, being strict would leave little to offer. A job in between
is not checked against home. On an empty day the new job is both first and last.

*Proposed:* these two drives do not use up the working day, and no lunch break is kept free.

**Estimates are worked out again only when the day gets a booking.** After a cancellation, or
a change to a job's hours, the others keep theirs until then. The part of the day each
customer was told still holds.

For `calendar` and `clashes` (§6), a part runs from its own beginning until the next one's,
and the last until work ends.

**Tried 2026-12-30** in a small program, on the awkward days the review found and on 177,000
random askings: no job overlapped another, started outside its part or finished late, and no
exact time moved.

## 5. `scheduling_data`

One text field on the solution's crew record (the user: one field, used by nobody else). It
is left off every ordinary form and list. Only the service reads what is in it, and only the
service's own functions make a new one. It holds JSON:

```json
{
  "version": 1,
  "job_types": ["Pre-purchase inspection"],
  "home": { "address": "12 Example St, Bundoora" },
  "availability": {
    "wording": "Monday to Wednesday, and Thursday mornings",
    "rules": [
      { "days": ["mon", "tue", "wed"] },
      { "days": ["thu"], "parts": ["early_morning", "late_morning"] }
    ],
    "works_public_holidays": false
  },
  "days_on": [
    { "first": "2027-01-16", "last": "2027-01-16" }
  ],
  "days_off": [
    { "first": "2027-01-12", "last": "2027-01-13", "type": "Annual leave" }
  ]
}
```

- **A person works a part of a day when any rule covers it.** A rule names days. It may also
  name `parts` (none means all), `from` and `until` dates, and `every_weeks` with a `from`
  for alternate weeks.
- **Nominated days** (`days_on`, *Proposed*) are for someone who names the days they will
  work, instead of the same ones each week.
- **Days off win over everything**, then nominated days, then public holidays, then the rules
  (*Proposed*). Days off and nominated days are whole days in the first version.
- **Days off need no approval** (the user). The day is blocked at once, even with bookings on
  it. `clashes` lists those, for a person to deal with.
- **Rules are written with an AI, by hand for now** (the user): a person describes the
  availability, asks an AI for the rules, and saves both. The wording is kept so anyone can
  read what was meant. A built-in assistant takes over that step later and nothing else
  changes. What the AI writes is `rules` and `works_public_holidays`.
- **Checked when saved.** An unknown day, part or key is refused with a message naming it.
  `calendar` then shows what the rules came out as.
- **A blank keeps what is there**, because a form for these opens blank: a form can only fill
  itself in from fields of its own name.
- **The home base is private.** It goes to Google for the travel time, without a name, and
  never to a customer.
- **Someone with no `scheduling_data`, no home base, no job types, or neither rules nor
  nominated days is never offered.**

## 6. The functions

Server only, like `services.pdf` and `services.files`. Every one only works something out,
and none can be queued.

| Function | Used in | Gives back |
| --- | --- | --- |
| `offer(input, more)` | a GET | the times, or refuses. `more`: true to include empty days as well |
| `book(slot, input)` | after hook | the booking, or refuses |
| `label(start, part, settings)` | a GET, a hook | the day and part in words: "Tuesday 12 January 2027, late morning"; with no part, the time; with no start, nothing |
| `calendar(input, member, days)` | a GET | one person's next so many days, a row for each |
| `clashes(input)` | a GET | the ids of booked jobs whose person is not working then |
| `setDetails(data, details)` | after hook | the new `scheduling_data`, with the job types and home base given |
| `setAvailability(data, wording, rules, settings)` | after hook | the same |
| `addDaysOn(data, days)`, `addDaysOff(data, days)` | after hook | the same |
| `cancelDays(data, entry)` | after hook | the same |
| `listDays(data)` | a GET | the nominated days and days off, each as a line of text |

**The input** is one map, the same for all that take it. `calendar` and `clashes` need no
`job`.

| Key | Holds |
| --- | --- |
| `job` | `id`, `type`, `hours`, `address` |
| `crew` | a list: `id`, `start_date`, `finish_date`, `scheduling_data` |
| `jobs` | the booked jobs still to come: `id`, `member`, `start`, `part`, `hours`, `address` |
| `settings` | §7 |

**A job that is itself among `jobs` is choosing a new time.** Its present place is ignored,
and its present time is not offered again while its person can still do it. When they cannot
(a day off added since), it is offered again if someone else can.

**Each time offered** has an `id` (the date and the part, which `book` takes as the slot) and a
`name` ("Tuesday 12 January, late morning"), which is all the standard form needs. For a screen
made for it, it also has `date`, `part` and `nearby`. Nothing else leaves the service: no
names, no other jobs, no addresses.

**When there is nothing to offer it refuses, in words for the customer**: the address could not
be found, travel times are not available just now, or no time suits. **A travel time that
cannot be had is never guessed.**

**`book` checks everything `offer` does, for that one date**, so a time that was never offered
cannot be booked. An empty day is always accepted, since asking for more offers those. It
gives back `member`, `start`, `part`, `label`, and `moved`: the other jobs of that day whose
estimated start changes, each `{ id, start }`.

**`calendar`** gives rows the standard list can show as they are: `id` (the date), `day`
("Tuesday 12 January"), and under each part's id what the person is doing then: "Free", "Not
working", the type of leave, or the time and address of each job. A job shows in every part it
touches.

**`clashes`** lists a booked job when it touches a part of the day its person does not work.
One with an exact time is listed only for a day off: otherwise someone chose it on purpose.
Someone not set up for scheduling yet is left out.

**One person's data never stops the rest.** Someone whose `scheduling_data` cannot be read, or
whose home cannot be found, is left out, and the server's log says why. If a job already booked
has an address that cannot be found, that person's day is not offered. None of this is ever
shown to a customer.

**A mistake in the call itself** (a missing key, a setting of the wrong kind) is refused with a
message naming it. A job with no hours takes the settings' default.

**Dates and times.** A record's come in as text (`2026-10-01`, `2027-01-12T10:00:00+11:00`)
and a form's as date values (tried); the service takes both. **`start` comes out as text,
never as a date value.** On the deployed server's clock a Melbourne 11:00 am in summer is
midnight, and a date value at midnight is saved without its time (tried).

## 7. Settings

Given by the solution each time, in one function it keeps. *Proposed values:*

| Setting | Value | |
| --- | --- | --- |
| `travel_limit` | 30 minutes | the user's: between a day's jobs |
| `travel_to_first` | 60 minutes | the user's: home to the first job |
| `travel_from_last` | 60 minutes | the user's: the last job to home |
| `days_ahead` | 14 | Nick, 2026-12-31: he books up to two weeks ahead |
| `notice_days` | 1 | book today for tomorrow at the earliest |
| `default_hours` | 2 | the user's standard house |
| `parts`, `day_ends` | §4 | each part has an id (`late_morning`), its words and its times |
| `public_holidays` | a list of dates | typed in from the Victorian government's list, each year |

**Jobs and rules hold a part's id**, so its words and times can be corrected later without
touching a booking.

**`notice_days` must be at least 1 in this version.** Today's jobs already under way are not in
the list, so a time today could be given twice.

They are the solution's, the same in every operation running it. If two operations ever need
different ones, they move to the operation's settings (BLUEPRINT).

## 8. What it needs from the platform

### 8.1 Travel times

The provider sits behind one seam, as DocRaptor does for PDFs. Only this service uses it.

- **Google's Routes API** (the user, 2026-12-30), its Compute Route Matrix, without live
  traffic. The first 10,000 results a month are free, then US$5 per 1,000. One result is one
  pair of addresses, and one request takes up to 50 addresses. (Google's own pages, read
  2026-12-30.)
- **It is asked for as little as possible**: only days with room for the job, and the trips
  between jobs only on days that turn out to be nearby. For Nick that should be 20 to 40
  results each time the times are asked for (an estimate). Today's form asks when it opens,
  again when a time is picked, and the server asks at Submit, so the free amount covers
  roughly 80 to 160 bookings a month.
- **Nothing is kept beyond the request.** Google's terms do not allow keeping driving times.
  They allow using them without a Google map, but not beside another company's map.
- **Addresses are sent to Google; names never are.** The privacy wording customers see should
  say so.
- A vague address may be placed wrongly, and nothing would show it. Tried 2026-12-31: nonsense is
  "not found", and an address of which only the state can be made out is placed in the middle
  of it.
- A lookup that takes more than 10 seconds is given up, and counts as "not available".
- **Needs a Google Cloud account with billing**, and a project and key per environment, set up by
  the user, with a daily limit on each project (Google has none per key; checked 2026-12-31) so
  that a fault cannot run up a bill. At 322 results a day it
  can never cost anything; at 1,000 a day, never more than about US$105 a month. Past the
  limit, nobody can book until the next day. With no key set, travel times are "not
  available".

### 8.2 One booking at a time

Two customers can pick the same time at the same moment, or the office can cancel a job while
its customer is booking it. Today nothing stops either: in the second case the job ends up
booked, with the cancel reason still on it (tried). *Proposed:*

- **Activities whose hooks use the service take turns**, one at a time in an operation. The
  platform sees to it. It can tell which they are from their scripts, as it already can tell
  which GETs a form calls (tried), and has each one wait before it reads anything, so that all
  it sees is up to date. That covers two changes to one person's `scheduling_data` as well.
  There is nothing to set, and nothing for an author to remember.
- **Such an activity also holds the record it is on** until it has saved. A job cancelled while
  it is being booked then ends up cancelled, whichever came first.
- **Waiting is limited.** After 20 seconds the activity is refused: "Please try again in a
  moment." If the server dies holding a turn, the database frees it after 30 seconds.
- **`book` refuses when no turn was taken**, which happens only when another activity's hook
  started the one that books.

At Submit the pick is checked against the jobs as they are then, so it need not be the same
person as when it was offered. If the time has gone, the customer is told and chooses again.
Nothing is saved, since an activity is all or nothing. A double click books once.

The travel lookup happens while the turn is held, for a second or two (an estimate). Only
activities that use the service, in the same operation, wait for it.

An activity that sets a time without the service takes no turn. Saved in the same second as a
booking, the two could overlap.

### 8.3 The operation's time zone

"Late morning on Tuesday" means nothing without a time zone, and the deployed server runs on
UTC. *Since built, 2026-12-31: [OPERATION_TIME_ZONE](OPERATION_TIME_ZONE.md). What follows was written before.*

*Proposed:* build only its §2.1 (the operation holds its zone) and §2.4 (services are given it)
now. The rest, how scripts and queries read dates, stays waiting. Scripts still never name a
zone. Two of its unanswered proposals are needed for this: the column's name, `time_zone`, and
Melbourne for every existing operation.

## 9. Not in this version

- **Two people on one job, a job longer than a day, booking for the same day.**
- **Pooling short jobs** (the user wants it, later). Among nearby days, put first the one that
  does not leave a gap too small to use, so that short jobs share a day and an extra one fits.
  It changes only the order of what is offered.
- **Working back towards home.** Among the parts of a day that fit, put first the later ones for
  a job closer to home, and the earlier ones for a job further out. The gain is limited: a day's
  jobs are already within the travel limit of each other.
- **Emergencies**, for businesses that have them: offer the soonest time, whatever the travel;
  keep some time free each day; show a person which booking would be easiest to move.
- **Fixed areas** (zones), one more way of choosing.

## 10. Order of building

Each step is tested before the next.

1. **The rules on their own** (§3 to §7), with made-up travel times: no database, no Google.
2. **Its place on the platform**: `services.scheduling`, the operation's time zone (§8.3), and
   one booking at a time (§8.2). Two bookings at the same moment are tried by a script on a
   throwaway Neon branch: the tests' in-memory database has one connection, so there everything
   takes turns and the test would pass without the change.
3. **Travel times** (§8.1). Needs the Google account.
4. Cold test.

Then a solution uses it, as a piece of work of its own.

**Where the service is registered:** both lists in `server/src/host.ts` (the one for each
request, and the one at model save), `scripts/check-model.ts` and
`scripts/check-query-filters.ts`. Those of its functions used in a GET are the first server-only
ones that count as reads, so a model save would accept one in a form's condition, where it would
fail: the browser has no such service.

**Documents, with each step:** the server SPEC; GLOSSARY for the new terms; ARCHITECTURE and
ROADMAP; DEPLOYMENT for the key; the blueprint's Scheduling section, from direction to built.
Two lines still call a scheduler a module: the blueprint's *Naming* under Apps, and GLOSSARY's
*App (module)*.

## 11. Still open

**For Nick.** These are settings, and do not hold up the build: the four parts' times and the
end of the day; whether he works the same weekdays or
picks his dates. One would change a rule: whether lunch and the drives from home use up the
working day.

***Proposed*, and going ahead unless the user says otherwise:** empty days only when there are
no nearby ones or more are asked for (§3); a half day is finished before the next part begins,
the order within a part, and nothing already on a day closes the rest of it (§4); a nominated
day beats a public holiday (§5); one day's notice (§7); one booking at a time (§8.2); only part
of the time zone work now, with Melbourne for every operation there is (§8.3); the names in §2
and §5 to §8.
