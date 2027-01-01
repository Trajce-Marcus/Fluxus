# BOOKING: changes not yet in the spec

Where things stand, 2027-01-01. [BOOKING.md](BOOKING.md) describes what is built and running on dev: booking slots. **The next
version, below, replaces the slots. Nothing of it is built.** See CLAUDE.md, *Docs while iterating*.

**The spec for it is written** (2027-01-01): [BOOKING_HOURS.md](BOOKING_HOURS.md), with the user's answers in its §11. It answers
*For the spec to work out*, below. It has everything below. A cold review is done and its fixes are in the spec. **Next: the build. No more cold reviews (the user).**
It also changes [SPEC.md](SPEC.md) (jobs, inspectors, pages) and [docs/CALENDAR.md](../../../docs/CALENDAR.md).

## Done, on dev, not in the specs

- **Open Days is called Add Working Days**, because the old name did not say what it does. Name, description and message only;
  the id is still `act_open_days_inspectors`. SPEC.md names it too.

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
- Worked out by Claude while fixing: a dropped weekday with a job on it is marked `no_longer_worked` and not offered; a corrected address, or a new home address, stacks the day again; Update Booking's questions have
  their own names and starting values; the platform stops asking Google in a request once it has not answered; two people at once can mean "Please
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
