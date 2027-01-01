# Calendar component — spec

**Status: agreed with the user 2026-12-31 (§7).** Cold-reviewed the same
day, findings folded in. Built and cold-tested 2026-12-31, its faults fixed; the
inspections solution's part has been on dev since 2027-01-01.
The drawing is [prototype/calendar.html](prototype/calendar.html) (open it in a browser): made-up people
and jobs, with travel added 2026-12-31.

## 1. What it is

A standard page component, `Calendar`, beside `RecordList`. **It is given blocks and draws them.** It knows
how to show days, times, colours and text, and it tells the page what was clicked. It does not know what a
booking slot, a job or a drive is, and it never works out who is free.

The inspections solution is its first user (§4). Its office page, called Schedule since 2027-01-01
(Calendar before; the component keeps its name), and My Jobs showed their slots as lists before this.

## 2. What the component does

- **Day, Week and Month**, Today, back and forward. Weeks start on Monday.
- **A person picker**, one person or Everyone, made from the people in the blocks. No people, no picker.
- **A key**: one button per state, which hides or shows it. A state can start hidden for Everyone.
  A calendar with no picker does not count as Everyone.
- **Blocks at the same time** are drawn side by side. In Month, a day shows three and "+2 more", and strips are left out.
- **The hours shown** are 7 am to 6 pm, and stretch when a block falls outside them. A line marks the time now.
- **Dates and times are on the viewer's own clock**, as on every other screen
  ([OPERATION_TIME_ZONE](OPERATION_TIME_ZONE.md) §3), so the calendar and a list beside it agree.
- **On a phone**: a single day, with the week's seven days above it to tap. The key shows only with a person picker.
- **It keeps its place**: dates, view, person and hidden states. After any activity a page loads its
  components again, which would otherwise put the office back on this week and Everyone each time they
  book. The place is kept in the browser tab, so coming back from a job finds it too. Each calendar has its own, by app
  and place on the page, which the container has to tell it. A person who is no longer in the blocks becomes Everyone.

### What a page gives it

| Property | | |
| --- | --- | --- |
| `title` | text | |
| `blocks` | data | a list of blocks, or a list of such lists, so a page can put two reads together |
| `states` | setting | for each state: its name, colour, look, whether it can be clicked, whether it starts hidden for Everyone |
| `view` | setting | the view it first opens in: day, week or month |
| `search` | setting | a box that finds a block by its words, whatever is hidden, and goes to its day and marks it. It looks only through the blocks the page gave it |
| `emptyMessage` | text | |

**A block:** `id`; `state`; two of `start`, `end` and `hours` (a script cannot add hours to a time); `title`;
`text`, one line or several, the last cut off first when there is no room; `time_label`, said before the time on
its line; `person`; `colour`, when this one differs from its state's; and `directions_to`, with or without
`directions_from`: addresses, which give the block a map icon (below). Anything else on
it is left alone and handed back on a click.

**Colours** are chosen from a fixed set (blue, green, grey, yellow, red, purple), so that screens match.
They and the looks are chosen, not typed: the Console's list editor learns `choices`, which single settings have.
**Looks:** solid, dashed, striped, or a thin strip.

**The map icon** (the user, 2027-01-01) opens Google Maps on the drive, in a new tab, or in its app on a phone. With no
`directions_from` it starts from where the person is. It is an ordinary link: no key, no cost, and a click on it is
not a click on the block. Google's map drawn in a window of ours was the other way; it needs a key in the browser.

**Its text is the size of the lists'** (the user, 2027-01-01: it read larger than the menu), a little smaller in blocks.

### What it tells the page

| Callback | When | It hands over |
| --- | --- | --- |
| `onSelect` | a block is clicked | the block, as it was given |
| `onSelectTime` | an empty time is clicked | the time and the person |
| `onShow` | the dates or the person change | the first and last day shown, and the person |

The page's script decides what each one means. **Only `onSelect` is built now.** The other two are named so
that they fit later: `onSelectTime` for a solution without slots, `onShow` for one with too many records to
load at once.

