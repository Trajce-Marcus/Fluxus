# Booking: spec for the inspections solution

**Status: built, and on dev since 2027-01-02 (model version 8). Cold-tested the same day, and the faults found are fixed. Nobody has tried it in a browser yet.** It replaced the
booking slots of 2026-12-31: [BOOKING_SLOTS](archive/BOOKING_SLOTS.md), kept as history.

It is for Nick's solution only, not a platform service (the user, 2027-01-01). Booking here is the test of whether one would work
([SCHEDULING](../../../docs/SCHEDULING.md), parked). Most of it was decided with the user. §2 says what, and what Claude suggested.

## 1. How it works

- **A day has a morning and an afternoon.** Each has 5 hours, 10 in all. There are no slots.
- **A job uses its own hours and the drive to it**, by Google's estimate. 30 minutes is used only when a drive is not known.
- **What is left decides what a customer is offered.** The numbers decide a line ball. The office may go over; a customer may not.
- **The customer picks a day, then morning, afternoon or any time that day.** They can do so for a job of any length that fits.
- **New jobs go near jobs already there**, and stack in the order they are added. The inspector leaves home at 7:00, so a
  20-minute drive starts the first job at 7:20. The first afternoon job is at 12:30. **When one changes, the others adjust** (§4).
- **Training, office work and leave use up hours** in the same way.
- **The afternoon before, the office presses Finalise Schedule.** Each customer is then emailed the time to expect.
- **Inspectors look after their own days**: their usual days, extra days and indirect time. The office can do the same for any of them.

**Example**, rounded to 5 minutes:

| | Set off | Start | Finish |
| --- | --- | --- | --- |
| Job 1, 20 min from home | 7:00 | 7:20 | 9:20 |
| Job 2, 15 min away | 9:20 | 9:35 | 11:35 |
| Job 3, afternoon, 25 min away | 12:05 | 12:30 | 2:30 |
| Home, 35 min away | 2:30 | 3:05 | |

The morning is full once job 2 is in, and the next customer sees "Morning, not available".

## 2. Decided

**By the user, 2027-01-01 and 2027-01-02:**

- **No slots.** They brought start times, a third one that did not fit, and adding and removing them.
- **Everything is stacked, and the others adjust when one changes.** Not "nothing moves by itself", which Claude suggested.
- **The start times use the real drives.** 30 minutes only when a drive is not known.
- **The drive itself is not stored.** Each job has a set off time, and the working day the time they reach home. Not travel stored on the job, the user's first choice: Google's terms, read
  2027-01-01, let only map coordinates be kept. Not a Milestones record type either, as the day's record already exists.
- **A switch for real drives**, in case Google costs too much. Not one switch for finding nearby days as well: a customer could then be offered a day of jobs far away.
- **No fixed start.** A tick box to keep a job at its time was agreed, then left out as not needed for now.
- **When Google does not answer, the office does it by hand.** Not keeping the drives the day already had, which Claude suggested.
- **A job that fits neither half but fits the day is always offered "Any time that day".**
- **A morning job that starts after 12:00 stays a morning job**, unless the office changes its start.
- **The afternoon stack stays at the start of the afternoon**, however short the morning is.
- **The schedule does not change once customers are told**, the day before. A cancelled job does not then move the next one.
- **Working Days and Indirect Time are two new record types.** The day's totals show at the top of each day, in place of the red drive.
- **Update Booking** is the office's way to move a booked job. It uses the record's own fields.
- **Finalise Schedule** is done by hand, the afternoon before, for all inspectors at once.
- **Optimise Day is only a button for now**, which does nothing (§9).
- **Use Google for a while and see the real figures**, before doing more about what it costs (§4).
- **No setting to leave mornings and afternoons out.** This is Nick's solution, not a module.

**Suggested by Claude, and agreed in one go:** the wording "Any time that day", as the first of three choices; an "any time" job goes in the morning if there is room, otherwise the afternoon; planned or
finalised shown on each day; Finalise Schedule for the office only, with a list for each inspector and a window of an hour; one setting of hours for everyone. The names of the other
activities, attributes and functions are Claude's, and were not put to the user one by one.

**Still true from the slots (2026-12-31):**

- Customers change their own booking, as a new attempt at one, but not within 3 days of it. They are emailed each time.
- Customers book from the day after tomorrow, so that nobody books at 11 at night for the next morning, and up to two weeks ahead (Nick).
- The hours are on the job, not the type of job.
- Inspectors enter their own days off, with a type of leave and no approval, even over a booking. Everyone with the Admin role is emailed.
- Booked or not booked, with nothing tentative.
- Only customers have Book and Change Booking. The office has its own.

## 3. Records

**`rt_working_days`, Working Days.** One record for each day an inspector works. Read by Admin and Inspector.

| Field | Type | |
| --- | --- | --- |
| `inspector`, `day` | ref, date | one for each inspector and day |
| `morning_left`, `afternoon_left`, `day_left` | decimal | the longest free stretch, in hours: in each half, and in the whole day for a long job |
| `morning_at`, `afternoon_at`, `day_at` | datetime | when that stretch starts |
| `morning_after`, `afternoon_after`, `day_after` | ref → `rt_jobs` | the job before that stretch, where the next drive starts. Blank is home |
| `home_at` | datetime | when they reach home. Blank with no jobs, or when that drive is not known |
| `job_hours`, `driving_hours`, `indirect_hours`, `total_hours` | decimal | the day's totals (§6). Driving is from home, between jobs, and back home |
| `finalised_at` | datetime | blank while planned. Any change to the day's bookings clears it |
| `no_longer_worked` | bool | the weekday was dropped but the day has a job or indirect time on it. Not offered |

Why a record, and not days worked out each time: it gives the office a block to click and two bookings something to wait on (§8.4), and a script cannot build a list from nothing.

**`rt_indirect_time`, Indirect Time.** One piece of time that is not a job: "Nick, Tuesday 12 January, morning, Training, 2 hours". One for each half of a day, so a full day's leave is two. Same readers.

| Field | Type | |
| --- | --- | --- |
| `inspector`, `day`, `part_of_day` | ref, date, text | Morning or Afternoon |
| `type` | text | Annual leave, Sick leave, Public holiday, Other leave, Training or Office work |
| `starts_at`, `ends_at` | datetime | the free stretch when it fits, otherwise the start of that half. Jobs stack around it |
| `whole_part` | bool | it takes up all of that half. Jobs already there stay, for the office to move |
| `status` | text | Active or Removed |

Why a record type, and not fields on the working day: a day can hold several, each with its own type and hours, each can be removed by itself, and leave can be
entered months before that day's record is made. So it still holds when the usual days change. Hours can also be added up by type later.

**On the job:**

| Field | Type | |
| --- | --- | --- |
| `duration_hours` | decimal | 2 to start with. Quote and Requote ask for it, and Accept Quote copies it here. Blank counts as 2 |
| `working_day` | ref → `rt_working_days` | blank when it is not booked |
| `inspector` | ref → `rt_inspectors` | the working day's |
| `part_of_day` | text | Morning or Afternoon: where it sits |
| `any_time` | bool | the customer said any time that day |
| `scheduled_at`, `scheduled_end` | datetime | its start and end |
| `sets_off_at` | datetime | when the inspector leaves for it |
| `time_off` | text | the type of indirect time over it, when there is some |
| `window_sent` | datetime | the start its customer was last emailed a window for. Cleared when the office changes its start, day or person |

**On the inspector:**

| Field | |
| --- | --- |
| `home` (text) | their home address. Blank: the drives from and to home are not known, and the hour from home is not checked. Never shown to a customer |
| `job_types` (text, several) | the types of job they do, at least one. Customers are offered them for those only |
| `work_days` (text, several) | the weekdays they usually work. None: no days are made for them, and theirs are added by hand |
| `open_until` (date), `open_weekdays` (text, several) | how far ahead their days have been made, and for which weekdays. Set by the scripts |

**What the business may want to change is in two functions** (§12), so each change is one edit in the Console. `bookingSettings()` has the hours of a day, the two weeks (four at most), the 2 days' notice, the 30 and 60 minutes, the
3 days, the window and the switch for real drives. `jobTypes()` has the types of job. After changing the hours, run Set Working Days for each inspector, which counts their days again.

### How the days are made

**One function does it, `topUpDays()`, and any activity's hook can call it.** If a current inspector's days do not reach two weeks ahead, it makes the missing ones on their usual
weekdays. When nothing is missing it does nothing, so the days are made once a day at most.

- **Check Working Days calls it** as a customer opens their job, the office opens the Schedule page or a job, or an inspector opens My Jobs. The page waits for it.
- **So do Create Inspector and Set Working Days.**
- **It catches up** after days when nobody came, and it only adds.
- **When the usual days change**, a new weekday's days are made at once. A dropped weekday's empty days from tomorrow go, and one with something on it stays, marked `no_longer_worked`. Adding the weekday back
  clears the mark.

## 4. Days and times

### What a customer is offered

**Book** and **Change Booking** ask for:

1. **Day**, from the day after tomorrow to two weeks ahead: only days with something to offer.
2. **Additional days**, a tick box: "See additional days", and beside it "These days may be subject to change. Please choose your preferred one anyway."
3. **Part of the day.** Morning and Afternoon, each available or "not available". When both are available, a third choice comes first: "Any time that day".

