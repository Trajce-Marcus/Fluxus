# BOOKING: changes not yet in the spec

Where things stand, 2027-01-01. [BOOKING.md](BOOKING.md) describes the booking slots, which are gone. **The next
version, below, replaced them on dev on 2027-01-02 (*The build*). Cold-tested the same day; the fixes are not on dev yet (*Found by the cold test*). Not tried in a browser.** See CLAUDE.md, *Docs while iterating*.

**The spec for it is written** (2027-01-01): [BOOKING_HOURS.md](BOOKING_HOURS.md), with the user's answers in its §11. It answers
*For the spec to work out*, below. It has everything below. A cold review is done and its fixes are in the spec. **The build has started. No more cold reviews (the user).**
It also changes [SPEC.md](SPEC.md) (jobs, inspectors, pages) and [docs/CALENDAR.md](../../../docs/CALENDAR.md).

## Done, on dev, not in the specs

- **Open Days is called Add Working Days**, because the old name did not say what it does. Name, description and message only;
  the id is still `act_open_days_inspectors`. SPEC.md names it too.

## The build (from 2027-01-02)

In the order of BOOKING_HOURS §10. Written to dev on 2027-01-02, with the user's yes (model version 7). Read back: everything is as built.

**Step 1, the platform's parts (§9): built and tested, not seen in a browser.** They also change the server's, engine's and page-runtime's SPECs and
[CALENDAR](../../../docs/CALENDAR.md) §2, which are not updated yet.

- **A choice shown as not available**: a row with `not_available: true` reads "Morning, not available", grey, and cannot be picked; one already chosen is let go. Tick boxes
  too. The server refuses it with today's words, "that is no longer available. Please choose another." For lists, not for the record picker.
