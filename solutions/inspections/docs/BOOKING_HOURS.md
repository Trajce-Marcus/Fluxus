# Booking by hours: spec for the next version

**Status: written 2027-01-01, the user's answers added the same day (§11), and then the fixes from a cold review. Nothing is built. The build is next; the user wants no more cold reviews.**
It replaces the booking slots of [BOOKING](BOOKING.md), which still describes what runs on dev. It comes from
[BOOKING.pending.md](BOOKING.pending.md), BOOKING.md and the live model on dev, read the same day.

**How to read it.** Most of it was decided with the user.

- **Suggested** marks what Claude put forward. The user has since agreed to all of it in one go, so it is settled, but was not talked through point by
  point. A mark in a heading covers the whole section or table, and the name of every new record, field, activity and function.
- **New** marks what Claude worked out while writing in the user's later answers (§11) or fixing what the cold review found, and has not been put to them one by one.
- "As today" means as for the slots. It can change where the build needs it to (the user).

It is for Nick's solution only, not a platform service (the user, 2027-01-01). Booking here is the test of whether one would work.

## 1. How it works

- **A day has a morning and an afternoon.** Each has 5 hours, 10 in all. There are no slots.
- **A job uses its own hours and the drive to it**, by Google's estimate. 30 minutes is used only when a drive is not known.
- **What is left decides what a customer is offered.** The numbers decide a line ball. The office may go over; a customer may not.
- **The customer picks a day, then morning, afternoon or any time that day.** They can do so for a job of any length that fits.
- **New jobs go near jobs already there**, and stack in the order they are added. The inspector leaves home at 7:00, so a
  20-minute drive starts the first job at 7:20. The first afternoon job is at 12:30. **When one changes, the others adjust** (§4).
- **Training, office work and leave use up hours** in the same way.
- **The afternoon before, the office presses Finalise Schedule.** Each customer is then emailed the time to expect.

**Example**, rounded to 5 minutes:

| | Set off | Start | Finish |
| --- | --- | --- | --- |
| Job 1, 20 min from home | 7:00 | 7:20 | 9:20 |
| Job 2, 15 min away | 9:20 | 9:35 | 11:35 |
| Job 3, afternoon, 25 min away | 12:05 | 12:30 | 2:30 |
| Home, 35 min away | 2:30 | 3:05 | |

The morning is full once job 2 is in, and the next customer sees "Morning, not available".

## 2. What a customer sees

**Book** and **Change Booking** ask for:

1. **Day.** From the day after tomorrow to two weeks ahead, as today. **Suggested:** only days with something to offer.
2. **See additional days**, as today (§3).
3. **Part of the day.** Morning and Afternoon, each available or "not available". When both are available there is a third
   choice, any time that day, which they are encouraged to take.

- **Suggested:** the third choice reads "Any time that day" and comes first.
- **A job that fits neither half but fits the day is always offered "Any time that day"** (the user), as its only choice. That is most jobs over 4.5 hours, and a shorter one when the free
  time runs across midday.