- **A job that fits neither half but fits the day** has "Any time that day" as its only choice. That is most jobs over 4.5 hours, and a shorter one when the free time runs across midday.
- **A job over 9.5 hours** (the day's hours less a 30-minute drive) is not offered, and the customer is told "We will contact you to arrange a time."

**Which days:**

- Of inspectors who do that type of job, between their start and finish dates.
- Days that have jobs, when **every one of them is within 30 minutes' drive**. If there are none, empty days. Both, once *See additional days* is ticked.
- Two inspectors with room on one day are shown as one day. The one with jobs nearby is taken first, then the first by name.
- **Home:** within an hour of the inspector's home, for the first and last job. It is checked unless the choice is Morning, the day already has both a morning and an afternoon job, and the free time
  comes after a job, since only then is the new job surely in between.
- Not a day marked `no_longer_worked`.

At Submit the server works it all out again, so a time that has gone is refused. When there is nothing to offer, or the address cannot be found, the customer is asked to contact the office.

### Start times

**Every job is stacked, and the day adjusts.** The day is laid end to end: a drive, a job, the next drive, the next job. Any change to a day lays it out
again: a booking, a cancellation, Edit Job, Update Booking, or indirect time. A new home address lays out all of that inspector's booked days from tomorrow.

| What happens | What the others do |
| --- | --- |
| A job gets longer | the ones after it move later |
| A job is cancelled or moved away | the ones after it in that half close up. Once customers have been told their times they stay |
| The morning gets shorter | the afternoon stays at 12:30 |
| The morning runs over | the afternoon starts later |
| A customer books | nothing moves, as the new job takes free time. A job after it can move by a few minutes, when the drive to it is now a different one |

**Times come from the real drives.** When a day is stacked, Google is asked once for its drives, in order. Each job keeps its **set off time** and its start, and the
working day the time the inspector reaches home, all rounded up to 5 minutes. The drive is the start less the set off time, so opening a calendar asks Google nothing.

- **They leave home at 7:00**, and the first drive uses up the morning: two 2-hour jobs fit when the two drives come to an hour or less.
- **The first afternoon job is at 12:30** however short the morning is. They set off in time for it, from home when they have no morning job.
- **A drive that is not known is 30 minutes**: no home address, or an address Google cannot find.
- **The estimate is without traffic**, and nothing is added for it.
- **The start the office enters only decides the job's place in the order**: 9:00, when the first job ends at 9:20, makes it the second.
- **A job that has started or finished stays where it is**, and the ones after it follow. One before it that has not started can run into it, which the calendar shows.
- **A job keeps its half.** Only a start the office changes can change it.
- **A day that would run past midnight is refused.**
- Times are to 5 minutes when the jobs' hours are. A job of 1.3 hours ends at an odd minute.
- The form asks for the drive from the new job to the others, and a day is driven the other way. Where the two differ, a job can end a few minutes past its half.

**Today:** only the time still left is offered, by Schedule and on the calendar, and a half that is over is refused. A job booked today starts from now. One whose set off time has passed
keeps its time when the day is laid out again.

**Once a day is finalised**, if something does change, no customer's job is moved earlier than the time they were told, and it moves later only when something is in the way.
When the office changes the start, day or person of a job, it is not held to that time.

**"Hours left" means the longest stretch still free** in that half, before the drive. A job fits when its drive and its hours do. The stretch ends half an hour before a job that follows
it, to leave room for the drive between them.

### When Google does not answer

- **The office can still book and change jobs.** Nothing is stacked. A newly booked job goes in the free time, or after the last job in that half, with 30 minutes for the drive. No other job moves, and the
  office puts the rest right with Update Booking.
- **Open: the office is not told.** The scripts say "Driving times are not available just now, so the other jobs have not moved. Please check the day.", but what a script says after saving is shown nowhere, a
  known gap in the platform (DSL_SPEC, `warn`). Until it is filled, the only sign is "Driving not known" in the day's totals.
- **The day's next change stacks it again**, if Google answers, over any times set by hand.
- **Customers cannot book online until it answers.**
- **Update Inspector is refused when it has a home address**, even for a new name only, as the address is checked each time.

### What Google costs

- **Real drives can be turned off**: `real_drives` in `bookingSettings()`. Every drive in the schedule is then 30 minutes, and laying out a day asks Google nothing. Days already laid out keep their times until something
  on them changes. Finding days with jobs nearby always asks Google, and so does the hour from home.
- **It saves little by itself**, as nearly all of the lookups are for finding nearby days. Google charges for each address compared, and the form asks when it opens, when *See additional days* is ticked, when a day is
  picked, and at Submit. So it asks only about days with room for the job, and once a day is picked only about that day.
- **Roughly**, for two inspectors with three jobs a day each, about 126 bookings a month: 9,000 lookups if the two weeks ahead are about half full, and 16,000, or about US$30 a month, if they are full. 10,000 are
  free. Forms opened and left, and changed bookings, are extra. Stacking a day asks another Google service, with 10,000 free of its own: one request for each change to a day. These are estimates.
- **What could come next** is leaving out jobs clearly too far in a straight line, by map coordinates, which Google lets us keep for 30 days.

## 5. Activities

| Activity | Who | What |
| --- | --- | --- |
| **On a job** | | |
| Book `act_book_jobs` | the job's customer; Accepted; 9.5 hours at most | §4 |
| Change Booking `act_change_booking_jobs` | the same; Scheduled, at least 3 days away | the same. The hours they already hold are not offered back to them |
| Schedule `act_schedule_jobs` | Admin; Accepted | a working day, each with its inspector and the hours left in each half, and a part of it |
| Update Booking `act_update_booking_jobs` | Admin; Scheduled | see below |
| Edit Job `act_edit_jobs` | Admin; Accepted or Scheduled | address, hours, instructions. Refuses 0 or fewer hours. It always lays the day out again, so the day has to be finalised again even when only the instructions changed: the inspector's list has them |
| Cancel Job `act_cancel_jobs` | Admin; not Cancelled or Inspected | its day closes up |
| **On an inspector** | | |
| Create Inspector, Update Inspector | Admin | home address, refused if the map does not know it, and types of job. Create also asks for the usual working days. A new home address lays out their booked days again from tomorrow |
| Set Working Days `act_set_working_days_inspectors` | an Admin, or the inspector | the weekdays they usually work (§3) |
| Add Working Days `act_open_days_inspectors` | the same | extra days, or days off they will work after all, up to two weeks at a time. It takes leave off those days, but not training or office work. Called Open Days until 2027-01-01, which did not say what it does; the id is as it was |
| Add Indirect Time `act_add_indirect_time_inspectors` | the same | see below |
| **On a working day** | | |
| Book a Job `act_book_working_days` | Admin; today or later, and the inspector works then | from free time on the calendar: a waiting job and the part of the day. It holds the job if it is still Accepted, since an activity started by another skips its own condition, then starts Schedule on it |
| **On indirect time** | | |
| Remove Indirect Time `act_remove_indirect_time` | an Admin, or the inspector | from its block on the calendar, after "Are you sure?" |
| **On the app itself** | | |
| Finalise Schedule `act_finalise_schedules` | Admin | §7 |
| Optimise Day `act_optimise_days` | Admin | only the button: "Optimise Day is not available yet." |
| Check Working Days `act_check_working_days` | whoever may use the app, when days are missing | calls `topUpDays()`. The page starts it, and nobody presses it |

**Update Booking** has the inspector, the start (date and time) and the hours, each with the job's current value. The start and hours set its end, and the others adjust.

- It can move a job to another day or person. When the start is changed, one before 12:00 is a morning job.
- **It refuses** a day the inspector does not work ("They do not work that day. Add the day first."), a dropped weekday, a day outside their start and finish dates, and a day that is past. A job already on
  such a day can still be changed there. Opening the day by itself would offer it to customers.
- "Any time" stays when a job goes to another inspector on the same date, so the customer's page does not change.
- `context.record_before` (§8.10) tells its script what changed.

**Going over.** Schedule, Book a Job, Update Booking, Edit Job and Add Indirect Time say so first ("Nick will have about 11 hours on Tuesday 12 January."), and the
office chooses Continue or Cancel. It is a simple sum, as the day cannot be stacked before they choose: the day's total, the hours added, and 30 minutes for the
drive when a job comes to the day, to the nearest hour. It is asked when that comes to more than 10, so "about 10 hours" can be a little over. Update Booking and Edit Job ask only when they add hours. With no room left, the job goes after the last one in that half, and the
afternoon moves later if it has to.

**Add Indirect Time** has the first and last day (four weeks at most), the type, Morning and Afternoon to tick (blank is both), and the hours in each (blank is all of it).

- **All of a half** can be taken over jobs already booked. Those stay and are listed under *Bookings to sort out*.
- **Part of a half:** the jobs there move around it.
- **Leave for all of a half replaces leave already there**, so entering it twice does not count twice. Training or office work for all of a half replaces only its own type. What stays is counted in the day's total too.
- The other Admins are emailed when an inspector enters their own (§7).

**Where each one is listed.** An app starts only what is on its page's list, and a call about a record needs the activity in that record type's workflow.

| | In the workflow of | On the lists of these pages |
| --- | --- | --- |
| Book, Change Booking | Jobs | the customer's Job |
| Schedule, Update Booking | Jobs | Job, Jobs |
| Edit Job | Jobs | Job |
| Set Working Days, Add Working Days, Add Indirect Time | Inspectors | Inspector, My Jobs |
| Book a Job | Working Days | Schedule, Inspector |
| Remove Indirect Time | Indirect Time | Schedule, Inspector, My Jobs |
| Finalise Schedule, Optimise Day | none: the app's own | Schedule |
| Check Working Days | none: the app's own | the customer's Job, Schedule, Job, My Jobs |
| `act_list_days`, `act_list_parts_of_day`, `act_list_open_working_days` | Jobs | none needed: the forms ask them |
| `act_list_waiting_jobs` | Working Days | none needed |
| `act_list_working_days`, `act_list_own_working_days` | Working Days | Schedule; My Jobs |
| `act_list_inspector_working_days`, `act_get_inspector_page` | Inspectors | Inspector |
| `act_get_own_inspector` | Inspectors | My Jobs |
| `act_list_bookings_to_sort_out` | Jobs | Jobs |

## 6. Pages

| Page | |
| --- | --- |
| Schedule (office, `pages/calendar`) | the calendar of every inspector. Finalise Schedule and Optimise Day at the top |
| Job, Inspector Job | start and end, and Morning or Afternoon. The office's has Schedule or Update Booking, whichever the job needs, and its activity history lists both |
| Jobs, My Jobs | the column "Part of day", beside the time |
| Jobs | *Bookings to sort out*, above the list: jobs under indirect time, or after their inspector's finish date, until they are moved |
| Inspector, My Jobs | that inspector's own calendar, and the buttons of §5 |
| Customer's job, Customer Portal | "Tuesday 12 January, morning", or "…, any time that day". Once their day is finalised, the time window, while the start is still the one they were told. Book or Change Booking, and a line saying what they can do |

**On every calendar** ([CALENDAR](../../../docs/CALENDAR.md) §4):

- **The day's totals** at the top of each day, for each inspector: **Total time**, and under it **Driving**, **Jobs** and **Indirect**, in hours, and planned or finalised. Red when the total is over 10. Only for a day with something
  on it. They come from the day's record, so nothing is asked of Google.
- The total counts the drive home, which booking does not, so a day full for customers can be a little over.
- **"Driving not known"** in the totals, when the drive home is not known for a day with jobs: done by hand, or an inspector with no home address, who always has it.
- **Booked**: one block, from start to end. A click opens the job.
- **Free**: the free stretch of each half, "2.5 hours left", to a quarter of an hour. From now on, and not on a day marked `no_longer_worked`. A click starts Book a Job, for the office.
- **Indirect time**: its type, for its own hours. A click removes it, after asking.
- **The drives**: strips from the set off time to the start, and from the last job to home, from today. At least 15 minutes long, so that a drive of 0 minutes is still seen. Red when it does not fit, which now happens only
  on a day done by hand, or around a job already started. **No kilometres**, which would have to be stored or asked for each time.

Booked jobs, indirect time and totals go back four weeks.

## 7. Finalise Schedule, and the emails

Done by hand, the afternoon before, for all inspectors at once. The office picks the date, tomorrow by default, and confirms. It emails
each customer their time window that evening, not in the morning, as the first job starts soon after 7:00. Emails only: SMS is parked, and
nothing runs on a schedule yet.

- **The window is an hour from the start**: "between 10:00 am and 11:00 am", for a job planned at 10:00.
- **Each inspector gets their own list**: times, addresses, hours and instructions, in order. One with no jobs that day is not emailed.
- **It asks first**: how many customers and inspectors it will email, and how many jobs that day are still under *Bookings to sort out*.
- **It refuses** a day that is past, one with no jobs, and one where nothing has changed.
- **Done again after a change**, it emails only customers whose time has moved (the job's start is not its `window_sent`), and only inspectors whose day has changed (its `finalised_at` is blank).
- For today, a job already started or finished is left out.
- **No email gives a time before the day is finalised**, to the inspector either. Their calendar shows the planned times.

| When | The customer | The inspector |
| --- | --- | --- |
| Book, Change Booking, Schedule, Book a Job | the day and part of it, what they can still do, and the link to their portal | the job, the day and part of it. One it was with before is told it is no longer theirs |
| Update Booking, to another day, half or person | the day and part of it, unless they said any time and the date is the same | the same |
| Update Booking within the same half, and any job that moves because of another | nothing until it is finalised | nothing |
| Finalise Schedule | their window | their list |
| Edit Job, when it is booked | nothing | the address, hours and instructions as they now are |
| Cancel Job, when it was booked | which booking is cancelled | the same |

**Add Indirect Time**, entered by an inspector for themselves, emails everyone else with the Admin role: who, which days or part of them, the type and hours, how many jobs are under it, and which jobs moved and to when.

## 8. What the platform gives

Any solution can use all of it. 1 to 7 came with the slots and have the same numbers in [BOOKING_SLOTS](archive/BOOKING_SLOTS.md) §8, which has more on why.

1. **The operation's time zone** ([OPERATION_TIME_ZONE](../../../docs/OPERATION_TIME_ZONE.md)).
2. **`services.time.format` and `services.time.at`**: a date in words, and the moment of a clock time on a day. A script cannot add hours to a time, so the scripts here work in minutes since midnight.
3. **`services.travel.within(address, addresses, minutes)`**: which addresses are near. It fails when Google does not answer, so a customer is never offered a guess. An address of which Google can read only the
   state is placed in the middle of Victoria, and nobody is told.
4. **Two people at the same moment.** Activities on one record take turns, and a filtered update waits for the rows someone is changing.
   - **Booking first takes hold of the working day** by changing it, and of its jobs (`holdDay()`). A second booking for that day waits, then reads the hours left as the first one saved them. If its half has gone it is refused:
     "That time has just gone. Please choose another." Without the day's jobs held too, a third of the rounds of one trial saved the day wrong.
   - **Sometimes one is told to try again instead of waiting.** When a customer books on a day while the office changes a job already on it, or two jobs swap days, each can be waiting for the other. Postgres stops one: "Someone
     else was changing this at the same moment. Please try again." Nothing is saved wrongly.
   - Stacking asks Google while it holds the day, so the second waits for that as well, 5 seconds or so at worst.
5. **The standard form**: plain words, tick boxes, and a list that asks again only when what it asks about changes.
6. **Starting an activity as a page opens** (`openingActivityId`).
7. **`services.users.withRole(roleId)`**: the emails of the people who hold a role.
8. **A choice shown as not available** (2027-01-02): a row with `not_available: true`.
9. **An attribute's default value**, `default_value` (2027-01-02): for an activity that is not an update. Finalise Schedule's day is the only one here: `now().addDays(1)`.
10. **`context.record_before`** (2027-01-02): the record as it was before an update, for its after hook. Update Booking and Update Inspector read it.
11. **Blocks for a whole day on the calendar** (2027-01-02), for the totals ([CALENDAR](../../../docs/CALENDAR.md) §2).
12. **`services.travel.minutes(address, rows)`** (2027-01-02): the minutes from an address to each row's. It shares `within`'s answers, so it costs nothing more.
13. **One wait for Google in a request** (2027-01-02): each call can wait 5 seconds, and Change Booking makes several while it holds the day.
14. **`services.travel.trips(visits)`**: a day's drives, in order. Null when Google does not answer, and an empty list when no drive is known (2027-01-02). `stackDay()` depends on the difference: taking one for the other, it
    once let two jobs overlap.

8 to 13 are in the SPECs of [engine](../../../packages/engine/docs/SPEC.md), [server](../../../packages/server/docs/SPEC.md) and [page-runtime](../../../packages/page-runtime/docs/SPEC.md).

## 9. Not in this version, and left as it is

- **Optimise Day doing anything.** Later it puts each day in the best driving order, from home and back, keeping to the morning or afternoon chosen, with Google's Route Optimization. Not our own ordering, which Claude
  suggested. Not to be looked into until the user takes it up.
- **Moving jobs by dragging, hours per inspector or for winter, and SMS.**
- **Undecided: ticking days on and off on a calendar**, for Add Working Days and days off: the user's idea, and unsure of it. A list that takes several already draws tick boxes.
- **A customer cancelling a booking themselves.** They contact the office.
- Public holidays are entered by hand, as indirect time.

**Small, and left:**

- A call made by hand without `additional_days` is offered every day, not only those nearby.
- On a day the office has filled until nearly midnight, a customer can be offered a gap and then refused, as the last job would pass midnight.
- Two customers far apart who take the same empty day in the same second: the second is not checked again for being near the first. The office can move one.

**How big it can get.** With three jobs on every day for six weeks, the Schedule page works for 8 inspectors and is past a script's limit at 12. Customers' days work for 12 and not 20. A new home address
can stack 14 days of three jobs in one go. That, or a second solution wanting the same thing, is when the parked service is worth another look.

## 10. Built and tested

Built 2027-01-02 and written to dev the same day, in two goes: the build (model version 7), then the cold test's fixes (model version 8). 84 slots became 21 working days, a day of leave two pieces of indirect time, and the three booked jobs
were kept. The model is not in the repo; the scripts below are copied from it.

- **Played through** on an in-memory copy of dev, behind the real server, with made-up drives and no real emails: as the customer, the office and an inspector, with Google not answering, and who is refused.
- **Thousands of random changes**: no job overlapped another or training, none moved earlier than its customer was told, and no afternoon job started before 12:30.
- **Two at once, on a real Postgres**: two customers for the last hours of a morning, a booking against Update Booking and against Cancel Job, two jobs swapping days, Book a Job against Schedule, dropping a weekday against Update Booking, and Finalise
  Schedule pressed twice. Nothing wrong.
- **Cold test, 2027-01-02.** Eight faults, all fixed: no drive was drawn on any calendar; two jobs could overlap when no drive was known; Update Booking was missing from the Job page's activity history; leave removed training; Update Booking took
  days it should not; today's hours already gone were offered; the email about indirect time did not say which jobs moved; and Edit Job took 0 hours.

**Not tried:** a browser, Google's real answers, and the deployed dev site.

## 11. To ask Nick

- Whether leaving home at 7:00, 5 and 5 hours, and 12:30 for the first afternoon job suit him.
- Whether he wants some slack for traffic, and whether an hour's window is right.
- The usual working days of both inspectors.
- The full list of enquiry fields, which are mandatory, and any surcharges.

## 12. The scripts

**Taken from dev on 2027-01-02, model version 8.** The model is where they run; change them there, and here when the docs are finalized.

The working out is kept apart from Nick's records where that is simple, so it can be lifted out if a second solution needs it: `driveMinutes()`, `longestFree()`, `startIn()`, `fitsIn()` and `jobBefore()` are given what they need and read no record. `stackDay()` and
`openDays()` do both: a script can filter records by field but can only loop over rows handed to it.

### Settings and times

What the business may want to change about booking: how far ahead and at what notice, the driving limits, the hours of a day, and whether real drives are used.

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

The types of job, for the enquiry forms and for what each inspector does.

```
function jobTypes() {
  return ['Pre-purchase inspection']
}
```

The days of the week, for an inspector’s usual working days.

```
function allDays() {
  return ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
}
```

The types of indirect time that are days off.

```
function leaveTypes() {
  return ['Annual leave', 'Sick leave', 'Public holiday', 'Other leave']
}
```

The date so many days from today.

```
function dayFromNow(n) {
  return date(services.time.format(now().addDays(n), 'yyyy-MM-dd'))
}
```

A clock time as minutes since midnight.

```
function minuteOf(time) {
  return round(services.time.hoursBetween('00:00', time) * 60)
}
```

The moment of a minute of a day. Refused past midnight.

```
function atMinute(on_day, minute) {
  if minute < 0 or minute >= 24 * 60 { fail('That is more than fits in the day. Please choose another.') }

  let past = minute % 60
  return services.time.at(on_day, ((minute - past) / 60) + ':' + iif(past < 10, '0', '') + past)
}
```

A minute of the day, up to the next five.

```
function nextFive(minute) {
  return iif(minute > 23 * 60 + 55, minute, minute + (5 - minute % 5) % 5)
}
```

When free time really starts: for time today that has already begun, now, to the next five minutes.

```
function fromNow(at) {
  if at > now() or services.time.format(at, 'yyyy-MM-dd') != services.time.format(now(), 'yyyy-MM-dd') { return at }

  return atMinute(at, nextFive(minuteOf(services.time.format(now(), 'HH:mm'))))
}
```

The hours still left of free time, leaving out what has gone today.

```
function hoursFromNow(at, hours) {
  let gone = minuteOf(services.time.format(fromNow(at), 'HH:mm')) - minuteOf(services.time.format(at, 'HH:mm'))
  return iif(hours * 60 > gone, hours - gone / 60, 0)
}
```

Whether a morning or afternoon is over: only ever so for today or a day past.

```
function halfIsOver(on_day, part) {
  let rules = bookingSettings()
  let closes = minuteOf(rules.afternoon_from) + iif(part = 'Morning', 0, rules.afternoon_hours * 60)
  return atMinute(on_day, closes) <= now()
}
```

How long a job takes, in minutes: 2 hours when it does not say.

```
function jobMinutes(job) {
  return round(iif(job.duration_hours > 0, job.duration_hours, 2) * 60)
}
```

### Making the days

Makes the working days that are missing, so that every current inspector has them two weeks ahead. Does nothing when none are.

```
function topUpDays() {
  let last = dayFromNow(bookingSettings().days_ahead)

  for each who in shortOfDays() {
    let claimed = records.inspectors.where(id = who.id and (open_until is null or open_until < last))
      .update({ open_until: last, open_weekdays: who.work_days })

    if claimed > 0 and who.work_days is not null {
      makeDays(who.id, dayFromNow(1), last, who.work_days)
    }
  }
}
```

The current inspectors whose working days do not reach two weeks ahead yet.

```
function shortOfDays() {
  let last = dayFromNow(bookingSettings().days_ahead)
  return records.inspectors.where((open_until is null or open_until < last)
    and (finish_date is null or finish_date > now()))
}
```

Makes an inspector’s working days between two dates, on the weekdays given, leaving any that are there already.

```
function makeDays(who, first, last, weekdays) {
  let there = records.working_days.where(inspector = who and day >= first and day <= last).values(services.time.format(day, 'yyyy-MM-dd'))

  for each week in [0, 1, 2, 3] {
    for each n in [0, 1, 2, 3, 4, 5, 6] {
      let on_day = first.addDays(week * 7 + n)

      if on_day <= last and services.time.format(on_day, 'EEEE') in weekdays and services.time.format(on_day, 'yyyy-MM-dd') not in there {
        let made = records.working_days.create({ inspector: who, day: on_day })
        countDay(made.id, null)
      }
    }
  }
}
```

Removes an inspector’s empty days on the weekdays they no longer work, and marks those with something on them. A weekday worked again is unmarked.

```
function dropDays(who) {
  for each d in records.working_days.where(inspector = who.id and day > now()) {
    let weekday = services.time.format(d.day, 'EEEE')
    let worked = who.work_days is not null and weekday in who.work_days

    if worked and d.no_longer_worked = true {
      records.working_days.where(id = d.id).update({ no_longer_worked: false })
    }

    if not worked and weekday in who.open_weekdays {
      records.working_days.where(id = d.id).update({ no_longer_worked: true })
      let jobs = records.jobs.where(working_day = d.id).count
      let others = records.indirect_time.where(inspector = who.id and day = d.day and status = 'Active').count

      if jobs = 0 and others = 0 {
        records.working_days.where(id = d.id).delete()
      }
    }
  }
}
```

Counts an inspector’s days again from today, without moving a job: for a change to the hours of a day.

```
function countDays(who) {
  for each d in records.working_days.where(inspector = who.id and day >= dayFromNow(0)) {
    records.working_days.where(id = d.id).update({ inspector: who.id })
    countDay(d.id, d.home_at)
  }
}
```

### Drives and free time

The drive with this id, rounded up to 5 minutes, or the usual one when it is not known.

```
function driveMinutes(drives, id) {
  for each d in drives {
    if d.id = id { return d.minutes + (5 - d.minutes % 5) % 5 }
  }

  return bookingSettings().drive_not_known
}
```

The drives from an address to each row’s. None when real drives are off.

```
function drivesFrom(address, rows) {
  if not bookingSettings().real_drives { return [] }

  return services.travel.minutes(address, rows)
}
```

The drive to a job from the one before it, or from home when there is none.

```
function driveAfter(job, inspector, drives, homes) {
  if job is not null { return driveMinutes(drives, job.id) }

  return driveMinutes(homes, inspector.id)
}
```

When a job in this half can start, from when the time is free and the drive.

```
function startIn(half, free_from, drive) {
  let start = free_from + drive
  let first = minuteOf(bookingSettings().afternoon_first_job)
  return iif(half = 'Afternoon' and start < first, first, start)
}
```

Whether a drive and a job fit in a free stretch.

```
function fitsIn(half, free_at, free_hours, minutes, drive) {
  let from = minuteOf(services.time.format(free_at, 'HH:mm'))
  return startIn(half, from, drive) + minutes <= from + round(free_hours * 60)
}
```

The longest free stretch between two times of a day, around its jobs and indirect time.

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

Refuses a home address the map does not know.

```
function checkHome(address) {
  if address is not null and services.travel.within(address, [address], 1) is null {
    fail('We could not find this home address on the map. Please check it, or leave it blank.')
  }
}
```

### Stacking and counting a day

Lays a day’s jobs end to end with the drives between them, then counts the day. False when the driving times were not available.

```
function stackDay(day_id) {
  let at = records.working_days.where(id = day_id).first
  let others = partIndirect(at)
  let jobs = records.jobs.where(working_day = day_id).orderBy(scheduled_at, id)
  let real = bookingSettings().real_drives
  let trips = []
  let answered = true

  if real {
    let given = services.travel.trips(jobs.select(id, route: day_id, address, start: scheduled_at,
      hours: iif(duration_hours > 0, duration_hours, 2), home: inspector.home))
    answered = given is not null

    if answered { trips = given }
  }

  let drives = trips.where(not (id like '%-home')).select(id: visit, minutes)
  let by_hand = not answered and (jobs.count > 1 or (jobs.count = 1 and at.inspector.home is not null))
  let after = minuteOf(bookingSettings().morning_from)
  let clock = 0

  if services.time.format(at.day, 'yyyy-MM-dd') = services.time.format(now(), 'yyyy-MM-dd') {
    clock = minuteOf(services.time.format(now(), 'HH:mm'))
    after = iif(nextFive(clock) > after, nextFive(clock), after)
  }

  for each job in jobs.select(id, status, duration_hours, part_of_day, window_sent, sets_off_at, scheduled_at, scheduled_end) {
    let ends = minuteOf(services.time.format(job.scheduled_end, 'HH:mm'))

    if job.status != 'Scheduled' {
      after = iif(ends > after, ends, after)
    } else if by_hand or minuteOf(services.time.format(job.sets_off_at, 'HH:mm')) < clock {
      records.jobs.where(id = job.id).update({ scheduled_at: atMinute(at.day, ends - jobMinutes(job)) })
      after = iif(ends > after, ends, after)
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

Lays out an inspector’s booked days again from tomorrow: for a new home address.

```
function stackDays(who) {
  let booked = records.jobs.where(inspector = who.id and working_day.day > now()).values(working_day)
  let stacked = true

  for each d in records.working_days.where(id in booked) {
    holdDay(d.id)
    stacked = stackDay(d.id) and stacked
  }

  return stacked
}
```

The day’s indirect time that jobs go around: less than a whole half.

```
function partIndirect(at) {
  return records.indirect_time.where(inspector = at.inspector.id and day = at.day and status = 'Active' and whole_part != true).orderBy(starts_at).select(
    from: minuteOf(services.time.format(starts_at, 'HH:mm')),
    until: minuteOf(services.time.format(ends_at, 'HH:mm')))
}
```

Works out a day’s hours left and its totals, and marks the jobs that have indirect time over them.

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
  let closed = opens + rules.morning_hours * 60
  let from = minuteOf(services.time.format(fromNow(atMinute(at.day, opens)), 'HH:mm'))
  let morning = longestFree(jobs, others, from, closed)
  let afternoon = longestFree(jobs, others, iif(from > noon, from, noon), closes)
  let whole = longestFree(jobs, others, from, closes)
  at.update({ home_at: home_at,
    job_hours: job_minutes / 60, driving_hours: driving / 60, indirect_hours: indirect / 60, total_hours: (job_minutes + driving + indirect) / 60,
    morning_left: morning.hours, morning_at: atMinute(at.day, morning.from), morning_after: jobBefore(jobs, morning.from),
    afternoon_left: afternoon.hours, afternoon_at: atMinute(at.day, afternoon.from), afternoon_after: jobBefore(jobs, afternoon.from),
    day_left: whole.hours, day_at: atMinute(at.day, whole.from), day_after: jobBefore(jobs, whole.from) })
}
```

A day’s jobs in order, in minutes, each with the time it takes up.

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

All of a day’s indirect time, in minutes.

```
function indirectOn(at) {
  return records.indirect_time.where(inspector = at.inspector.id and day = at.day and status = 'Active').select(type,
    from: minuteOf(services.time.format(starts_at, 'HH:mm')),
    until: minuteOf(services.time.format(ends_at, 'HH:mm')))
}
```

The last job finished by this minute.

```
function jobBefore(jobs, minute) {
  let before = null

  for each j in jobs { if j.until <= minute { before = j.id } }

  return before
}
```

Takes hold of a day and its jobs, so that a second change to that day waits. The day is planned again.

```
function holdDay(day_id) {
  records.working_days.where(id = day_id).update({ finalised_at: null })
  records.jobs.where(working_day = day_id).update({ working_day: day_id })
}
```

Tells the office when a day was not laid out, as the driving times were not available.

```
function checkTheDay(stacked) {
  if not stacked {
    warn('Driving times are not available just now, so the other jobs have not moved. Please check the day.')
  }
}
```

### Booking a job on a day

Books a job on a day, in the half chosen. The office may go over the day’s hours; a customer may not.

```
function bookOn(job, day_id, choice, over) {
  let left = leaveDay(job)
  holdDay(day_id)
  let on = records.working_days.where(id = day_id).first

  if on is null { fail('That time has just gone. Please choose another.') }

  if choice != 'Any time' and halfIsOver(on.day, choice) { fail('That part of the day is over. Please choose another.') }

  let morning_at = fromNow(on.morning_at)
  let afternoon_at = fromNow(on.afternoon_at)
  let minutes = jobMinutes(job)
  let drives = drivesFrom(job.address, records.jobs.where(working_day = day_id).select(id, address))
  let homes = drivesFrom(job.address, records.inspectors.where(id = on.inspector.id and home is not null).select(id, address: home))
  let to_morning = driveAfter(on.morning_after, on.inspector, drives, homes)
  let to_afternoon = driveAfter(on.afternoon_after, on.inspector, drives, homes)
  let fits_morning = fitsIn('Morning', morning_at, hoursFromNow(on.morning_at, on.morning_left), minutes, to_morning)
  let fits_afternoon = fitsIn('Afternoon', afternoon_at, hoursFromNow(on.afternoon_at, on.afternoon_left), minutes, to_afternoon)
  let part = choice

  if choice = 'Any time' { part = iif(fits_morning or not fits_afternoon, 'Morning', 'Afternoon') }

  let fits = iif(part = 'Morning', fits_morning, fits_afternoon)
  let from = iif(part = 'Morning', morning_at, afternoon_at)
  let drive = iif(part = 'Morning', to_morning, to_afternoon)

  if choice = 'Any time' and not fits {
    drive = driveAfter(on.day_after, on.inspector, drives, homes)
    fits = fitsIn('Morning', on.day_at, on.day_left, minutes, drive)
    from = on.day_at
  }

  if not fits {
    if not over { fail('That time has just gone. Please choose another.') }

    let last = records.jobs.where(working_day = on.id and part_of_day = part).orderBy(scheduled_end desc).first
    from = fromNow(iif(last is null, services.time.at(on.day, iif(part = 'Morning', bookingSettings().morning_from, bookingSettings().afternoon_from)), last.scheduled_end))
    drive = driveAfter(last, on.inspector, drives, homes)
  }

  let start = startIn(part, minuteOf(services.time.format(from, 'HH:mm')), drive)
  job.update({ status: 'Scheduled', working_day: on.id, inspector: on.inspector.id, part_of_day: part, any_time: choice = 'Any time',
    scheduled_at: from, sets_off_at: atMinute(on.day, start - drive), scheduled_end: atMinute(on.day, start + minutes) })
  return stackDay(on.id) and left
}
```

Takes a job off its day, which closes up.

```
function leaveDay(job) {
  if job.working_day is null { return true }

  let old = job.working_day.id
  holdDay(old)
  job.update({ working_day: null, time_off: null, sets_off_at: null, window_sent: null })
  return stackDay(old)
}
```

Gives a booked job another start, length, day or person.

```
function updateBooking(job, was) {
  let start = job.scheduled_at
  let on = records.working_days.where(inspector = job.inspector.id and day = services.time.format(start, 'yyyy-MM-dd')).first

  if on is null { fail('They do not work that day. Add the day first.') }

  let same_day = job.working_day is not null and job.working_day.id = on.id
  let same_date = job.working_day is not null and job.working_day.day = on.day
  let any_time = same_date and job.any_time = true
  let starts = minuteOf(services.time.format(start, 'HH:mm'))
  let same_start = same_day and minuteOf(services.time.format(was.scheduled_at, 'HH:mm')) = starts
  let left = same_day or leaveDay(job)
  holdDay(on.id)
  let part = iif(starts < minuteOf(bookingSettings().afternoon_from), 'Morning', 'Afternoon')
  let not_known = bookingSettings().drive_not_known
  job.update({ working_day: on.id, inspector: on.inspector.id, any_time: any_time,
    part_of_day: iif(same_start, job.part_of_day, part), window_sent: iif(same_start, job.window_sent, null),
    scheduled_at: atMinute(on.day, iif(same_start or starts = 0, starts, starts - 1)),
    sets_off_at: iif(same_start, job.sets_off_at, atMinute(on.day, iif(starts < not_known, 0, starts - not_known))),
    scheduled_end: atMinute(on.day, starts + jobMinutes(job)) })
  return stackDay(on.id) and left
}
```

What to warn the office of when a day would go over its hours, or null.

```
function overHours(at, hours, with_drive) {
  let rules = bookingSettings()
  let total = at.total_hours + hours + iif(with_drive, rules.drive_not_known / 60, 0)

  if total <= rules.morning_hours + rules.afternoon_hours { return null }

  return at.inspector.name + ' will have about ' + round(total) + ' hours on ' + services.time.format(at.day, 'EEEE d MMMM') + '.'
}
```

### What a customer is offered

Whether a job is the signed-in customer’s own, and they are active.

```
function ownJob(job) {
  return job.customer.email = context.user.email and job.customer.status = 'Active'
}
```

What the customer may do about a job’s booking: Book, Change Booking, or nothing.

```
function customerBooking(job) {
  if job.duration_hours is not null and job.duration_hours > hoursOnline() {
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

The longest job a customer can book themselves: a day’s hours, less one drive.

```
function hoursOnline() {
  let rules = bookingSettings()
  return rules.morning_hours + rules.afternoon_hours - rules.drive_not_known / 60
}
```

The ids of the inspectors who do a type of job, in one text.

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

The days with room for a customer’s job, and what each can offer.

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

The days a customer can choose.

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

The parts of a day a customer can choose, with those not available.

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

The inspector’s day for what a customer chose: one with jobs nearby first, then by name.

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

### What the office is offered

The working days a job can be given, from today, with the hours still left in each half.

```
function openWorkingDays() {
  return records.working_days
    .where(day > now().addDays(-1) and (no_longer_worked is null or no_longer_worked = false)
      and inspector.start_date <= day and (inspector.finish_date is null or inspector.finish_date > day))
    .orderBy(day, inspector.name)
    .select(id, over: halfIsOver(day, 'Afternoon'), name: services.time.format(day, 'EEEE d MMMM') + ', ' + inspector.name + ': '
      + iif(halfIsOver(day, 'Morning'), '', quarters(hoursFromNow(morning_at, morning_left)) + ' h left in the morning, ')
      + quarters(hoursFromNow(afternoon_at, afternoon_left)) + iif(halfIsOver(day, 'Morning'), ' h left in the afternoon', ' h in the afternoon'))
    .where(over = false)
    .select(id, name)
}
```

### Indirect time

Adds indirect time to each day between two dates, and lays those days out again. False when one was not.

```
function addIndirectDays(who, first, last, parts, type, hours) {
  let stacked = true

  for each week in [0, 1, 2, 3] {
    for each n in [0, 1, 2, 3, 4, 5, 6] {
      let on_day = first.addDays(week * 7 + n)

      if on_day <= last {
        let at = records.working_days.where(inspector = who and day = on_day).first

        if at is not null {
          holdDay(at.id)
        }

        for each part in parts {
          addIndirect(who, on_day, part, type, hours)
        }

        if at is not null {
          stacked = stackDay(at.id) and stacked
        }
      }
    }
  }

  return stacked
}
```

Adds one piece of indirect time: a whole half when no hours are given, otherwise in its longest free stretch when it fits.

```
function addIndirect(who, on_day, part, new_type, hours) {
  let rules = bookingSettings()
  let opens = minuteOf(iif(part = 'Morning', rules.morning_from, rules.afternoon_from))
  let all = iif(part = 'Morning', rules.morning_hours, rules.afternoon_hours)
  let whole = hours is null or hours >= all
  let minutes = round(iif(whole, all, hours) * 60)
  let from = opens

  if whole {
    records.indirect_time.where(inspector = who and day = on_day and part_of_day = part and status = 'Active'
        and (type = new_type or (type in leaveTypes() and new_type in leaveTypes())))
      .update({ status: 'Removed' })
  } else {
    let at = records.working_days.where(inspector = who and day = on_day).first
    let jobs = []

    if at is not null {
      jobs = jobsOn(at.id)
    }

    let free = longestFree(jobs, indirectOn({ inspector: { id: who }, day: on_day }), opens, opens + all * 60)

    if free.hours * 60 >= minutes {
      from = free.from
    }
  }

  records.indirect_time.create({ inspector: who, day: on_day, part_of_day: part, type: new_type, status: 'Active', whole_part: whole,
    starts_at: atMinute(on_day, from), ends_at: atMinute(on_day, from + minutes) })
}
```

Which of these jobs now start at another time, in words, or blank. Each is as it was before.

```
function movedJobs(before) {
  let moved = ''

  for each was in before {
    let job = records.jobs.where(id = was.id).first

    if job.scheduled_at != was.scheduled_at {
      moved = moved + iif(moved = '', '', ', ') + job.job_no + ' to ' + services.time.format(job.scheduled_at, 'h:mm a') + ' on ' + services.time.format(job.scheduled_at, 'EEEE d MMMM')
    }
  }

  return moved
}
```

### Words and emails

A booking as its customer reads it: the day and part of it, or the time window once they have been told it.

```
function appointment(start, part, any_time, window_sent) {
  if start is null {
    return null
  }

  if window_sent is not null and window_sent = start {
    return services.time.format(start, 'EEEE d MMMM') + ', ' + timeWindow(start)
  }

  return dayAndPart(start, iif(any_time = true, 'any time that day', part))
}
```

A day and its half, as the emails say it: Tuesday 12 January, morning.

```
function dayAndPart(at, part) {
  return services.time.format(at, 'EEEE d MMMM') + iif(part is null, '', ', ' + lower(part))
}
```

The hour a customer is told to expect the inspector, from the planned start.

```
function timeWindow(start) {
  let ends = atMinute(start, minuteOf(services.time.format(start, 'HH:mm')) + bookingSettings().window_minutes)
  return 'between ' + services.time.format(start, 'h:mm a') + ' and ' + services.time.format(ends, 'h:mm a')
}
```

The line that tells a customer what they can do about their booking.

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

Emails the customer and the inspector that a job is booked, and the inspector it was with before.

```
function tellBooked(booking, before) {
  tellCustomerBooked(booking)
  tellInspectorBooked(booking, before)
}
```

Emails the customer the day and part of it that is booked.

```
function tellCustomerBooked(booking) {
  services.notify.email({
    to: booking.customer.email,
    subject: 'Your inspection is booked: ' + booking.address,
    body: 'Your inspection of ' + booking.address + ' is booked for '
      + appointment(booking.scheduled_at, booking.part_of_day, booking.any_time, null) + '.

' + bookingNote(booking) + '

Your customer portal: ' + services.users.signInLink()
  })
}
```

Emails the inspector that a job is booked with them, and the one it was with before.

```
function tellInspectorBooked(booking, before) {
  services.notify.email({
    to: booking.inspector.email,
    subject: 'Booked: ' + booking.address,
    body: 'Job ' + booking.job_no + ', ' + booking.address + ', is booked with you for '
      + dayAndPart(booking.scheduled_at, booking.part_of_day) + '.'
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

Emails the customer and the inspector that a booked job is cancelled.

```
function tellCancelled(booking) {
  services.notify.email({
    to: booking.customer.email,
    subject: 'Your inspection is cancelled: ' + booking.address,
    body: 'Your inspection of ' + booking.address + ' was booked for '
      + appointment(booking.scheduled_at, booking.part_of_day, booking.any_time, booking.window_sent)
      + '. It is now cancelled. If you did not expect this, please contact us.'
  })
  services.notify.email({
    to: booking.inspector.email,
    subject: 'Cancelled: ' + booking.address,
    body: 'Job ' + booking.job_no + ', ' + booking.address + ', booked with you for '
      + dayAndPart(booking.scheduled_at, booking.part_of_day) + ', is cancelled.'
  })
}
```

Emails the inspector what a booked job now says.

```
function tellEdited(job) {
  services.notify.email({
    to: job.inspector.email,
    subject: 'Changed: ' + job.address,
    body: 'The office has changed job ' + job.job_no + ', booked with you for '
      + dayAndPart(job.scheduled_at, job.part_of_day) + '. It now says:

Address: ' + job.address + '
Hours: ' + job.duration_hours + '
Instructions: ' + iif(job.instructions is null, 'none', job.instructions)
  })
}
```

Emails everyone with the Admin role that an inspector has entered indirect time.

```
function tellAdminsIndirect(who, first, last, parts, type, hours, moved) {
  let days = records.working_days.where(inspector = who.id and day >= first and day <= last)
  let under = records.jobs.where(working_day in days.values(id) and time_off is not null).count
  let first_day = services.time.format(first, 'EEEE d MMMM')
  let last_day = services.time.format(last, 'EEEE d MMMM')
  let when = iif(first = last, 'on ' + first_day, 'from ' + first_day + ' to ' + last_day)
  let only = ''

  if parts.count < 2 {
    for each part in parts {
      only = ', ' + lower(part) + ' only'
    }
  }

  if hours is not null {
    only = only + ', ' + hours + iif(hours = 1, ' hour', ' hours') + iif(parts.count < 2, '', ' in each half')
  }

  let jobs = iif(under = 0, '', ' Jobs booked then: ' + under + '. They are under Bookings to sort out, on the Jobs page.') +
    iif(moved = '', '', ' Moved: ' + moved + '.')

  for each address in services.users.withRole('role_admin') {
    if address != who.email {
      services.notify.email({
        to: address,
        subject: type + ': ' + who.name,
        body: who.name + ' has entered ' + lower(type) + ' ' + when + only + '.' + iif(jobs = '', ' No booked jobs are affected.', jobs)
      })
    }
  }
}
```

### Finalise Schedule

Finalises every inspector’s day on a date: emails the customers whose time is new, and the inspectors whose day has changed.

```
function finaliseDays(on_day) {
  for each d in records.working_days.where(day = on_day) {
    records.working_days.where(id = d.id).update({ inspector: d.inspector.id })
    let at = records.working_days.where(id = d.id).first
    let jobs = records.jobs.where(working_day = d.id and status = 'Scheduled').orderBy(scheduled_at, id)
    let list = ''

    for each job in jobs {
      list = list + '

' + services.time.format(job.scheduled_at, 'h:mm a') + ' to ' + services.time.format(job.scheduled_end, 'h:mm a') + ', ' + job.address + '
' + job.job_no + ', ' + (jobMinutes(job) / 60) + iif(jobMinutes(job) = 60, ' hour', ' hours') +
        '. Instructions: ' + iif(job.instructions is null, 'none', job.instructions)

      if job.window_sent is null or job.window_sent != job.scheduled_at {
        job.update({ window_sent: job.scheduled_at })
        tellWindow(job)
      }
    }

    if jobs.count > 0 and at.finalised_at is null {
      services.notify.email({
        to: at.inspector.email,
        subject: 'Your jobs for ' + services.time.format(on_day, 'EEEE d MMMM'),
        body: 'Your jobs for ' + services.time.format(on_day, 'EEEE d MMMM') + ', in order:' + list
      })
      at.update({ finalised_at: now() })
    }
  }
}
```

Emails a customer the time to expect the inspector.

```
function tellWindow(job) {
  services.notify.email({
    to: job.customer.email,
    subject: 'Your inspection time: ' + job.address,
    body: 'Your inspection of ' + job.address + ' is on ' + services.time.format(job.scheduled_at, 'EEEE d MMMM')
      + '. Please expect us ' + timeWindow(job.scheduled_at) + '.

Your customer portal: ' + services.users.signInLink()
  })
}
```

### The calendar

What the calendar shows for these inspectors: booked jobs, free time, indirect time, drives, and each day’s totals.

```
function calendarBlocks(who, named) {
  let since = now().addDays(-29)
  let days = records.working_days.where(inspector in who and day > since)
  let free = days.where(day > now().addDays(-1) and (no_longer_worked is null or no_longer_worked = false)
    and inspector.start_date <= day and (inspector.finish_date is null or inspector.finish_date > day))
  return [
    days.where(total_hours > 0).select(id: id + ' totals', state: 'Totals', day: services.time.format(day, 'yyyy-MM-dd'),
      title: 'Total time ' + round(total_hours, 1) + ' h',
      text: ['Driving ' + round(driving_hours, 1) + ' h', 'Jobs ' + round(job_hours, 1) + ' h', 'Indirect ' + round(indirect_hours, 1) + ' h',
        iif(job_hours > 0 and home_at is null, 'Driving not known', null),
        iif(job_hours > 0, iif(finalised_at is null, 'Planned', 'Finalised'), null)],
      colour: iif(total_hours > bookingSettings().morning_hours + bookingSettings().afternoon_hours, 'red', null), person: iif(named, inspector.name, null)),
    records.jobs.where(working_day in days.values(id))
      .select(id, state: 'Booked', start: scheduled_at, end: scheduled_end, title: job_no, text: [job_type, time_off, address],
        directions_to: address, person: iif(named, inspector.name, null), record: id),
    free.where(morning_at > now() and quarters(morning_left) > 0)
      .select(id: id + ' morning', state: 'Free', start: morning_at, hours: morning_left, title: hoursLeft(morning_left), person: iif(named, inspector.name, null), record: id),
    free.where(afternoon_at > now() and quarters(afternoon_left) > 0)
      .select(id: id + ' afternoon', state: 'Free', start: afternoon_at, hours: afternoon_left, title: hoursLeft(afternoon_left), person: iif(named, inspector.name, null), record: id),
    free.where(day < now() and morning_at <= now() and not halfIsOver(day, 'Morning') and quarters(hoursFromNow(morning_at, morning_left)) > 0)
      .select(id: id + ' morning', state: 'Free', start: fromNow(morning_at), hours: hoursFromNow(morning_at, morning_left), title: hoursLeft(hoursFromNow(morning_at, morning_left)),
        person: iif(named, inspector.name, null), record: id),
    free.where(day < now() and afternoon_at <= now() and not halfIsOver(day, 'Afternoon') and quarters(hoursFromNow(afternoon_at, afternoon_left)) > 0)
      .select(id: id + ' afternoon', state: 'Free', start: fromNow(afternoon_at), hours: hoursFromNow(afternoon_at, afternoon_left), title: hoursLeft(hoursFromNow(afternoon_at, afternoon_left)),
        person: iif(named, inspector.name, null), record: id),
    records.indirect_time.where(inspector in who and day > since and status = 'Active'
        and inspector.start_date <= day and (inspector.finish_date is null or inspector.finish_date > day))
      .select(id, state: 'Indirect time', start: starts_at, end: ends_at, title: type, person: iif(named, inspector.name, null), record: id),
    days.where(day > now().addDays(-1) and job_hours > 0).values(dayDrives(id, inspector.home, home_at, iif(named, inspector.name, null)))
  ]
}
```

The drives of one day, ready to draw: to each job, and home from the last.

```
function dayDrives(day_id, home, home_at, person) {
  let jobs = records.jobs.where(working_day = day_id).orderBy(scheduled_at, id)
    .select(id, address, scheduled_at, scheduled_end, start: minuteOf(services.time.format(scheduled_at, 'HH:mm')),
      sets_off: minuteOf(services.time.format(sets_off_at, 'HH:mm')), until: minuteOf(services.time.format(scheduled_end, 'HH:mm')))
  let last = jobs.orderBy(scheduled_end desc).first
  let way_home = []

  if home_at is not null and last is not null {
    let minutes = minuteOf(services.time.format(home_at, 'HH:mm')) - last.until
    way_home = [{ id: day_id + ' home', state: 'Travel', start: last.scheduled_end, hours: driveHours(minutes), title: minutes + ' min',
      person: person, directions_from: last.address, directions_to: home }]
  }

  return [
    jobs.select(id: id + ' drive', state: 'Travel', end: scheduled_at, hours: driveHours(start - sets_off), title: (start - sets_off) + ' min', person: person,
      colour: iif(sets_off < lastUntil(jobs, id), 'red', null), directions_from: addressBefore(jobs, id, home), directions_to: address),
    way_home
  ]
}
```

Where the drive to a job starts: the job before it, or home.

```
function addressBefore(jobs, job_id, home) {
  let before = home

  for each j in jobs {
    if j.id = job_id {
      return before
    }

    before = j.address
  }

  return before
}
```

When the jobs before this one are done, in minutes: 0 when it is the first.

```
function lastUntil(jobs, job_id) {
  let until = 0

  for each j in jobs {
    if j.id = job_id {
      return until
    }

    until = iif(j.until > until, j.until, until)
  }

  return until
}
```

How long a drive is drawn, in hours: 15 minutes at least, so that it is seen.

```
function driveHours(minutes) {
  return iif(minutes < 15, 15, minutes) / 60
}
```

What a free stretch says: 2.5 hours left.

```
function hoursLeft(hours) {
  return quarters(hours) + iif(quarters(hours) = 1, ' hour left', ' hours left')
}
```

Hours to the nearest quarter, as the calendar and the lists show what is left.

```
function quarters(hours) {
  return round(iif(hours is null, 0, hours) * 4) / 4
}
```

### The activities

**Book**, `act_book_jobs` (UPDATE). Choose a day, then a part of it. If you can, choose any time that day: it helps us plan. The evening before, we will email you the time to expect us.

Attributes: `booking_day` (required), `additional_days`, `booking_part` (required).

Offered when:

```
ownJob(context.record) and customerBooking(context.record) = 'Book'
```

After:

```
let before = context.record.inspector.email
let day_id = pickDay(context.record, attributes.additional_days, attributes.booking_day, attributes.booking_part)
bookOn(context.record, day_id, attributes.booking_part, false)
tellBooked(context.record, before)
```

**Change Booking**, `act_change_booking_jobs` (UPDATE). Choose a day, then a part of it. If you can, choose any time that day: it helps us plan. The evening before, we will email you the time to expect us. The booking you have is given up once you submit.

Attributes: `booking_day` (required), `additional_days`, `booking_part` (required).

Offered when:

```
ownJob(context.record) and customerBooking(context.record) = 'Change Booking'
```

After:

```
let before = context.record.inspector.email
let day_id = pickDay(context.record, attributes.additional_days, attributes.booking_day, attributes.booking_part)
bookOn(context.record, day_id, attributes.booking_part, false)
tellBooked(context.record, before)
```

**List Days**, `act_list_days` (GET). The days offered to the job’s customer, for Book and Change Booking.

Attributes: `additional_days`.

Marked *Reads all records*.

Offered when:

```
ownJob(context.record)
```

Returns:

```
daysFor(context.record, attributes.additional_days)
```

**List Parts of a Day**, `act_list_parts_of_day` (GET). Morning, Afternoon or any time on the day chosen, each available or not.

Attributes: `additional_days`, `wanted_day`.

Marked *Reads all records*.

Offered when:

```
ownJob(context.record)
```

Returns:

```
partsFor(context.record, attributes.additional_days, attributes.wanted_day)
```

**Schedule**, `act_schedule_jobs` (UPDATE). Books a job that is waiting for a time. The customer and the inspector are emailed the day and the part of it.

Attributes: `schedule_day` (required), `schedule_part` (required).

Offered when:

```
context.record.status = 'Accepted' and 'role_admin' in context.user.roles
```

Before:

```
let over = overHours(records.working_days.where(id = attributes.schedule_day).first, jobMinutes(context.record) / 60, true)

if over is not null {
  warn(over)
}
```

After:

```
let stacked = bookOn(context.record, attributes.schedule_day, attributes.schedule_part, true)
tellBooked(context.record, null)
checkTheDay(stacked)
```

**List Open Working Days**, `act_list_open_working_days` (GET). Every inspector’s working days from today, with the hours left in each half, for Schedule.

Offered when:

```
'role_admin' in context.user.roles
```

Returns:

```
openWorkingDays()
```

**Update Booking**, `act_update_booking_jobs` (UPDATE). Changes when a booked job starts, how long it takes, or who does it. The start decides its place in the day, and the other jobs adjust.

Attributes: `inspector` (required), `scheduled_at` (required), `duration_hours` (required).

Offered when:

```
context.record.status = 'Scheduled' and 'role_admin' in context.user.roles
```

Before:

```
if attributes.duration_hours <= 0 {
  fail('Enter how many hours the job takes.')
}

let on = records.working_days.where(inspector = attributes.inspector and day = services.time.format(attributes.scheduled_at, 'yyyy-MM-dd')).first

if on is null {
  fail('They do not work that day. Add the day first.')
}

let same_day = context.record.working_day.id = on.id

if not same_day {
  if on.day < dayFromNow(0) {
    fail('That day is past. Choose today or a later day.')
  }

  if on.no_longer_worked = true {
    fail('They do not work that day. Add the day first.')
  }

  if on.inspector.start_date > on.day or on.inspector.finish_date <= on.day {
    fail(on.inspector.name + ' does not work here on that day. Choose another day or inspector.')
  }
}

let added = attributes.duration_hours - iif(same_day, jobMinutes(context.record) / 60, 0)
let over = overHours(on, added, not same_day)

if over is not null and added > 0 {
  warn(over)
}
```

After:

```
let was = context.record_before
let stacked = updateBooking(context.record, was)

if context.record.working_day.id != was.working_day.id or context.record.part_of_day != was.part_of_day {
  if context.record.any_time != true {
    tellCustomerBooked(context.record)
  }

  tellInspectorBooked(context.record, was.inspector.email)
}

checkTheDay(stacked)
```

**Edit Job**, `act_edit_jobs` (UPDATE). Corrects the address, the hours or the instructions. A booked job keeps its place in the day, which is laid out again, and its inspector is told.

Attributes: `address` (required), `duration_hours` (required), `instructions`.

Offered when:

```
(context.record.status = 'Accepted' or context.record.status = 'Scheduled') and 'role_admin' in context.user.roles
```

Before:

```
if attributes.duration_hours <= 0 {
  fail('Enter how many hours the job takes.')
}

if context.record.status = 'Scheduled' {
  let added = attributes.duration_hours - jobMinutes(context.record) / 60
  let over = overHours(context.record.working_day, added, false)

  if over is not null and added > 0 {
    warn(over)
  }
}
```

After:

```
if context.record.status = 'Scheduled' {
  let day_id = context.record.working_day.id
  holdDay(day_id)
  let starts = minuteOf(services.time.format(context.record.scheduled_at, 'HH:mm'))
  context.record.update({ scheduled_end: atMinute(context.record.scheduled_at, starts + jobMinutes(context.record)) })
  let stacked = stackDay(day_id)
  tellEdited(context.record)
  checkTheDay(stacked)
}
```

**Cancel Job**, `act_cancel_jobs` (UPDATE). Cancels the job, with a reason. When it was booked, its day closes up, and the customer and the inspector are emailed.

Attributes: `cancel_reason` (required).

Offered when:

```
context.record.status <> 'Cancelled' and context.record.status <> 'Inspected' and 'role_admin' in context.user.roles
```

After:

```
if context.record.scheduled_at is not null {
  tellCancelled(context.record)
}

let stacked = leaveDay(context.record)
context.record.update({ status: 'Cancelled' })
checkTheDay(stacked)
```

**List Bookings to Sort Out**, `act_list_bookings_to_sort_out` (GET). Jobs booked under indirect time that takes up their time, or after their inspector’s finish date.

Offered when:

```
'role_admin' in context.user.roles
```

Returns:

```
records.jobs
  .where(status = 'Scheduled' and working_day.day > now().addDays(-1)
    and (time_off is not null or inspector.finish_date <= working_day.day))
  .orderBy(scheduled_at)
  .select(id, job_no, address, customer_name: customer.name, inspector: inspector.name, scheduled_at)
```

**Create Inspector**, `act_create_inspectors` (CREATE). Adds an inspector.

Attributes: `name` (required), `email` (required), `start_date` (required), `finish_date`, `job_types` (required), `work_days`, `home`.

Offered when:

```
context.record is null
```

Before:

```
if records.inspectors.where(email = attributes.email).count > 0 {
  fail('Another inspector already has the email ' + attributes.email + '.')
}

checkHome(attributes.home)
```

After:

```
topUpDays()
```

**Update Inspector**, `act_update_inspectors` (UPDATE). Changes an inspector, or sets the date they finish.

Attributes: `name` (required), `email` (required), `start_date` (required), `finish_date`, `job_types` (required), `home`.

Before:

```
if records.inspectors.where(email = attributes.email and id <> context.record.id).count > 0 {
  fail('Another inspector already has the email ' + attributes.email + '.')
}

checkHome(attributes.home)
```

After:

```
if context.record.home != context.record_before.home {
  checkTheDay(stackDays(context.record))
}
```

**Set Working Days**, `act_set_working_days_inspectors` (UPDATE). The weekdays usually worked. When one is dropped, a day with a job or indirect time on it stays, and so do extra days.

Attributes: `work_days`.

Offered when:

```
'role_admin' in context.user.roles or context.record.email = context.user.email
```

After:

```
dropDays(context.record)
countDays(context.record)
context.record.update({ open_until: null })
topUpDays()
```

**Add Working Days**, `act_open_days_inspectors`. Adds extra days, or days off that will be worked after all. Up to two weeks at a time.

Attributes: `first_day` (required), `last_day` (required).

Offered when:

```
'role_admin' in context.user.roles or context.record.email = context.user.email
```

Before:

```
if attributes.last_day < attributes.first_day or attributes.last_day > attributes.first_day.addDays(13) {
  fail('Add up to two weeks at a time.')
}
```

After:

```
let first = attributes.first_day
let last = attributes.last_day
let who = context.record.id
let stacked = true
makeDays(who, first, last, allDays())
records.working_days.where(inspector = who and day >= first and day <= last and no_longer_worked = true).update({ no_longer_worked: false })

for each d in records.working_days.where(inspector = who and day >= first and day <= last) {
  let taken_off = records.indirect_time.where(inspector = who and day = d.day and status = 'Active' and type in leaveTypes()).update({ status: 'Removed' })

  if taken_off > 0 {
    holdDay(d.id)
    stacked = stackDay(d.id) and stacked
  }
}

checkTheDay(stacked)
```

**Add Indirect Time**, `act_add_indirect_time_inspectors`. Leave, training or office work, up to four weeks at a time. All of a morning or afternoon leaves booked jobs for the office to move; less than that, and they move around it.

Attributes: `first_day` (required), `last_day` (required), `indirect_type` (required), `parts_of_day`, `hours_each`.

Offered when:

```
'role_admin' in context.user.roles or context.record.email = context.user.email
```

Before:

```
if attributes.last_day < attributes.first_day or attributes.last_day > attributes.first_day.addDays(27) {
  fail('Add up to four weeks at a time.')
}

if attributes.hours_each is not null {
  if attributes.hours_each <= 0 {
    fail('Enter the hours, or leave them blank for all of it.')
  }

  let halves = iif(attributes.parts_of_day.count = 1, 1, 2)

  for each at in records.working_days.where(inspector = context.record.id and day >= attributes.first_day and day <= attributes.last_day and job_hours > 0).orderBy(day) {
    let over = overHours(at, attributes.hours_each * halves, false)

    if over is not null {
      warn(over)
    }
  }
}
```

After:

```
let parts = iif(attributes.parts_of_day.count > 0, attributes.parts_of_day, ['Morning', 'Afternoon'])
let before = records.jobs.where(inspector = context.record.id and status = 'Scheduled' and working_day.day >= attributes.first_day and working_day.day <= attributes.last_day).select(id, scheduled_at)
let stacked = addIndirectDays(context.record.id, attributes.first_day, attributes.last_day, parts, attributes.indirect_type, attributes.hours_each)

if context.record.email = context.user.email {
  tellAdminsIndirect(context.record, attributes.first_day, attributes.last_day, parts, attributes.indirect_type, attributes.hours_each, movedJobs(before))
}

checkTheDay(stacked)
```

**Remove Indirect Time**, `act_remove_indirect_time`. Takes this indirect time off the calendar. The day’s jobs adjust.

Offered when:

```
context.record.status = 'Active' and ('role_admin' in context.user.roles or context.record.inspector.email = context.user.email)
```

Before:

```
warn('This removes ' + lower(context.record.type) + ' on ' + dayAndPart(context.record.day, context.record.part_of_day) + ', for ' + context.record.inspector.name + '. Are you sure?')
```

After:

```
context.record.update({ status: 'Removed' })
let at = records.working_days.where(inspector = context.record.inspector.id and day = context.record.day).first

if at is not null {
  holdDay(at.id)
  checkTheDay(stackDay(at.id))
}
```

**Get Own Inspector**, `act_get_own_inspector` (GET). The signed-in inspector’s own record, so that My Jobs can offer its buttons.

Returns:

```
{ id: records.inspectors.where(email = context.user.email).first.id }
```

**Get Inspector Page**, `act_get_inspector_page` (GET). What the pages/inspector page shows: one inspector’s details.

Offered when:

```
'role_admin' in context.user.roles
```

Returns:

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

**Book a Job**, `act_book_working_days`. Books a job that is waiting for a time on this day. The customer and the inspector are emailed.

Attributes: `waiting_job` (required), `schedule_part` (required).

Offered when:

```
'role_admin' in context.user.roles and (context.record.day > now().addDays(-1)
  and context.record.inspector.start_date <= context.record.day
  and (context.record.inspector.finish_date is null or context.record.inspector.finish_date > context.record.day))
```

Before:

```
let over = overHours(context.record, jobMinutes(records.jobs.where(id = attributes.waiting_job).first) / 60, true)

if over is not null {
  warn(over)
}
```

After:

```
let held = records.jobs.where(id = attributes.waiting_job and status = 'Accepted').update({ status: 'Scheduled' })

if held = 0 {
  fail('That job is no longer waiting for a time.')
}

records.jobs.where(id = attributes.waiting_job).first.addActivity('act_schedule_jobs',
  { schedule_day: context.record.id, schedule_part: attributes.schedule_part })
```

**List Waiting Jobs**, `act_list_waiting_jobs` (GET). The jobs waiting for a time, for Book a Job.

Offered when:

```
'role_admin' in context.user.roles
```

Returns:

```
records.jobs.where(status = 'Accepted').orderBy(job_no)
  .select(id, name: job_no + ', ' + address + iif(duration_hours is null, '', ', ' + duration_hours + ' hours'))
```

**List Working Days**, `act_list_working_days` (GET). The office’s Schedule page: every inspector’s days, from four weeks back.

Offered when:

```
'role_admin' in context.user.roles
```

Returns:

```
calendarBlocks(records.inspectors.values(id), true)
```

**List Own Working Days**, `act_list_own_working_days` (GET). My Jobs: the signed-in inspector’s days.

Returns:

```
calendarBlocks(records.inspectors.where(email = context.user.email).values(id), false)
```

**List Inspector Working Days**, `act_list_inspector_working_days` (GET). The Inspector page: one inspector’s days.

Offered when:

```
'role_admin' in context.user.roles
```

Returns:

```
calendarBlocks(records.inspectors.where(id = context.record.id).values(id), false)
```

**Finalise Schedule**, `act_finalise_schedules`. Emails each customer of a day the time to expect, and each inspector their list of jobs. After a change, press it again: only those it affects are emailed.

Attributes: `finalise_day` (required) (default value `now().addDays(1)`).

Offered when:

```
'role_admin' in context.user.roles
```

Before:

```
if attributes.finalise_day < dayFromNow(0) {
  fail('Choose today or a later day.')
}

let days = records.working_days.where(day = attributes.finalise_day)
let jobs = records.jobs.where(working_day in days.values(id) and status = 'Scheduled')

if jobs.count = 0 {
  fail('No jobs are booked that day.')
}

let customers = 0
let under = 0

for each job in jobs {
  if job.window_sent is null or job.window_sent != job.scheduled_at {
    customers = customers + 1
  }

  if job.time_off is not null {
    under = under + 1
  }
}

let inspectors = days.where(finalised_at is null and id in jobs.values(working_day)).count

if customers = 0 and inspectors = 0 {
  fail('That day is finalised already, and nothing has changed since.')
}

warn('This will email ' + customers + iif(customers = 1, ' customer', ' customers') + ' and ' + inspectors + iif(inspectors = 1, ' inspector', ' inspectors')
  + ' about ' + services.time.format(attributes.finalise_day, 'EEEE d MMMM') + '.'
  + iif(under = 0, '', ' Still under Bookings to sort out that day: ' + under + '.'))
```

After:

```
finaliseDays(attributes.finalise_day)
```

**Optimise Day**, `act_optimise_days`. Not available yet: later, puts a day’s jobs in the best driving order.

Offered when:

```
'role_admin' in context.user.roles
```

Before:

```
fail('Optimise Day is not available yet.')
```

**Check Working Days**, `act_check_working_days`. Makes the working days that are missing. A page starts it as it opens; nobody presses it.

Offered when:

```
shortOfDays().count > 0
```

After:

```
topUpDays()
```

**Get Customer Job Page**, `act_get_customer_job_page` (GET). What a customer sees of their own job. Never the office's notes or the inspector.

Offered when:

```
context.record.customer.email = context.user.email and context.record.customer.status = 'Active'
```

Returns:

```
{
  job_no: context.record.job_no,
  status: context.record.status,
  address: context.record.address,
  duration_hours: context.record.duration_hours,
  appointment: appointment(context.record.scheduled_at, context.record.part_of_day, context.record.any_time, context.record.window_sent),
  note: bookingNote(context.record)
}
```

**List Customer Jobs**, `act_list_customer_jobs` (GET). The customer portal: the signed-in customer's own jobs, newest first.

Returns:

```
records.jobs.where(customer.email = context.user.email and customer.status = 'Active').orderBy(id desc).select(id, job_no, address, status, appointment: appointment(scheduled_at, part_of_day, any_time, window_sent))
```

### The attributes

| Attribute | Label | Type | Choices | Description |
| --- | --- | --- | --- | --- |
| `booking_day` | Day | list | `invoke('act_list_days', { additional_days: attributes.additional_days })` |  |
| `additional_days` | Additional days | list, several | `['See additional days']` | These days may be subject to change. Please choose your preferred one anyway. |
| `booking_part` | Part of the day | list | `invoke('act_list_parts_of_day', { additional_days: attributes.additional_days, wanted_day: attributes.booking_day })` |  |
| `wanted_day` | Day chosen | text |  | The day whose parts are asked for. |
| `schedule_day` | Working day | list | `invoke('act_list_open_working_days', {})` |  |
| `schedule_part` | Part of the day | list | `['Morning', 'Afternoon']` |  |
| `inspector` | Inspector | reference | `invoke('act_search_inspectors', { term: term })` | One of the current inspectors. |
| `scheduled_at` | Start | datetime |  | Decides the job’s place in the day. The drive to it can make it a little later. |
| `duration_hours` | Hours | decimal |  | How long the inspection takes. Customers book up to 9.5 hours themselves. |
| `address` | Address | text |  | The property inspected. |
| `instructions` | Instructions | text |  |  |
| `cancel_reason` | Reason | text |  | Why the job is cancelled. |
| `name` | Name | text |  |  |
| `email` | Email | text |  | The email they sign in with — how the platform knows the signed-in person is this inspector. |
| `start_date` | Start date | date |  | From this date they are offered when scheduling. |
| `finish_date` | Finish date | date |  | From this date they are no longer offered. Blank: still working. |
| `job_types` | Types of job | list, several | `jobTypes()` | Customers are offered their times for these only. |
| `work_days` | Usual working days | list, several | `allDays()` | The working days are made for these, two weeks ahead. |
| `home` | Home address | text |  | The drive from here to the first job of a day, and home from the last. Customers never see it. Blank: not checked. A new one moves the booked days from tomorrow. |
| `first_day` | First day | date |  |  |
| `last_day` | Last day | date |  |  |
| `indirect_type` | Type | list | `['Annual leave', 'Sick leave', 'Public holiday', 'Other leave', 'Training', 'Office work']` |  |
| `parts_of_day` | Morning or afternoon | list, several | `['Morning', 'Afternoon']` | Leave both blank for the whole day. |
| `hours_each` | Hours | decimal |  | In the morning or afternoon, or in each. Leave it blank for all of it. |
| `waiting_job` | Job | list | `invoke('act_list_waiting_jobs', {})` |  |
| `finalise_day` | Day | date |  |  |
