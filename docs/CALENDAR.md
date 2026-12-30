# Calendar component — spec

**Status: agreed with the user 2026-12-31 (§7). Nothing is built.** Next is its cold review.
The drawing is [prototype/calendar.html](prototype/calendar.html) (open it in a browser): made-up people
and jobs, with travel added 2026-12-31.

## 1. What it is

A standard page component, `Calendar`, beside `RecordList`. **It is given blocks and draws them.** It knows
how to show days, times, colours and text, and it tells the page what was clicked. It does not know what a
booking slot, a job or a drive is, and it never works out who is free.

The inspections solution is its first user (§4). Its Calendar page and My Jobs show their slots as lists today.

## 2. What the component does

- **Day, Week and Month**, Today, back and forward. Weeks start on Monday.
- **A person picker**, one person or Everyone, made from the people in the blocks. No people, no picker.
- **A key**: one button per state, which hides or shows it. A state can start hidden for Everyone.
- **Blocks at the same time** are drawn side by side. In Month, a day shows three and "+2 more".
- **The hours shown** are 7 am to 6 pm, and stretch when a block falls outside them. A line marks the time now.
- **Dates and times are in the operation's time zone**, whatever the computer is set to.
- **On a phone**: a single day, with the week's seven days above it to tap.
- **It keeps its place**: dates, view, person and hidden states. After any activity a page loads its
  components again, which would otherwise put the office back on this week and Everyone each time they
  book. The place is kept in the browser tab, so coming back from a job finds it too.

### What a page gives it

| Property | | |
| --- | --- | --- |
| `title` | text | |
| `blocks` | data | a list of blocks, or a list of such lists, so a page can put two reads together |
| `states` | setting | for each state: its name, colour, look, whether it can be clicked, whether it starts hidden for Everyone |
| `view` | setting | the view it first opens in: day, week or month |
| `emptyMessage` | text | |

**A block:** `id`; `state`; two of `start`, `end` and `hours` (a script cannot add hours to a time); `title`;
`text`, one line or several; `person`; and `colour`, when this one differs from its state's. Anything else on
it is left alone and handed back on a click.

**Colours** are chosen from a fixed set (blue, green, grey, yellow, red, purple), so that screens match.
**Looks:** solid, dashed, striped, or a thin strip.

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
| Our time zones | built in | needs another library, Luxon |
| Standing | current; 7.0 came out in June 2026 | labelled "legacy", last fixed October 2026 |

Version 7 also builds with our Vite, answers a tap on a phone-sized screen, and works with our React 18.
It adds about 80 KB, compressed, loaded only by a page that has a calendar. Both are MIT, free for commercial
use. **Not tried:** the Console itself, Safari, a real phone.

**One limit:** a column per person, side by side in one day, is in its paid edition (from US$480).
Everyone in one week is readable for two or three people; beyond that, use Day or pick a person.

It sits behind one file of ours, at a fixed version, so it can be replaced.

## 4. In the inspections solution

**The lists do the translating.** `act_list_booking_slots` and `act_list_own_booking_slots` give blocks:

| State | Block | Look | A click |
| --- | --- | --- | --- |
| Booked | the job number, address, slot; the job's hours. A job in two slots is one block | blue | opens the job |
| Free | AM1 to PM3; 2 hours | green, dashed; hidden for Everyone | the office: **Book a Job**. An inspector: nothing |
| Time off | the type of leave; 2 hours | grey, striped | nothing |
| Travel | §5 | a thin yellow strip; hidden for Everyone | nothing |

- **They also go back four weeks**, booked jobs and time off only. Today they start from today, so on a
  Thursday the week would show Monday to Wednesday empty.
- **Time off now covers every day of the leave**, weekends included (BOOKING §3, 2026-12-31).
- **The Calendar app has to be told which app opens a job** (`jobLinkId` in its definition, empty today).

**Book a Job** (`act_book_booking_slots`), a new activity on Booking Slots, on the Calendar page's list:

- Offered to an Admin, on a slot that is free and not in the past.
- It asks for the job, from those waiting for a time (Accepted), and a second time for a longer one.
- It then runs today's **Schedule** on that job. The checks and emails are the same, and the job's own activity
  history shows it was scheduled. If someone has just taken the slot, they are told so.

## 5. Travel

**A strip for each drive**, ending as the job starts, so its top is when to leave. The first of the day is
from the inspector's home, and one after the last job is the drive back. What is left white is spare time.

- **"20 min drive"** in yellow, and the same words on the first and last of the day: everyone knows those
  are from and to home (the user). When it is longer than the time between the two jobs, the strip
  fills that time, turns red and says **"40 min drive, 30 allowed"**.
- **The jobs do not move.** Their times are what the inspector was told, and nothing in booking moves by
  itself. Spacing them by the drive would show times nobody agreed to.
- **An indication only**: driving time without traffic, going straight from one job to the next. A strip may
  lie beside a free slot when the drive is longer than the gap before the job.
- With no home address there are no drives from or to home. Past days have none.

**What the platform needs: `services.travel.trips(visits)`.** Today's `within` only says whether a drive is
under so many minutes. This one is given each visit's id, day and person, address, start, hours and home,
and gives back the drives: which visit, its minutes, and the minutes allowed. Scripts cannot add to a list or work
out minutes between two times, so it does both.

- **One request to Google per inspector per day**, whatever the number of jobs, all asked side by side.
- **When Google cannot answer, there are no strips** and the calendar still opens.
- **Cost:** the first 10,000 requests a month are free, then US$5 per 1,000, counted apart from
  booking's own. Two inspectors with six booked days each make 12 requests every time the calendar loads:
  about 800 loads a month free. Google's rules do not let us keep the answers, so each load asks again.
- Two reads fill the calendar, the slots and the drives (`act_list_trips`, and `act_list_own_trips` for My Jobs),
  and it appears when both are in, at most 5 seconds later.

## 6. Order of building

1. The component, tried with made-up blocks in both apps, on a phone-sized screen, and in the Console.
2. `services.travel.trips`, tried with Google, including an address it cannot find among good ones.
3. The solution: the lists, Book a Job, the two pages. Played through on a copy of dev first.
4. Cold test, then the user tries it, on a real phone too.

Before step 1 this spec has its own cold review. With the build: page-runtime, engine and server SPECs, BOOKING, BLUEPRINT.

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