- **Suggested:** a job over 9.5 hours (the day's hours less a 30-minute drive) is not offered, and the customer is told "We will contact you to arrange a time", as for a longer job today.
- **The note** says they will be told the night before what time to expect. **Suggested** wording, at the top of the form, where
  an activity's description already goes: "Choose a day, then a part of it. If you can, choose any time that day: it helps us
  plan. The evening before, we will email you the time to expect us."

Their job page and the portal's list show "Tuesday 12 January, morning", or "…, any time that day". This replaces the four
parts of a day in words (2026-12-31). **Suggested:** once the day is finalised they show the time window instead.

Changing a booking is as today: until 3 days before, and the hours they already hold are not offered back to them.

## 3. Which days are offered

As today (BOOKING §4), with hours in place of free slots:

- Inspectors who do that type of job, between their start and finish dates.
- Days that have jobs, when every one of them is within 30 minutes' drive. If there are none, empty days. Both, once *See
  additional days* is ticked.
- Two inspectors with room on one day are shown as one day. The one with jobs nearby is taken first, then the first by name.
- The server works it all out again at Submit.

**The home rule** (an hour from home, for the first and last job) looked at slot times. **Suggested:** it is checked unless the
choice is Morning, the day already has both a morning and an afternoon job, and the free time comes after a job, since only then is the new job surely in between.

**Days an inspector no longer works** are not offered. When a weekday is dropped (§6), a day with a job on it stays, marked `no_longer_worked`.

**Asking Google less** (the user left it to Claude). Google charges for each address compared, and the form asks when it opens, when *See additional days* is ticked, when a
day is picked, and at Submit. So it asks only about **days with room for the job**, and once a day is picked only about **that day**. At Submit the server checks the list of
days as well, so all of them are asked about again.

Roughly, for two inspectors with three jobs a day each, about 126 bookings a month: 9,000 lookups if the two weeks ahead are about half full, and 16,000, or about US$30 a month, if they are full. 10,000 are
free. Forms opened and left, and changed bookings, are extra. Stacking a day asks another Google service, with 10,000 free of its own: one request for each change to a day. These are estimates. **The user: use it
for a while, see the real figures, then decide** whether more is needed. What could come next is leaving out jobs clearly too far in a straight line, by map coordinates, which
Google lets us keep for 30 days.

## 4. Start times

**Every job is stacked, and the day adjusts** (the user). The day is laid end to end: a drive, a job, the next drive, the next job. Any change to a day lays it out
again: a booking, new hours, a cancellation, a job moved by the office, indirect time, or a corrected address. A new home address stacks all of that inspector's days from tomorrow.

| What happens | What the others do |
| --- | --- |
| A job gets longer | the ones after it move later |
| A job is cancelled or moved away | the ones after it in that half close up. Once customers have been told their times they stay |
| The morning gets shorter | the afternoon stays at 12:30 |
| The morning runs over | the afternoon starts later |
| A customer books | nothing moves, as the new job takes free time. **New:** a job after it can move by a few minutes, when the drive to it is now a different one |

**Times come from the real drives** (the user). When a day is stacked, Google is asked once for its drives, in order. Each job keeps its **set off time** and its start, and the
working day keeps the time the inspector reaches home, all rounded up to 5 minutes. The drive itself is not stored: it is the start less the set off time. So opening a
calendar asks Google nothing.

- **They leave home at 7:00.** The first drive uses up the morning: two 2-hour jobs fit when the two drives come to an hour or less.
- **The first afternoon job is at 12:30** however short the morning is. They set off in time for it, from home when they have no morning job.
- **A drive that is not known is 30 minutes**: no home address, or an address Google cannot find. Nearby jobs are within 30 minutes, so that is enough for them.
- **The estimate is without traffic**, and nothing is added for it. Two jobs 10 minutes apart have 10 minutes between them.

**The start the office enters only decides the job's place in the order**: 9:00, when the first job ends at 9:20, makes it the second. There is no way to make a job stay at a time: a Fixed start tick box was agreed, then left
out as not needed for now (the user, 2027-01-02).

**Real drives can be turned off** (the user, 2027-01-02), in case Google costs too much: `real_drives` in `bookingSettings()`, on to begin with.

- **Off, every drive in the schedule is 30 minutes**, the drives from and to home included, and laying out a day asks Google nothing. The first job then starts at 7:30.
- **Finding days with jobs nearby always asks Google**, and so does the hour from home (§3). That is the crucial part, and customers book as before.
- **New:** days already laid out keep their times until something on them changes.
- **New:** it saves little by itself, as nearly all of the lookups in §3 are for finding nearby days.

**When Google does not answer, it is done by hand** (the user). Nothing is stacked:

- **The office can still book and change jobs.** It goes at the time they entered. A newly booked one goes in the free time, or after the last job in that half, with 30 minutes for the drive. No other job moves.
- **New:** they are told "Driving times are not available just now, so the other jobs have not moved. Please check the day.", and put the rest right with Update Booking.
- **New:** the day's next change stacks it again, if Google answers, over any times set by hand.
- **Customers cannot book online until it answers**, as today.

**Once a day is finalised**, the plan should not change (the user), as customers are told only the evening before. If something does change, no customer's job is moved earlier than the time they were told, and it
moves later only when something is in the way.

The rest is **New**:

- A job that has started or finished stays where it is, and the ones after it follow. One before it that has not started can run into it, which the calendar shows.
- A job keeps its half: a morning job that runs past 12:00, or starts after it, is still a morning job (agreed by the user). Only a start the office changes can change the half.
- A day that would run past midnight is refused.
- Times are to 5 minutes when the jobs' hours are. A job of 1.3 hours ends at an odd minute.
- The form asks for the drive from the new job to the others, and a day is driven the other way. Where the two differ, a job can end a few minutes past its half.
- When the office changes the start, day or person of a job whose customer has been told a time, it is not held to that time, and they are emailed the new one when the day is finalised again.

**"Hours left" means the longest stretch still free** in that half, before the drive. A job fits when its drive and its hours do. The stretch ends half an hour before a job that follows
it, to leave room for the drive between them.

## 5. Records (Suggested)

**One record for each day an inspector works**, in place of its four slots. It was either this or working the days out each time
with no record. The record keeps what is built and tested: days made two weeks ahead, a calendar block the office can click, and something
for two bookings to wait on (§8). A script also cannot build a list from nothing.

**`rt_working_days`, Working Days.** Read by Admin and Inspector, as slots are.

| Field | Type | |
| --- | --- | --- |
| `inspector`, `day` | ref, date | one for each inspector and day |
| `morning_left`, `afternoon_left`, `day_left` | decimal | the longest free stretch, in hours: in each half, and in the whole day for a long job |
| `morning_at`, `afternoon_at`, `day_at` | datetime | when that stretch starts |
| `morning_after`, `afternoon_after`, `day_after` | ref → `rt_jobs` | **New:** the job before that stretch, where the next drive starts. Blank is home |
| `home_at` | datetime | when they reach home (the user). Blank with no jobs, or when that drive is not known |
| `job_hours`, `driving_hours`, `indirect_hours`, `total_hours` | decimal | the day's totals (§9). Driving is from home, between jobs, and back home |
| `finalised_at` | datetime | blank while planned. Any change to the day's bookings clears it |
| `no_longer_worked` | bool | **New:** the weekday was dropped but the day has a job or indirect time on it. Not offered to customers |

One function, `stackDay()`, lays out the day's jobs after any change to it, and then works out everything here but the last two.

**`rt_indirect_time`, Indirect Time.** Each record is one piece of time that is not a job: "Nick, Tuesday 12 January, morning, Training, 2 hours". One for
each half of a day, so a full day's leave is two. Same readers.

Why a record type and not fields on the working day: a day can hold several, each with its own type and hours, each can be removed by itself, and leave can be
entered months before that day's record is made. It also lets hours be added up by type later.

| Field | Type | |
| --- | --- | --- |
| `inspector`, `day`, `part_of_day` | ref, date, text | Morning or Afternoon |
| `type` | text | from the list in §6 |
| `starts_at`, `ends_at` | datetime | the free stretch when it fits, otherwise the start of that half. Jobs stack around it |
| `whole_part` | bool | **New:** it takes up all of that half. Jobs already there stay, for the office to move |
| `status` | text | Active or Removed |

It still holds when an inspector's usual days change.

**On the job:**

| Field | Type | |
| --- | --- | --- |
| `working_day` | ref → `rt_working_days` | blank when it is not booked |
| `part_of_day` (today's) | text | now Morning or Afternoon: where it sits |
| `any_time` | bool | the customer said any time that day |
| `scheduled_at` (today's), `scheduled_end` | datetime | its start and end |
| `sets_off_at` | datetime | when the inspector leaves for it |
| `time_off` | text | the type of indirect time over it, when there is some |
| `window_sent` | datetime | the start its customer was last emailed a window for. Cleared when the office changes its start, day or person |

**The settings** stay in one function, `bookingSettings()`: 5 and 5 hours, from 7:00 and 12:00, the first afternoon job at 12:30, real drives on (§4), 30 minutes for a drive that is not known, a window of
60 minutes, and today's two weeks, 2 days' notice, 30 and 60 minutes, and 3 days. The same hours apply to everyone for now;
hours per inspector, or for winter, come later if needed. After changing the hours, run Set Working Days for each inspector, which counts their days again.

## 6. Activities

| Activity | Who | What changes |
| --- | --- | --- |
| **On a job** | | |
| Book, Change Booking | the customer | §2 |
| Schedule `act_schedule_jobs` | Admin | **Suggested:** asks for a working day (each with its inspector and the hours left in each half) and a part of it, and only for a job waiting for a time |
| Update Booking `act_update_booking_jobs`, new | Admin | see below |
| Edit Job, Cancel Job | Admin | as today. New hours, a corrected address or a cancelled job stack the day again |
| **On an inspector** | | |
| Set Working Days, Add Working Days | an Admin, or the inspector | as today, making days instead of slots. Add Working Days still takes leave off those days, but **suggested:** not training or office work. **New:** dropping a weekday deletes its empty days from tomorrow and marks the others `no_longer_worked`; adding it back clears the mark |
| Update Inspector | as today | **New:** a new home address stacks their days from tomorrow |
| Add Indirect Time, today's Add Days Off | the same | see below |
| Add Slot | | goes |
| **On a working day** | | |
| Book a Job, today's on a slot | Admin | **Suggested:** from a free block on the calendar: picks a waiting job and the part of the day. Its second time goes |
| **On indirect time** | | |
| Remove Indirect Time `act_remove_indirect_time`, new, **suggested** | an Admin, or the inspector | from its block on the calendar, after "Are you sure?" |
| **On the Schedule page** | | |
| Finalise Schedule `act_finalise_schedules`, new | §7. **Suggested:** Admin only | §7 |
| Optimise Day `act_optimise_days`, new | **Suggested:** Admin only | only the button, which does nothing. **Suggested:** it says "Not available yet", so that nobody thinks it worked |
| Check Working Days `act_check_working_days`, today's Check Booking Slots | as today | makes missing days as a page opens |

**Update Booking** (the name is the user's choice). The office enters the job's start time and duration, which set its start and end. The
others adjust (§4).

- **Suggested:** it also asks for the inspector, and its start is a date and time, all filled in with what the job has now. It can then move a
  job to another day or person, and takes Schedule's place once a job is booked. The Job page shows one or the other.
- **New:** its questions are not the job's own fields, but `new_start`, `new_hours` and `new_inspector`, filled in by a starting value (§9). The job's own fields would be saved before the script runs, and it
  could no longer tell what the office changed, or who the job was with.
- **Suggested:** "shows both" means the start and end on the calendar and the Job page. A form cannot show an end that changes as they type.
- **Suggested:** when the start is changed, one before 12:00 is a morning job. If the inspector does not work that day it is refused, and says to add the day first.
  Opening the day by itself would offer it to customers.

**Going over.** **Suggested:** Schedule, Book a Job and Update Booking say so first ("Nick will have about 11 hours on Tuesday 12 January.") and the
office chooses Continue or Cancel, which forms can already do. **New:** it is a simple sum, as the day cannot be stacked before they choose: the day's total, the job's hours, and 30 minutes for the
drive, to the nearest hour. It is asked when that comes to more than 10. Book a Job asks it itself, as the warnings of the Schedule it starts are passed over. With no room left, the job goes after the last one in that half, and the
afternoon moves later if it has to.

**Add Indirect Time.** Training, office work and leave, from a list, use up hours of a morning or afternoon. A day's annual leave uses them
all. No toolbox meetings. The rest is **Suggested**:

- It grows out of Add Days Off: first and last day (four weeks at most), the type, Morning and Afternoon to tick (blank is both), and hours
  in each, blank for all of them.
- The types: Annual leave, Sick leave, Public holiday, Other leave, Training, Office work.
- The Admins are still emailed when an inspector enters their own.
- All of a half can be taken over jobs already booked, as days off do today. Those stay and are listed under *Bookings to sort out*.
- **New:** for part of a half, the jobs there move around it. If that goes over the day's hours, the form says so first, as above.

*Bookings to sort out* (Jobs page) is otherwise as today: jobs under indirect time, or after their inspector's finish date, until they are moved.

## 7. Finalise Schedule, and the emails

Done by hand, the afternoon before, for all inspectors at once. The office picks the date, tomorrow to start with, and confirms. It emails
each customer their time window that evening, not in the morning, as the first job starts soon after 7:00. Emails only: SMS is parked, and
nothing runs on a schedule yet.

**Suggested:**

- **The window is an hour from the start**: "between 10:00 am and 11:00 am", for a job planned at 10:00.
- **Each inspector gets their own list**: times, addresses, hours and instructions, in order.
- **Done again after a change**, it emails only customers whose time has moved, and only inspectors whose day has changed. That includes jobs
  that moved because another one did.
- **No email gives a time before the day is finalised**, to the inspector either. Their calendar shows the planned times.

**New:**

- **The date** is today or later. For today, a job already started or finished is left out.
- **An inspector with no jobs that day** is not emailed.
- **A customer's time has moved** when the job's start is not its `window_sent`. **An inspector's day has changed** when its `finalised_at` is blank.

**The emails (Suggested):**

| When | The customer | The inspector |
| --- | --- | --- |
| Book, Change Booking, Schedule | the day and part of it, as today | the job, the day and part of it |
| Update Booking, to another day, half or person | the same, unless they said any time and the day is the same | the same. The one it was with is told, as today |
| Update Booking, within the same half, and any job that moves because of another | nothing until it is finalised | nothing |
| Finalise Schedule | their window | their list |
| Edit Job, Cancel Job | as today | as today, with the part of the day for the time |

If a day changes after it was finalised it is planned again, and the office has to finalise it again. The Schedule page shows that (§9).

## 8. Two people at once

Decided: a check just before saving whether the day would go over.

**Suggested:** booking first takes hold of the working day by changing it, and a second booking for that day waits. It then reads the hours
left as the first one saved them. If its half has gone it is refused: "That time has just gone. Please choose another." Bookings on
other days do not wait.

Stacking makes this matter more, as each booking can now change every job on its day.

**New: sometimes one is told to try again instead of waiting.** An activity holds its own job first, then the day, then the day's other jobs. So when a customer books on a day while the office changes a job already on
it, or two jobs swap days, each can be waiting for the other. Postgres stops one of them, and that person sees "Someone else was changing this at the same moment. Please try again." Nothing is saved wrongly.

**To prove before it is built on** (§10, step 2): a job the server has already read in the same call is not read afresh, unless it is held too. So
`holdDay()` also holds the day's jobs. Reading the code says that is enough; it has not been tried.

## 9. Pages (Suggested)

Decided: the Schedule page shows times, to scale, and has the two buttons.

| Page | Change |
| --- | --- |
| Schedule | times, to scale, as today. Finalise Schedule and Optimise Day at the top |
| Job, Inspector Job | start and end, and Morning or Afternoon in place of the slot |
| Jobs, My Jobs | the column "Slot" becomes "Part of day" |
| Inspector, My Jobs | the calendar as below; the buttons follow §6 |
| Customer's job, portal | §2 |

**On every calendar:**

- **Booked**: one block, from start to end, whatever its length. Jobs in two slots are no longer a special case.
- **Free**: the free stretch of each half, "2.5 hours left", rounded to a quarter of an hour. A click starts Book a Job, which asks for the half again.
- **Indirect time**: its type, for its own hours. A click removes it, after asking.
- **The day's totals** at the top of each day, for each inspector (decided): **Total time**, and under it **Driving**, **Jobs** and **Indirect**, in hours. They replace the
  red on a drive that does not fit. The drives stay, in yellow.

For example: "Total time 9.1 h. Driving 2.1 h, Jobs 6 h, Indirect 1 h. Planned".

- **They come from the day's record**, so nothing is asked of Google to show them.
- **New: red when the total is over 10 hours.** It also says planned or finalised. The total counts the drive home, which booking does not, so a day full for customers can be a
  little over.
- **The drives** are strips from the set off time to the start, and from the last job to home. **They no longer say kilometres**, which would have to be stored or asked for each time.
  The map icon stays. **New:** a strip is drawn at least 15 minutes long, as today, so that a drive of 0 minutes is still seen. A strip is red when it does not fit, which now happens only on a day done by hand, or around a job already started.
- **New:** "Driving not known" in the totals, when the drive home is not known for a day with jobs, so a day done by hand can be seen.
- With Everyone chosen, each inspector has their own totals, by name.

### What the platform needs

Any solution can use these. The first follows from "not available", and the second from Update Booking and "tomorrow to start with".

1. **A choice shown as not available.** A list leaves a choice out or offers it. A row with `not_available: true` is drawn grey with "not
   available", cannot be picked, and is refused by the server.
2. **A starting value for a question.** Update Booking needs it (§6), and so does "tomorrow to start with": only an update's own fields are filled in today. SPEC's *Out of this spec*
   wants the same for a finding's category.
3. **Blocks for a whole day on the calendar**, for the totals. It has no such row today.
4. **New: `services.travel.minutes(address, rows)`**: the minutes from an address to each row's `address`, by the row's id. `within` says only whether each is within so many minutes. Both share
   the same answers in one request, so it costs nothing more. `trips`, built for the calendar, gives a day's drives in order. `minutes` never fails: a row whose address is blank
   or cannot be found is left out, and all of them are when the first address cannot be found or Google does not answer. Minutes are to the nearest one, as in `trips`.
5. **New: one wait for Google in a request.** Each call can wait 5 seconds, and Change Booking makes several while it holds the day. Once Google has not answered one, the rest of that request does not ask it again.

## 10. Order of building (Suggested)

1. The platform's parts (§9).
2. Two bookings at once, on a real Postgres, as `try-same-moment.ts` does for slots: two customers for the last hours of a morning, and a
   booking against Update Booking on the same day. Either a wait or "Please try again" is right (§8); a wrong day is not.
3. The solution, played through on an in-memory copy of dev, then written to dev in one go.
4. Cold test, then the user tries it.

**What is on dev now.** 84 booking slots and two inspectors. Five jobs: three booked, all of 2 hours or with none given, and two waiting. **Suggested:**
the three become Morning, Morning and Afternoon, and are stacked; the one day of annual leave becomes indirect time.

**New:** a working day is made for each inspector and day found in the slots, not from their usual weekdays, so that days added by hand are kept. `open_until` is cleared, or the check would make nothing. The slots are
deleted before their record type, which the server requires. Their activity history goes with them.

**What goes:** `rt_booking_slots`; Add Slot; the lists of free and second slots; the attributes for slots; and the functions `allParts`, `makeSlot`,
`workDay`, `isBetween`, `slotName`, `inWords`, `eachOnce`, `takeSlot`, `takeSecondSlot`, `nextSlot`, `leaveOf` and `timesFor`.

**What is rewritten (New),** as it depends on slots: `appointment` (the emails, the customer's job page and the portal), `customerBooking` (today by `hours_online`; now the 9.5 hours of §2), `tellBooked`, `tellCancelled`, `tellEdited`,
`tellAdminsDaysOff`, `calendarBlocks`, `calendarTrips`, `makeDays`, `dropDays`, `topUpSlots` and `shortOfSlots`.

**Words to change too:** the Hours question says "Customers book up to 2 hours themselves", and so does SPEC's table of activities. SPEC and
[CALENDAR](../../../docs/CALENDAR.md) §4 and §5 change when the docs are finalized.

**Not in this version:** Optimise Day doing anything (later, each day in the best driving order from home and back, keeping to the half
chosen), moving jobs by dragging, hours per inspector, and SMS. Ticking days on and off on a calendar is undecided, and not part of it.

## 11. The user's answers, 2027-01-01

1. **Start times:** stack everything and adjust. Claude had suggested that nothing moves by itself.
2. **Update Booking** is the name, and it takes Schedule's place once a job is booked.
3. **Working Days and Indirect Time** are two new record types. They asked how indirect time is one: §5 says why.
4. **Totals at the top of each day**: total time, with driving, jobs and indirect under it.
5. **What stays as today:** change it as needed.
6. **Everything else marked Suggested:** do it.

They also left it to Claude to keep the working out apart from Nick's records (§12).

**Later the same day:**

- **Not a platform service.** This is the test of whether one would work.
- **A time the office enters is not fixed.** Claude had it stay put. A Fixed start tick box was agreed instead, and left out on 2027-01-02.
- **Real drives**, not half an hour for every job. 30 minutes only when a drive is not known.
- **Set off times, and the time they reach home on the working day.** The user's first choice was travel time stored on the job. Google's terms allow only map coordinates to be stored
  (read 2027-01-01). A start time is our own plan, though the drive can still be worked out from it. Their Milestones record type was not needed, as the day's record exists.
- **No kilometres** on the calendar.
- **Use Google for a while**, then decide whether to do more about what it costs (§3).

**After the cold review**, also 2027-01-01:

- **When Google does not answer, it is a manual exercise** for the office. Claude had suggested keeping the drives the day already had.
- **A job that fits neither half but fits the day** is always offered any time that day.
- **A morning job that starts after 12:00 stays a morning job.**
- **A job moved after its customer was told** does not matter much: they are told only the day before, and the schedule does not change after that. The small fix is in anyway.
- **Fix the rest, with no more cold reviews.** That includes the office's "about 11 hours", which they did not speak to.

Claude said these would go in unless the user said otherwise: jobs close up after a cancellation until customers are told, and indirect time stays its own record type, not a type of job.

**To ask Nick:** whether leaving home at 7:00, 5 and 5 hours, and 12:30 for the first afternoon job suit him, whether he wants some slack for traffic, an hour's window, and the usual working days of both inspectors.

## 12. The scripts (Suggested)

**Tried 2027-01-02** on an in-memory copy of the live model, through the real server, with made-up drives. These did what this spec says:

- **Booking:** a morning filled by two 2-hour jobs; a third refused; any time going to the morning; a 6-hour job; the office going over; a gap filled after a cancellation; nearby days first;
  a customer too far from home.
- **Stacking:** a job made longer, moved, cancelled, moved to another day, and changed after the day was finalised; training; leave over a job.
- **The cold review's cases**, run again on these scripts after the fixes and without Fixed start: each now comes out right, or as §4 says.
- **Google not answering:** the office booking over, moving a job, and making one longer; a customer refused; the day stacked again once it answers.
- **Real drives off:** three jobs booked by customers, 30 minutes apart, with nothing asked of Google to lay out the day; a customer too far away still refused; 600 random changes, no faults.
- **1,200 random changes** to two days. No job overlapped another or training, none moved earlier than its customer was told, none left home before 7:00, and
  no afternoon job started before 12:30. A customer's booking moved another job seven times, by 5 minutes.

**How many inspectors a script can manage:** 20, with three jobs each on every day for two weeks and half of them nearby, took under 0.2 seconds. 25 went past a script's limit, where half an hour for every job
allowed 40. Google's own time is not in that.

**Not tried:** two at once, Google, `services.travel.minutes` itself (the trial worked it out with `trips`), two inspectors on one day, and everything outside these functions:
the calendar's lists, the forms of Update Booking and Add Indirect Time, Finalise Schedule and the emails.

**Waiting:** stacking asks Google while it holds the day, so a second booking for that day waits too, for 5 seconds or so at worst when Google does not answer (§9).

**14 days of three jobs** can be stacked in one script, which a new home address needs.

**The working out is kept apart from Nick's records where that is simple**, so it can be lifted out if a second solution needs it: `driveMinutes()`, `longestFree()`, `startIn()`, `fitsIn()` and `jobBefore()` are
given what they need and read no record. `stackDay()` and `openDays()` do both: a script can filter records by field but can only loop over rows handed to it.

`dayFromNow()` and `whoDoes()` are today's.

### Settings and times

A script cannot add hours to a time, so times are worked out in minutes since midnight.

```
function bookingSettings() {
  return {
    days_ahead: 14,
    days_notice: 2,
    minutes_between_jobs: 30,
    minutes_from_home: 60,
    days_to_change: 3,
    real_drives: true,
    drive_not_known: 30,
    morning_from: '07:00',
    morning_hours: 5,
    afternoon_from: '12:00',
    afternoon_first_job: '12:30',
    afternoon_hours: 5,
    window_minutes: 60
  }
}
```

```
function minuteOf(time) {
  return round(services.time.hoursBetween('00:00', time) * 60)
}
```

```
function atMinute(on_day, minute) {
  if minute < 0 or minute >= 24 * 60 { fail('That is more than fits in the day. Please choose another.') }
  let past = minute % 60
  return services.time.at(on_day, ((minute - past) / 60) + ':' + iif(past < 10, '0', '') + past)
}
```

```
function jobMinutes(job) {
  return round(iif(job.duration_hours > 0, job.duration_hours, 2) * 60)
}
```

### Drives and free time

`driveMinutes()` rounds up to 5 minutes. In `longestFree()`, `jobs` and `others` are the day's jobs and its indirect time.

```
function driveMinutes(drives, id) {
  for each d in drives {
    if d.id = id { return d.minutes + (5 - d.minutes % 5) % 5 }
  }
  return bookingSettings().drive_not_known
}
```

```
function drivesFrom(address, rows) {
  if not bookingSettings().real_drives { return [] }
  return services.travel.minutes(address, rows)
}
```

```
function driveAfter(job, inspector, drives, homes) {
  if job is not null { return driveMinutes(drives, job.id) }
  return driveMinutes(homes, inspector.id)
}
```

```
function startIn(half, free_from, drive) {
  let start = free_from + drive
  let first = minuteOf(bookingSettings().afternoon_first_job)
  return iif(half = 'Afternoon' and start < first, first, start)
}
```

```
function fitsIn(half, free_at, free_hours, minutes, drive) {
  let from = minuteOf(services.time.format(free_at, 'HH:mm'))
  return startIn(half, from, drive) + minutes <= from + round(free_hours * 60)
}
```

```
function longestFree(jobs, others, opens, closes) {
  let best = 0
  let best_from = opens
  for each list in [[{ until: opens }], jobs, others] {
    for each start in list {
      let from = iif(start.until < opens, opens, start.until)
      let until = closes
      let taken = from >= closes
      for each these in [jobs, others] {
        for each t in these {
          if t.from <= from and t.until > from { taken = true }
          if t.from > from and t.from < until { until = t.from }
        }
      }
      if not taken and until - from > best {
        best = until - from
        best_from = from
      }
    }
  }
  return { from: best_from, hours: best / 60 }
}
```

### Stacking and counting a day

`stackDay()` answers false when Google did not, and the office's activities then say so (§4). In that case each job keeps the end it has, or the one it was just given, so Edit Job sets `scheduled_end` from the new hours before it
calls this. It goes through the jobs in order.

```
function stackDay(day_id) {
  let at = records.working_days.where(id = day_id).first
  let others = partIndirect(at)
  let jobs = records.jobs.where(working_day = day_id).orderBy(scheduled_at, id)
  let real = bookingSettings().real_drives
  let trips = []
  if real {
    trips = services.travel.trips(jobs.select(id, route: day_id, address, start: scheduled_at,
      hours: iif(duration_hours > 0, duration_hours, 2), home: inspector.home))
  }
  let drives = trips.where(not (id like '%-home')).select(id: visit, minutes)
  let by_hand = real and trips.count = 0 and (jobs.count > 1 or (jobs.count = 1 and at.inspector.home is not null))
  let after = minuteOf(bookingSettings().morning_from)
  for each job in jobs.select(id, status, duration_hours, part_of_day, window_sent, scheduled_at, scheduled_end) {
    let ends = minuteOf(services.time.format(job.scheduled_end, 'HH:mm'))
    if job.status != 'Scheduled' {
      after = iif(ends > after, ends, after)
    } else if by_hand {
      records.jobs.where(id = job.id).update({ scheduled_at: atMinute(at.day, ends - jobMinutes(job)) })
    } else {
      let drive = driveMinutes(drives, job.id)
      let start = startIn(job.part_of_day, after, drive)
      if job.window_sent is not null {
        let told = minuteOf(services.time.format(job.window_sent, 'HH:mm'))
        start = iif(told > start, told, start)
      }
      for each o in others {
        if start - drive < o.until and start + jobMinutes(job) > o.from { start = o.until + drive }
      }
      after = start + jobMinutes(job)
      records.jobs.where(id = job.id).update({ sets_off_at: atMinute(at.day, start - drive), scheduled_at: atMinute(at.day, start),
        scheduled_end: atMinute(at.day, after) })
    }
  }
  let home_at = null
  if not real and jobs.count > 0 and at.inspector.home is not null { home_at = atMinute(at.day, after + bookingSettings().drive_not_known) }
  for each t in trips.where(id like '%-home').select(id: 'home', minutes) {
    home_at = atMinute(at.day, after + driveMinutes([t], 'home'))
  }
  countDay(day_id, home_at)
  return not by_hand
}
```

```
function partIndirect(at) {
  return records.indirect_time.where(inspector = at.inspector.id and day = at.day and status = 'Active' and whole_part != true).orderBy(starts_at).select(
    from: minuteOf(services.time.format(starts_at, 'HH:mm')),
    until: minuteOf(services.time.format(ends_at, 'HH:mm')))
}
```

```
function countDay(day_id, home_at) {
  let rules = bookingSettings()
  let at = records.working_days.where(id = day_id).first
  let jobs = jobsOn(day_id)
  let others = indirectOn(at)
  let job_minutes = 0
  let driving = 0
  let indirect = 0
  let last = 0
  for each o in others { indirect = indirect + o.until - o.from }
  for each j in jobs {
    job_minutes = job_minutes + j.until - j.start
    driving = driving + j.start - j.sets_off
    last = iif(j.until > last, j.until, last)
    let off = null
    for each o in others {
      if o.from < j.until and o.until > j.start { off = o.type }
    }
    if off != j.time_off { records.jobs.where(id = j.id).update({ time_off: off }) }
  }
  if home_at is not null { driving = driving + minuteOf(services.time.format(home_at, 'HH:mm')) - last }
  let opens = minuteOf(rules.morning_from)
  let noon = minuteOf(rules.afternoon_from)
  let closes = noon + rules.afternoon_hours * 60
  let morning = longestFree(jobs, others, opens, opens + rules.morning_hours * 60)
  let afternoon = longestFree(jobs, others, noon, closes)
  let whole = longestFree(jobs, others, opens, closes)
  at.update({ home_at: home_at,
    job_hours: job_minutes / 60, driving_hours: driving / 60, indirect_hours: indirect / 60, total_hours: (job_minutes + driving + indirect) / 60,
    morning_left: morning.hours, morning_at: atMinute(at.day, morning.from), morning_after: jobBefore(jobs, morning.from),
    afternoon_left: afternoon.hours, afternoon_at: atMinute(at.day, afternoon.from), afternoon_after: jobBefore(jobs, afternoon.from),
    day_left: whole.hours, day_at: atMinute(at.day, whole.from), day_after: jobBefore(jobs, whole.from) })
}
```

```
function jobsOn(day_id) {
  let drive = bookingSettings().minutes_between_jobs
  return records.jobs.where(working_day = day_id).orderBy(scheduled_at, id).select(id, time_off,
    sets_off: minuteOf(services.time.format(sets_off_at, 'HH:mm')),
    start: minuteOf(services.time.format(scheduled_at, 'HH:mm')),
    until: minuteOf(services.time.format(scheduled_end, 'HH:mm')))
    .select(id, time_off, sets_off, start, until, from: iif(sets_off < start - drive, sets_off, start - drive))
}
```

```
function jobBefore(jobs, minute) {
  let before = null
  for each j in jobs { if j.until <= minute { before = j.id } }
  return before
}
```

```
function indirectOn(at) {
  return records.indirect_time.where(inspector = at.inspector.id and day = at.day and status = 'Active').select(type,
    from: minuteOf(services.time.format(starts_at, 'HH:mm')),
    until: minuteOf(services.time.format(ends_at, 'HH:mm')))
}
```

```
function holdDay(day_id) {
  records.working_days.where(id = day_id).update({ finalised_at: null })
  records.jobs.where(working_day = day_id).update({ working_day: day_id })
}
```

### Booking a job on a day

`over` is true for the office, which may go over. The three that change a day answer false when it was not stacked. `leaveDay()` also serves Cancel Job. These give the job its place in the order, and `stackDay()` its time.

```
function bookOn(job, day_id, choice, over) {
  let left = leaveDay(job)
  holdDay(day_id)
  let on = records.working_days.where(id = day_id).first
  let minutes = jobMinutes(job)
  let drives = drivesFrom(job.address, records.jobs.where(working_day = day_id).select(id, address))
  let homes = drivesFrom(job.address, records.inspectors.where(id = on.inspector.id and home is not null).select(id, address: home))
  let to_morning = driveAfter(on.morning_after, on.inspector, drives, homes)
  let to_afternoon = driveAfter(on.afternoon_after, on.inspector, drives, homes)
  let fits_morning = fitsIn('Morning', on.morning_at, on.morning_left, minutes, to_morning)
  let fits_afternoon = fitsIn('Afternoon', on.afternoon_at, on.afternoon_left, minutes, to_afternoon)
  let part = choice
  if choice = 'Any time' { part = iif(fits_morning or not fits_afternoon, 'Morning', 'Afternoon') }
  let fits = iif(part = 'Morning', fits_morning, fits_afternoon)
  let from = iif(part = 'Morning', on.morning_at, on.afternoon_at)
  let drive = iif(part = 'Morning', to_morning, to_afternoon)
  if choice = 'Any time' and not fits {
    drive = driveAfter(on.day_after, on.inspector, drives, homes)
    fits = fitsIn('Morning', on.day_at, on.day_left, minutes, drive)
    from = on.day_at
  }
  if not fits {
    if not over { fail('That time has just gone. Please choose another.') }
    let last = records.jobs.where(working_day = on.id and part_of_day = part).orderBy(scheduled_end desc).first
    from = iif(last is null, services.time.at(on.day, iif(part = 'Morning', bookingSettings().morning_from, bookingSettings().afternoon_from)), last.scheduled_end)
    drive = driveAfter(last, on.inspector, drives, homes)
  }
  let start = startIn(part, minuteOf(services.time.format(from, 'HH:mm')), drive)
  job.update({ status: 'Scheduled', working_day: on.id, inspector: on.inspector.id, part_of_day: part, any_time: choice = 'Any time',
    scheduled_at: from, sets_off_at: atMinute(on.day, start - drive), scheduled_end: atMinute(on.day, start + minutes) })
  return stackDay(on.id) and left
}
```

```
function leaveDay(job) {
  if job.working_day is null { return true }
  let old = job.working_day.id
  holdDay(old)
  job.update({ working_day: null, time_off: null, sets_off_at: null, window_sent: null })
  return stackDay(old)
}
```

```
function updateBooking(job, inspector_id, start, hours) {
  let on = records.working_days.where(inspector = inspector_id and day = services.time.format(start, 'yyyy-MM-dd')).first
  if on is null { fail('They do not work that day. Add the day first.') }
  let same_day = job.working_day is not null and job.working_day.id = on.id
  let starts = minuteOf(services.time.format(start, 'HH:mm'))
  let same_start = same_day and minuteOf(services.time.format(job.scheduled_at, 'HH:mm')) = starts
  let left = same_day or leaveDay(job)
  holdDay(on.id)
  let part = iif(starts < minuteOf(bookingSettings().afternoon_from), 'Morning', 'Afternoon')
  let not_known = bookingSettings().drive_not_known
  job.update({ duration_hours: hours, working_day: on.id, inspector: on.inspector.id, any_time: same_day and job.any_time = true,
    part_of_day: iif(same_start, job.part_of_day, part), window_sent: iif(same_start, job.window_sent, null),
    scheduled_at: atMinute(on.day, iif(same_start or starts = 0, starts, starts - 1)),
    sets_off_at: iif(same_start, job.sets_off_at, atMinute(on.day, iif(starts < not_known, 0, starts - not_known))),
    scheduled_end: atMinute(on.day, starts + round(hours * 60)) })
  return stackDay(on.id) and left
}
```

`overHours()` is what the before hooks of Schedule, Book a Job and Update Booking, and of Add Indirect Time, ask: null when the day stays within its hours, otherwise the words to show. For
Update Booking on the same day, `hours` is only what is added, and no drive is.

```
function overHours(at, hours, with_drive) {
  let rules = bookingSettings()
  let total = at.total_hours + hours + iif(with_drive, rules.drive_not_known / 60, 0)
  if total <= rules.morning_hours + rules.afternoon_hours { return null }
  return at.inspector.name + ' will have about ' + round(total) + ' hours on ' + services.time.format(at.day, 'EEEE d MMMM') + '.'
}
```

### What a customer is offered

`daysFor()` and `partsFor()` fill the two lists, and `pickDay()` chooses the inspector at Submit. Given a day, `openDays()` looks only at that one.

```
function openDays(booking, additional_days, wanted) {
  let rules = bookingSettings()
  let first_day = dayFromNow(rules.days_notice)
  let last_day = dayFromNow(rules.days_ahead)
  let minutes = jobMinutes(booking)
  let staff = records.inspectors.where(finish_date is null or finish_date > now())
  let able = whoDoes(staff, booking.job_type)
  let room = records.working_days
    .where(no_longer_worked != true and day >= first_day and day <= last_day and (wanted is null or day = wanted)
      and (morning_left * 60 >= minutes or afternoon_left * 60 >= minutes or day_left * 60 >= minutes)
      and inspector.start_date <= day and (inspector.finish_date is null or inspector.finish_date > day)
      and able like '%' + inspector.id + '%')
  let booked = records.jobs.where(working_day in room.values(id) and id != booking.id)
  let free_staff = staff.where(id in room.values(inspector) and home is not null)
  let close = services.travel.within(booking.address, booked.values(address), rules.minutes_between_jobs)
  let homes = services.travel.within(booking.address, free_staff.values(home), rules.minutes_from_home)
  let unknown = close is null or homes is null
  if booked.count = 0 and free_staff.count = 0 {
    unknown = services.travel.within(booking.address, [booking.address], 1) is null
  }
  if unknown {
    fail('We could not find your address on the map. Please contact us to arrange a time.')
  }
  let far_days = booked.where(address not in close).values(working_day)
  let near = booked.where(working_day not in far_days)
  let near_days = near.values(working_day)
  let mornings = near.where(part_of_day = 'Morning').values(working_day)
  let both_halves = near.where(part_of_day = 'Afternoon' and working_day in mornings).values(working_day)
  let drives = drivesFrom(booking.address, near.select(id, address))
  let from_home = drivesFrom(booking.address, free_staff.where(home in homes).select(id, address: home))
  let days = room.where(id not in far_days).orderBy(day, inspector.name)
    .select(id, on_day: services.time.format(day, 'yyyy-MM-dd'), near: id in near_days,
      home_ok: inspector.home is null or inspector.home in homes, in_middle: id in both_halves and morning_after is not null,
      fits_morning: fitsIn('Morning', morning_at, morning_left, minutes, driveAfter(morning_after, inspector, drives, from_home)),
      fits_afternoon: fitsIn('Afternoon', afternoon_at, afternoon_left, minutes, driveAfter(afternoon_after, inspector, drives, from_home)),
      fits_day: fitsIn('Morning', day_at, day_left, minutes, driveAfter(day_after, inspector, drives, from_home)))
    .select(id, on_day, near, morning: fits_morning and (home_ok or in_middle),
      afternoon: fits_afternoon and home_ok, whole: fits_day and not fits_morning and not fits_afternoon and home_ok)
    .where(morning = true or afternoon = true or whole = true)
  if days.where(near = true).count > 0 and additional_days.count = 0 {
    days = days.where(near = true)
  }
  if days.count = 0 {
    fail('We have no times to offer online just now. Please contact us to arrange one.')
  }
  return days
}
```

```
function daysFor(booking, additional_days) {
  let said = ''
  let ids = ''
  for each d in openDays(booking, additional_days, null) {
    if not (said like '%' + d.on_day + '%') {
      said = said + d.on_day + ' '
      ids = ids + d.id + ' '
    }
  }
  return records.working_days.where(ids like '%' + id + '%').orderBy(day)
    .select(id: services.time.format(day, 'yyyy-MM-dd'), name: services.time.format(day, 'EEEE d MMMM'))
}
```

```
function partsFor(booking, additional_days, wanted) {
  let morning = false
  let afternoon = false
  let whole = false
  if wanted is null { return [] }
  for each d in openDays(booking, additional_days, wanted) {
    if d.on_day = wanted {
      morning = morning or d.morning
      afternoon = afternoon or d.afternoon
      whole = whole or d.whole
    }
  }
  if whole and not morning and not afternoon {
    return [{ id: 'Any time', name: 'Any time that day' }]
  }
  if whole or (morning and afternoon) {
    return [{ id: 'Any time', name: 'Any time that day' }, { id: 'Morning', name: 'Morning', not_available: not morning },
      { id: 'Afternoon', name: 'Afternoon', not_available: not afternoon }]
  }
  return [{ id: 'Morning', name: 'Morning', not_available: not morning }, { id: 'Afternoon', name: 'Afternoon', not_available: not afternoon }]
}
```

```
function pickDay(booking, additional_days, wanted, choice) {
  let best = null
  let best_near = false
  for each d in openDays(booking, additional_days, wanted) {
    let suits = (choice != 'Afternoon' and d.morning) or (choice != 'Morning' and d.afternoon) or (choice = 'Any time' and d.whole)
    if d.on_day = wanted and suits and (best is null or (d.near and not best_near)) {
      best = d.id
      best_near = d.near
    }
  }
  if best is null { fail('That time has just gone. Please choose another.') }
  return best
}
```