- **A default value for an attribute, `default_value`** (the user's rule, 2027-01-02). BOOKING_HOURS §9 calls it a starting value.
  - **In an update none can be specified**: each attribute that is a field of the record has the field's current value, as before, and blank stays blank. Saving one that is specified is refused.
  - **In any other activity** it is an expression set on the activity's attribute, for the person to keep or change. Without one the attribute starts blank. The form works it out, as it does `source`, so the API is as it was.
  - It is checked at save and may not read `attributes`, as none has a value yet. A composite may not have one. One that fails leaves the attribute blank. An activity started by a script gets none.
  - Finalise Schedule's day is the only one: `now().addDays(1)`. Not one on Update Booking worked out by the server (built first): that duplicated the job's own fields.
- **The record as it was before the update, `context.record_before`** (the user agreed to it; the name is Claude's, not put to the user). Only in an update's after hook, where `context.record` already has the new
  values; anywhere else it is refused at save. The script's own changes do not alter it. Not the before hook noting the old value in `attributes`: that works, but shows as a line in the activity history.
- **Blocks for a whole day**: a block with `day`, in place of a start, end and hours, is drawn above the hours with every word, whatever its look. A strip is left out of Month,
  as other strips are. With Everyone chosen its person's name comes first. It has no map icon.
- **`services.travel.minutes(address, rows)`**, as the spec says. Each row is `{ id, address }` and each answer `{ id, minutes }`. An address with no road to it is left out too.
- **One wait for Google in a request**: after no answer in 5 seconds, `within`, `minutes` and `trips` ask nothing more, and use what was already answered. A refusal from Google
  (a limit reached, say) does not count, as it takes no time.

**Step 2, two bookings at once: done, and the scripts hold.** §12's own scripts on a real Postgres, with made-up drives, 60 rounds of each:

- two customers for the last hours of a morning: one booked and one "That time has just gone", every time;
- a customer booking against Update Booking on the same day, made longer and moved to the afternoon;
- two jobs swapping days: nearly half the time one of them is told "Please try again", as §8 says;
- a booking against Cancel Job.

After each round no job overlapped, and stacking the day again changed nothing. Without the day's jobs held in `holdDay()`, a third of the rounds of one case saved the day wrong, so that line is
needed, and it is enough. The trial is not kept in the repo.

**Step 3, the solution: built, played through on an in-memory copy of dev, and written to dev.** The model saves with no faults, and the page check finds nothing new on the seven pages that change. Played as the customer, the office and
an inspector through the real server, with made-up drives and no real emails: §2 to §7, Google not answering, and who is refused. On a real Postgres, 20 rounds each: three people opening a page, two customers for one place, Book a Job against
Schedule for one job, dropping a weekday against Update Booking, and Finalise Schedule pressed twice. Nothing wrong. **Not tried:** a browser, and Google itself.

The model is not in the repo. The scripts that build it, move the records and play it through are in `/private/tmp/claude-501/s/702052345973/scratchpad/` (`build.ts`, `move.ts`, `play.ts`, `play2.ts`, `together.ts`; `to-dev.ts` wrote it, and is not to be run again; `dev-backup-before-hours.json` is dev just before). A restart of the computer can clear that folder.

- **Open: the office is not told when driving times are not available** (§4). The scripts say "Driving times are not available just now…", but what a script says after saving is shown nowhere: a known gap in the platform (DSL_SPEC, `warn`).
  Until it is filled, the only sign is "Driving not known" in the day's totals.
- **The platform's parts are pushed** (074930a), which updates the deployed dev. That it did was not checked.
- **Names Claude gave.** Activities: List Days, List Parts of a Day, List Open Working Days, List Working Days (and Own, and Inspector). `act_add_days_off_inspectors` is now `act_add_indirect_time_inspectors`.
  Attributes: `booking_day`, `booking_part`, `wanted_day`, `schedule_day`, `schedule_part`, `finalise_day`, `indirect_type`, `hours_each`.
- **Different from §12's scripts:** `bookOn()` refuses a day that is gone (its weekday was just dropped). `updateBooking()` keeps "any time" when a job goes to another inspector on the same date, so that the customer's page does not change.
- **The customer's page shows the time window while the start is still the one they were told**, not only while the day is finalised. So a change that leaves their job alone does not take their time away.
- **Update Booking and Update Inspector use the record's own fields** (the user, 2027-01-02): `inspector`, `scheduled_at` (labelled Start), `duration_hours` and `home`. Not `new_inspector`, `new_start`, `new_hours` and `new_home`
  as in §6. `context.record_before` tells them what changed, so `updateBooking(job, was)` takes the job as it was. Only a new home address stacks the days and makes them planned again. J-0002 on dev has no hours, so Update Booking asks for them.
- **Edit Job always stacks the day**, so it has to be finalised again even when only the instructions changed. The inspector's list has the instructions in it.
- **Leave for all of a half replaces leave already there**, so entering it twice does not count twice. Training already there stays, and both are counted in the day's total.
- **Finalise Schedule asks first**: how many customers and inspectors it will email, and how many jobs that day are still under *Bookings to sort out*. It refuses a day with no jobs, and one where nothing has changed.
- **Update Booking asks about a long day only when it adds hours.** "About 10 hours" can be said of a day a little over 10, as it is to the nearest hour (§6).
- **Totals are shown only for a day with something on it.** An inspector with no home address always has "Driving not known", as the drive home is never known.
- **Free time shows from now on**, and not on a day marked `no_longer_worked`. Drives show from today; the rest from four weeks back, as today.
- **Size:** with three jobs on every day for six weeks, the Schedule page works for 8 inspectors and is past a script's limit at 12. Customers' days work for 12 and not 20.
- **Moving dev:** 84 slots become 21 working days; the day of leave becomes two pieces of indirect time; J-0001 and J-0002 are stacked in the morning, and J-0005, already started, stays where it is. All in one transaction, which
  stops and saves nothing if dev has changed in a way it does not expect, or Google does not answer. No one is emailed.

### Found by the cold test (2027-01-02), and fixed

Fixed and tried on a copy of dev. **The solution's part is not on dev yet:** the code has to be pushed first, as `stackDay()` now relies on `trips` answering null.

1. **No drive was drawn on any calendar.** `calendarBlocks()` answers the drives in lists within lists, deeper than the calendar read. It now reads them however deep (CALENDAR §2).
2. **Two jobs could overlap** for an inspector with no home address when a job's address is not found: no drive is known, and `stackDay()` took that for Google not answering. **`services.travel.trips` now answers null when no answer
   comes**, and an empty list when no drive is known (CALENDAR §5 and the server's SPEC say an empty list for both). Only `stackDay()` uses it.
3. **Update Booking is in the Job page's activity history.**
4. **Leave replaces only leave**, for all or part of that half, and other types only their own. Before, leave removed training and Add Working Days then opened the day.
5. **Update Booking refuses** to move a job to a dropped weekday, to a day the inspector does not work here, or to a day that is past. A job already on such a day can still be changed there.
6. **Today, only the time still left is offered**, by Schedule and on the calendar, and a half that is over is refused. A job booked today starts from now, and one whose set off time has passed keeps its time when the day is laid out
   again. New functions: `fromNow`, `nextFive`, `hoursFromNow`, `halfIsOver`, `openWorkingDays`.
7. **Add Indirect Time's email says which jobs moved**, and to when (`movedJobs`).
8. **Edit Job refuses 0 or fewer hours**, and asks about a long day when it adds hours. §6 does not list it among those that ask.

Left as they are, small: Update Inspector is refused while Google does not answer, even for a new name only. A call made by hand without `additional_days` is offered every day, not only those nearby. On a day the office has filled until
nearly midnight, a customer can be offered a gap and then refused, as the last job would pass midnight.

## The next version

### Decided with the user

- **No slots.** A day has a morning and an afternoon. No AM1 to PM3, no Add Slot, no second slot for a longer job. Slots brought
  start times, a third one that did not fit, and adding and removing them.
- **Hours are a setting: 5 in the morning, 5 in the afternoon, 10 a day.** A job uses its own hours and the real drive to it (half an hour until later the same day). What
  is left decides what a customer is offered. A line ball is decided by the numbers. The office may go over; a customer may not.
- **A job of any length is booked by the customer on its own hours**, not 2 at most. Quote already asks for the hours, and Accept
  Quote copies them to the job.
- **New jobs go near jobs already there**, by today's nearby rule, and stack in the order they are added.
- **Indirect hours**: training, office work and leave, from a list, use up hours of a morning or afternoon. A day's annual leave uses them
  all. No toolbox meetings for this business.
- **Two people booking at once**: a check just before saving whether the day would go over.
- **The customer's form**: they pick a day, then see morning and afternoon, each available or "not available". When both are, a third
  choice means any time that day, and they are encouraged to take it. A note says they will be advised the night before of a
  specific time window to expect.
- **No setting to leave morning and afternoon out.** This is Nick's solution, not a module, and he would never use it.
- **The Schedule page shows times, to scale, as today.** They leave home at 7:00, and the first job starts when they get there;
  the first afternoon job is at 12:30. Hiding the times was considered, and dropped once the rules gave real ones.
- **Start times: everything is stacked, and the others adjust when one changes.** Not "nothing moves by itself", which Claude suggested.
- **Start times use the real drives, and the drive itself is not stored.** When a day is stacked, Google is asked once. Each job gets a **set off time**
  beside its start, and the day's Working Days record gets the time they reach home (`home_at`); all rounded to 5 minutes. Travel is always the start less the
  set off time, so opening a calendar asks Google nothing. The first drive leaves home at 7:00, so a 20-minute drive starts the first job at 7:20, and it uses up the
  morning. 30 minutes when a drive is not known. The first afternoon job stays at 12:30, or later when the morning runs over. Not travel stored on the job
  (the user's first choice): Google's terms, read 2027-01-01, allow only map coordinates to be stored. Not a Milestones record type either (the user's idea):
  the day's record already exists. **Kilometres go from the calendar.** CALENDAR §5 changes with the build.
- **A switch for real drives** (the user, 2027-01-02): `real_drives` in the booking settings, on to begin with. Off, every drive in the schedule is 30 minutes and laying out a day asks Google nothing. Finding days with
  jobs nearby always asks Google, as it is the crucial part. Not one switch for both, as a customer could then be offered a day of jobs far away.
- **No fixed start** (the user, 2027-01-02): a tick box to keep a job at its time was agreed, then left out as not needed for now. A start the office enters only decides the job's place in the order.
- **Once customers have been told their times, a cancelled job does not move the next one.**
- **The afternoon stack stays at the start of the afternoon**, however short the morning is.
- **Driving in the totals** is the real drives: home to the first job, between jobs, and the last job to home.
- **The top of each day shows its total time**, and under it driving, jobs and indirect time. This replaces the red drive.
- **Two new record types**, Working Days and Indirect Time.
- **It stays in this solution, not a platform service**: booking here is the test of whether one would work.
- **Moving jobs by hand: an office activity, "Update Booking"**, which takes Schedule's place once a job is booked. The office enters the job's start
  time and duration, which set its start and end; it shows both.
- **Optimise Day: for now only the button, which does nothing.** Later it puts each day in the best driving order, from home
  and back, keeping to the morning or afternoon chosen, with Google's Route Optimization. Not our own ordering (Claude's suggestion).
  Not to be looked into until it is taken up.
- **Finalise Schedule**: done by hand, the afternoon before, for all inspectors at once. Pick the date (tomorrow to start with), confirm. It
  emails customers their time window the night before, not in the morning, as the first job starts soon after 7:00.

- **Google: use it for a while and see the real figures**, then decide. The booking form asks it only about days with room, and once a day is picked only about that day.
- **Until customers are told their times, jobs close up after a cancellation**, and **indirect time stays its own record type**, not a type of job. Claude said both would go in unless the user
  said otherwise.

### After the cold review (2027-01-01)

- **When Google does not answer, it is done by hand** (the user). The office can still book and change jobs; nothing else moves, and they are told to check the day. Customers cannot book online until it answers. Not
  keeping the drives the day already had, which Claude suggested.
- **A job that fits neither half but fits the day is always offered "Any time that day"** (the user).
- **A morning job that starts after 12:00 stays a morning job** (the user), unless the office changes its start.
- **The schedule does not change once customers are told, the day before** (the user). If it does, only a change of start, day or person lets a job go earlier than the time told.
- **The office's warning is a simple sum**, "about 11 hours". The user said to fix the rest and did not speak to this one.
- Worked out by Claude while fixing: a dropped weekday with a job on it is marked `no_longer_worked` and not offered; a corrected address, or a new home address, stacks the day again; the platform stops asking Google in a request once it has not answered; two people at once can mean "Please
  try again" instead of a wait; and how dev is moved from the slots.

### Suggested by Claude, and agreed by the user in one go (2027-01-01)

- The third choice reads "Any time that day" ("All day" sounds like the length of the inspection), is one choice of three and comes first.
- A job over 4.5 hours fits neither half, so it is offered only "Any time that day". Now by what fits, not by 4.5 hours (above).
- An "any time" job goes into the morning if there is room, otherwise the afternoon; the office can move it between the two.
- The afternoon starts later than 12:30 when the morning runs over.
- Each day also shows whether it is planned or finalised. No email gives a time before it is finalised.
- Finalise Schedule is the office's only. Each inspector gets their own list. Done again after a change, only customers whose window moved are emailed.
  The window is about an hour.
- Add Days Off grows into the activity for indirect hours ("Add Indirect Time"); it already takes days, part of a day and a type of leave.
- One setting of hours for everyone now; per inspector later if needed (the user raised it, and winter).

### For the spec to work out

- **Start times by hand against times worked out by the stack**: when the office changes one, do the others move, and does a later booking
  undo it? Today no form changes a job's start time: it comes from the slot, by Schedule.
- Whether that activity also changes the day and the inspector, and so takes the place of Schedule; Edit Job already changes the duration.
- Where indirect hours are kept, and what happens to the booking slot records and the jobs booked in them on dev.
- Whether a script can work out two weeks for every inspector (BOOKING §9 has what was measured for slots).
- Two at once: the second has to wait for the first, by changing a record both share (the inspector's, say). Slots gave this for free.
- The home rule (an hour from home for the first and last job), which today looks at slot times.
- What stays of: See additional days, Set Working Days, Add Working Days, Book a Job, *Bookings to sort out*, the 2 days' notice and the 3 days to change.
- Customers were promised four parts of a day in words (agreed 2026-12-31); it becomes morning or afternoon, in the emails and the portal too.
- Platform additions: a choice shown as not available (today one is offered or left out).
- Emails only: SMS is parked. Nothing runs on a schedule yet, so Finalise Schedule is pressed by a person.

## Not part of it, undecided

- Ticking days on and off on a calendar, for Add Working Days and days off: the user's idea, and unsure of it. A list that takes several already
  draws tick boxes, so it needs no new attribute component.
