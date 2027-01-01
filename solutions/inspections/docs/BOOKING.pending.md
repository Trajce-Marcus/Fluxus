# BOOKING: changes not yet in the spec

Where things stand, 2027-01-01. [BOOKING.md](BOOKING.md) describes what is built and running on dev: booking slots. **The next
version, below, replaces the slots. Nothing of it is built.** See CLAUDE.md, *Docs while iterating*.

**Next: a new session writes the spec for it**, from this file, BOOKING.md and the live model on dev; then a cold review, then the build.
It also changes [SPEC.md](SPEC.md) (jobs, inspectors, pages) and [docs/CALENDAR.md](../../../docs/CALENDAR.md).

## Done, on dev, not in the specs

- **Open Days is called Add Working Days**, because the old name did not say what it does. Name, description and message only;
  the id is still `act_open_days_inspectors`. SPEC.md names it too.

## The next version

### Decided with the user

- **No slots.** A day has a morning and an afternoon. No AM1 to PM3, no Add Slot, no second slot for a longer job. Slots brought
  start times, a third one that did not fit, and adding and removing them.
- **Hours are a setting: 5 in the morning, 5 in the afternoon, 10 a day.** A job uses its own hours plus half an hour for driving. What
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
- **The Schedule page shows times, to scale, as today.** The first morning job is on site at 7:30 (the drive there comes before);
  the first afternoon job is at 12:30. Hiding the times was considered, and dropped once the rules gave real ones.
- **Moving jobs by hand: an office activity, "Update Booking" or "Update Schedule"** (the name is not settled). The office enters the job's start
  time and duration, which set its start and end; it shows both.
- **Optimise Day: for now only the button, which does nothing.** Later it puts each day in the best driving order, from home
  and back, keeping to the morning or afternoon chosen, with Google's Route Optimization. Not our own ordering (Claude's suggestion).
  Not to be looked into until it is taken up.
- **Finalise Schedule**: done by hand, the afternoon before, for all inspectors at once. Pick the date (tomorrow to start with), confirm. It
  emails customers their time window the night before, not in the morning, as the first job is at 7:30.

### Suggested by Claude, for the spec to mark as such

- The third choice reads "Any time that day" ("All day" sounds like the length of the inspection), is one choice of three and comes first.
- A job over 4.5 hours fits neither half, so it is offered only "Any time that day".
- An "any time" job goes into the morning if there is room, otherwise the afternoon; the office can move it between the two.
- The afternoon starts later than 12:30 when the morning runs over.
- Each day shows its total hours, in place of the red drive warning, and whether it is planned or finalised. No email gives a time before it is finalised.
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
