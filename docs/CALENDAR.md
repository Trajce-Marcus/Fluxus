# Calendar component — spec

**Status: agreed with the user 2026-12-31 (§7).** Cold-reviewed the same
day, findings folded in. Built and cold-tested 2026-12-31, its faults fixed; the
inspections solution's part has been on dev since 2027-01-01. Whole-day blocks added, and that part (§4, §5) remade
for booking by hours, 2027-01-02.
The drawing is [prototype/calendar.html](prototype/calendar.html) (open it in a browser): made-up people
and jobs, with travel added 2026-12-31.

## 1. What it is

A standard page component, `Calendar`, beside `RecordList`. **It is given blocks and draws them.** It knows
how to show days, times, colours and text, and it tells the page what was clicked. It does not know what a
booking, a job or a drive is, and it never works out who is free.

The inspections solution is its first user (§4). Its office page, called Schedule since 2027-01-01
(Calendar before; the component keeps its name), and My Jobs showed their bookings as lists before this.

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
| `blocks` | data | a list of blocks, or lists within lists however deep, so a page can put two reads together and a read can answer in several lists |
| `states` | setting | for each state: its name, colour, look, whether it can be clicked, whether it starts hidden for Everyone |
| `view` | setting | the view it first opens in: day, week or month |
| `search` | setting | a box that finds a block by its words, whatever is hidden, and goes to its day and marks it. It looks only through the blocks the page gave it |
| `emptyMessage` | text | |

**A block:** `id`; `state`; two of `start`, `end` and `hours` (a script cannot add hours to a time); `title`;
`text`, one line or several, the last cut off first when there is no room; `time_label`, said before the time on
its line; `person`; `colour`, when this one differs from its state's; and `directions_to`, with or without
`directions_from`: addresses, which give the block a map icon (below). Anything else on
it is left alone and handed back on a click.

**A block for a whole day** (2027-01-02) has `day` in place of `start`, `end` and `hours`. It is drawn above the hours, with every word, whatever its look, and the row
for it is there only when there is one. In Month it is among the day's blocks, unless it is a strip. With Everyone chosen its person's name comes first, and two of one day are in order of name. It has no map icon.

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
that they fit later: `onSelectTime` for a solution without free blocks to click, `onShow` for one with too many records to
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

**The lists do the translating.** `act_list_working_days` (Schedule), `act_list_own_working_days` (My Jobs) and `act_list_inspector_working_days` (the Inspector page) give
all of a calendar's blocks in one read, by the function `calendarBlocks()`. What each says is in [BOOKING](../solutions/inspections/docs/BOOKING.md) §6.

| State | Block | Look | A click |
| --- | --- | --- | --- |
| Totals | the whole day: total time, driving, jobs and indirect time, planned or finalised | grey; red when over the day's hours | nothing |
| Booked | the job number, its type, any indirect time over it, the address, and a map icon: directions there from where you are. From its start to its end | blue | opens the job |
| Free | "2.5 hours left" in a morning or afternoon, from now on | green, dashed; hidden for Everyone | the office: **Book a Job**. An inspector: nothing |
| Indirect time | its type, for its own hours | grey, striped | Remove Indirect Time, which asks first |
| Travel | §5 | a thin yellow strip; hidden for Everyone | nothing |

- **They go back four weeks**, except free time and drives, which start from today.
- **The Schedule app has to be told which app opens a job** (`jobLinkId` in its definition).
- Until 2027-01-02 the blocks were booking slots of 2 hours, with the drives in a read of their own.

## 5. Travel

**A strip for each drive**, from when they set off to the job's start. The first of the day is from the inspector's home, and one after the last job is the drive back. What is left white is spare time.

- **"18 min"** in yellow, and the same on the first and last of the day: everyone knows those are from and to home (the user). Red when it does not fit. No kilometres since 2027-01-02 (the user): they would have
  to be stored or asked for each time.
- **A map icon** on each opens that drive in Google Maps.
- **No strip is shorter than 15 minutes**, so its words can be read, and a drive of 0 is shown too: "0 min" when the job is at the inspector's own address, or two jobs share one (the user, 2027-01-01).
- **They come from times already stored**: a job's set off time and its start, and the time the inspector reaches home (BOOKING §4). So opening a calendar asks Google nothing, and the jobs are spaced by
  the drives. Until 2027-01-02 each load asked Google, and the jobs stayed where their slots were.
- **An estimate**: driving time without traffic, going straight from one job to the next.
- With no home address there are no drives back home, and the first is the usual 30 minutes. Past days have none.
- **A home address goes to the browser only for its map icon**: on the first and last drives. The Schedule and Inspector pages are for Admins, who can already see it; an inspector's
  own is matched on their email. **Clicking the icon gives the two addresses to Google.**

**`services.travel.trips(visits)`** was built for these strips: ready-made drives from a list of visits, with no strip when there is no answer. The solution now uses it to lay out a day instead
(`stackDay()`, BOOKING §12), one request to Google for each change to a day.

- **Null when no answer comes, and an empty list when no drive is known** (2027-01-02). It was an empty list for both, and a script that decides by it has to tell them apart. A page that draws the drives has to allow for null.
- **An address Google cannot find** loses only the drives to and from it. Tried 2026-12-31: with one address not
  found Google answers no drives at all but says which it was, so the rest are asked again without it. An
  address of which it finds only the state counts as not found.
- **Cost:** the first 10,000 requests a month are free, then US$5 per 1,000, counted apart from `within`'s. Google's rules do not let us keep the drives themselves.

## 6. Order of building

1. The component, tried with made-up blocks in both apps, on a phone-sized screen, and in the Console.
2. `services.travel.trips`, tried with Google, including an address it cannot find among good ones.
3. The solution: the lists, Book a Job, the two pages. Played through on a copy of dev first.
4. Cold test, then the user tries it, on a real phone too.

With the build: page-runtime, console and server SPECs, BOOKING, BLUEPRINT.

**Later:** dragging a job to another time, a column per person, entering days off by clicking.

## 7. Decided

By the user, 2026-12-31. Travel on the calendar, and a component that knows only data, colours, text and
callbacks, were their own additions. They agreed to the rest as Claude recommended it. Booking by hours (2027-01-02) has since replaced 4 and 7, and in 2 the jobs are now
spaced by the drives:

1. **FullCalendar version 7.** It is young, but 6 is on its way out.
2. **Travel as strips, the jobs left where they are**, red when the drive does not fit.
3. **On My Jobs the calendar replaces only "My calendar"**, the list of slots. The list of all their jobs stays
   under it, because a calendar is a poor place to find an old job.
4. **Lengths:** free slots and time off are drawn as 2 hours, a booked job as its own hours.
5. **Four weeks back**, without old free slots.
6. **The name "Book a Job"**, for the office only.
7. **A longer job's two slots follow each other**: the second must be the next one after the first, in Schedule as
   well as Book a Job. Before, any free slot that day would do, and a job could start in the later of the two.