## 3. FullCalendar: it works for us

Tried 2026-12-31 in Chrome, on small pages of our own: inside a shadow root, which is how the Console
draws everything, and outside one, with the browser's clock in New York and the calendar's in Melbourne.

| | Version 7.2.0 | Version 6.1.22 |
| --- | --- | --- |
| Times, overlaps, clicks, "+ more" | right, in and out of the shadow root | the same |
| Its styles | plain files, which we take in as text. **One change:** its colours are set on `:root`, which matches nothing in a shadow root, so the toolbar loses them. Naming `:host` as well fixes it | adds its own to the shadow root |
| Time zones by name, if ever needed | built in | needs another library, Luxon |
| Standing | current; 7.0 came out in June 2026 | labelled "legacy", last fixed October 2026 |

Version 7 also builds with our Vite, answers a tap on a phone-sized screen, and works with our React 18.
It adds about 80 KB, compressed, loaded only by a page that has a calendar. Both are MIT, free for commercial
use. Tried since in the Runtime and in the Console's page builder. **Not tried:** Safari, a real phone.

**One fault found in 7.2.0:** the hour label that falls on 1 January 1970 00:00 UTC, 10 am in Melbourne, shows the
present hour. We write the hour labels ourselves.

**One limit:** a column per person, side by side in one day, is in its paid edition (from US$480).
Everyone in one week is readable for two or three people; beyond that, use Day or pick a person.

It sits behind one file of ours, at a fixed version, so it can be replaced. That file and its styles are
loaded separately, since a page loads the code of every component today. It also needs `temporal-polyfill`.

## 4. In the inspections solution

**Two inspectors with the same name are one person here**, since a block carries a name: give them different ones.

**The lists do the translating.** `act_list_booking_slots` and `act_list_own_booking_slots` give blocks:

| State | Block | Look | A click |
| --- | --- | --- | --- |
| Booked | the job number, its type, any leave, the slot and time on one line, the address, and a map icon: directions there from where you are; the job's hours, or 2 when blank. A longer job in two slots is one block, from its own start; a job of 2 hours or less given two is drawn in each | blue | opens the job |
| Free | AM1 to PM3; 2 hours; from now on, and not outside the inspector's start and finish dates | green, dashed; hidden for Everyone | the office: **Book a Job**. An inspector: nothing |
| Time off | the type of leave; 2 hours | grey, striped | nothing |
| Travel | §5 | a thin yellow strip; hidden for Everyone | nothing |

- **Booked comes first.** A day off closes booked slots too, and those are the jobs the office has to move, so
  such a job stays blue and opens, with the type of leave in its text.
- **They also go back four weeks**, booked jobs and time off only. Today they start from today, so on a
  Thursday the week would show Monday to Wednesday empty.
- **Time off now covers every day of the leave**, weekends included (BOOKING §3, 2026-12-31).
- **The Schedule app has to be told which app opens a job** (`jobLinkId` in its definition, empty today).

**Book a Job** (`act_book_booking_slots`), a new activity on Booking Slots, on the Schedule page's list:

- Offered to an Admin, on a slot that has not started.
- It asks for the job, from those waiting for a time (Accepted), and a second time for a longer one, from the same
  inspector's free slots that day. Each list is a new GET: `act_list_waiting_jobs`, `act_list_second_slots`.
- It then runs today's **Schedule** on that job, so the checks on the slot and the emails are the same.
- **It holds the job first, if it is still Accepted**, because an activity started by another skips its own
  conditions. Otherwise a job cancelled at that moment would be booked.
- If the slot has just gone, they read "That time has just gone. Please choose another." So whether it is free is
  checked as it runs, not in the condition, which would say only that the activity is not available.
- The job's own activity history shows Schedule, by "automation"; the slot's shows who booked it.

## 5. Travel

**A strip for each drive**, ending as the job starts, so its top is when to leave (a little before, for a short one). The first of the day is
from the inspector's home, and one after the last job is the drive back. What is left white is spare time.

- **"18 min, 8 km"** in yellow, and the same on the first and last of the day: everyone knows those
  are from and to home (the user). When it is longer than the time between the two jobs, the strip
  fills that time and turns red. (Until 2027-01-01 it said "40 min drive, 30 allowed": it is always a drive,
  and the red is enough, the user.)
- **A map icon** on each opens that drive in Google Maps.
- **No strip is shorter than 15 minutes**, so its words can be read, and a drive of 0 is shown too: "0 min,
  0 km" when the job is at the inspector's own address, or two jobs share one (the user, 2027-01-01).
- **The jobs do not move.** Their times are what the inspector was told, and nothing in booking moves by
  itself. Spacing them by the drive would show times nobody agreed to.
- **An indication only**: driving time without traffic, going straight from one job to the next. A strip may
  lie beside a free slot when the drive is longer than the gap before the job.
- With no home address there are no drives from or to home. Past days have none.

**What the platform needs: `services.travel.trips(visits)`.** Today's `within` only says whether a drive is
under so many minutes. This one is given each visit's id, day and person, address, start, hours and home,
and gives back the drives, each ready to draw: its own id, person, start and end, the minutes, the kilometres, its two addresses, and the
minutes allowed (never below 0; none on the first and last). It has to do this itself: a script cannot add
to a list or to a time, and matching each drive to its visit reaches a script's limit at about 200 visits.

- **One request to Google per inspector per day**, whatever the number of jobs, all asked side by side.
- **When Google cannot answer, there are no strips** and the calendar still opens. It gives back an empty list,
  where `within` stops the script: one failed read would take the whole calendar with it.
- **An address Google cannot find** loses only the drives to and from it. Tried 2026-12-31: with one address not
  found Google answers no drives at all but says which it was, so the rest are asked again without it. An
  address of which it finds only the state counts as not found.
- **Cost:** the first 10,000 requests a month are free, then US$5 per 1,000, counted apart from
  booking's own. Two inspectors with six booked days each make 12 requests every time the calendar loads:
  about 800 loads a month free. Google's rules do not let us keep the answers, so each load asks again.
- **A home address goes to the browser only for its map icon** (2027-01-01; it never did before): on the first and
  last drives. `act_list_trips` and the Inspector page's are for Admins, who can already see it; an inspector's
  own is matched on their email. **Clicking the icon gives the two addresses to Google**, as asking for the drive does.
- Two reads fill the calendar, the slots and the drives (`act_list_trips`, and `act_list_own_trips` for My Jobs),
  and it appears when both are in, at most 5 seconds later.

## 6. Order of building

1. The component, tried with made-up blocks in both apps, on a phone-sized screen, and in the Console.
2. `services.travel.trips`, tried with Google, including an address it cannot find among good ones.
3. The solution: the lists, Book a Job, the two pages. Played through on a copy of dev first.
4. Cold test, then the user tries it, on a real phone too.

With the build: page-runtime, console and server SPECs, BOOKING, BLUEPRINT.

**Later:** dragging a job to another slot, a column per person, entering days off by clicking.

## 7. Decided

By the user, 2026-12-31. Travel on the calendar, and a component that knows only data, colours, text and
callbacks, were their own additions. They agreed to the rest as Claude recommended it:

1. **FullCalendar version 7.** It is young, but 6 is on its way out.
2. **Travel as strips, the jobs left where they are**, red when the drive does not fit.
3. **On My Jobs the calendar replaces only "My calendar"**, the list of slots. The list of all their jobs stays
   under it, because a calendar is a poor place to find an old job.
4. **Lengths:** free slots and time off are drawn as 2 hours, a booked job as its own hours.
5. **Four weeks back**, without old free slots.
6. **The name "Book a Job"**, for the office only.
7. **A longer job's two slots follow each other**: the second must be the next one after the first, in Schedule as
   well as Book a Job. Before, any free slot that day would do, and a job could start in the later of the two.
