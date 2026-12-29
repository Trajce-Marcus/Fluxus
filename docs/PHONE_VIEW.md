# Phone view of the components — build spec

Drafted 2026-12-30 and **agreed with the user the same day**, picture included.
Cold-reviewed the same day, findings folded in. The user then ruled that
a phone keeps the phone view when turned on its side (§2), and that every touch
screen gets the two photo buttons (§6), and gave the go to build. **Built the same
day.** Tried in Chrome's phone mode with the real pages and made-up records (§11);
not yet on a real phone.

Agreed before the spec: a page is built once; the standard components show
themselves differently on a phone, chosen by the screen's size; no phone pages, no
phone components, nothing made only for the customer portal. Lists become cards
that open on a tap, forms fill the screen, and the top bar keeps the business
name and Sign out.

Proposed here and agreed by the user: the two photo buttons (§6), no sorting or
column filters on cards (§4), and the menu over the page (§7). Styling is not the
aim for now (the user): the picture is good enough to build to.

![The phone view, drawn](prototype/phone-view.png)

A drawing, not the app ([source](prototype/phone-view.html)). Words, colours and
page contents are the real ones; the enquiries and jobs are made up.

## 1. What will be done

**No page changes.** All of it is in the Runtime app and `@fluxus/page-runtime`.

1. **The Runtime tells the phone it fits its screen.** Today it does not, so a
   phone shows the desktop page shrunk.
2. **The page scrolls as one.** Panels side by side go one under the other.
3. **Lists**: each row is a card. Tapping it opens the record.
4. **Forms** fill the screen.
5. **Photos**: three across. In a form, "Take photo" and "Choose photos".
6. **Page title and buttons**: big enough to tap. No grey back arrow when there
   is nothing to go back to.
7. **Top bar**: the business name and Sign out.
8. **Menu**, for people with more than one app: opens over the page.
9. **Sign-in, code and public enquiry screens**: full-width boxes and buttons.

The desktop does not change, apart from how a photo or file opens (§6).

## 2. What counts as a phone

**A window 640 pixels wide or less, or a touch screen 480 pixels high or less and
960 wide or less.** The second is a phone on its side: **a phone keeps the phone view whichever way it is
held** (the user, 2026-12-30). A tablet on its side is taller than that. The 960 is
for a tablet whose keyboard takes half the window: too short, but too wide to be a
phone. A short window on a computer with a mouse is not a touch screen.

- One constant in page-runtime, `PHONE = '(max-width: 640px), (pointer: coarse)
  and (max-height: 480px) and (max-width: 960px)'`. Component css uses it in `@media`; a hook,
  `usePhone()`, answers it where the drawing itself differs: `RecordList`, the
  panels, and the Runtime's top bar and menu. Page-runtime exports
  both. The Runtime's `App.css` is a plain file and cannot use the constant, so it
  is repeated there, with a comment at both places.
- It is the **window** that is measured, not the page. The Console's page editor
  gives its preview what is left beside 640 pixels of columns, so measuring the
  page would show authors the phone view of a page they are building for desktop.
- **The view can still switch while in use**: a computer's window made narrower, a
  small tablet turned. What was typed is not lost: panels and forms change their
  style, not their structure, so they stay mounted. Three things need care:
  - An open column filter closes. It hangs off a button the cards do not have.
  - The tab strip looks for its scrolling panel again; it finds it once today
    (`watchTabs`), and a different panel scrolls after the switch.
  - The place in the page is lost, because the panel that scrolls is another one.
    Left so. A place saved in the other view is skipped, not retried for five
    seconds.

## 3. The page

- `packages/runtime/index.html` gets
  `<meta name="viewport" content="width=device-width, initial-scale=1">`.
- Heights of `100vh` become `100dvh`, with `100vh` before it for older browsers.
  On a phone `100vh` counts the space behind the browser's address bar, which
  hides the foot of the page.
- **On a phone the root panel scrolls, and every panel inside it is as tall as
  its content**, stacked in layout order, whatever its direction, size or
  overflow says. Padding, gap and background stay. The root panel fills the
  screen whatever its own size says, and scrolls even when it is the only slot.
  It must be the root *panel*, not `.pr-root`, and the panels inside it must be
  `overflow: visible`: scroll restoring and the tabs look for a panel that
  scrolls. A list too wide for the screen scrolls inside its own box.
- **A slot keeps its height while it loads again.** After an activity every
  component is replaced by "Loading…" for a moment. With the whole page as tall
  as its content, it would shrink and the reader's place would jump up.
- A tab strip scrolls away with the page. Left so until the staff's pages are
  designed for a phone.
- Why: the portal's pages keep the title and buttons still and scroll the rest.
  On the public enquiry page that still part holds a paragraph of text, about
  half a phone screen.

## 4. Lists (`RecordList`)

**A row becomes a card**: a heading, and a line for each other column, label then
value.

- **The heading** is the first column with a value in that row, photos and actions
  aside. When there is none, it is the word "Open" on a card that opens, and
  nothing on one that does not.
- A column with no value is left out. No value means whatever the desktop draws as
  "—", an empty list of photos included.
- A label left empty (`''`) shows the value alone. A label not given shows the
  column's key, as on the desktop.
- Types and formats are as on the desktop; column widths are ignored. A photo
  column shows its thumbnail. Long words and addresses break
  (`overflow-wrap: anywhere`).
- **One `OpenApp` column: tapping the card opens it**, a `›` shows that, and the
  Open button is not drawn. The heading is a real button, so a keyboard or a
  screen reader can open it too. With two or more `OpenApp` columns, all are
  buttons.
- `RunActivity` columns are buttons at the foot of the card, as is a component
  name the list does not know, drawn `?Name` as today. Tapping one does not also
  open the card.
- **Selecting:** on a list with any `OpenApp` column a tap never selects a row, so
  `onSelect` does not fire. On one with none, a tap selects, if the list
  allows it. None of the 55 published lists on dev uses `onSelect`, or has two
  `OpenApp` columns.
- The title, the "new" button, the empty message, the search box and "No rows
  match…" stay. That message does not count column filters, which do not apply.

**Lists that stay a table:**

- **One or two columns and no action**, since it fits. That is how pages show a
  record's details, such as "Your enquiry". Column widths are ignored and long
  words break; a heading row with no words in it is not drawn.
- **Nested rows, or tick boxes.** They scroll sideways inside their own box. None
  is on a portal or inspector page.

**Sorting by a heading and the column filters are not offered on cards.** The
list shows in the order its read gives, and a sort or filter set before the
view switched does not apply, as nothing on screen would say so. No portal list uses
either; My Jobs and the office's lists do.

## 5. Forms, buttons and titles

- `ActivityFormModal` covers the screen and scrolls: the activity's name and a
  `×` at the top, Submit and Cancel **at the end of the form**, not fixed to the
  bottom, where a phone's keyboard gets in the way. The record picker does the
  same. The "Check your email" code dialog stays a dialog over the form.
- The `×` is only on a phone, and does what Cancel does. Like Cancel, it does
  nothing while the activity is being submitted, so the form has to tell the
  dialog when it is busy.
- **Boxes have 16-pixel text.** An iPhone zooms the page in when a box with
  smaller text is tapped; today's are 14.
- Anything tapped is at least 44 pixels high: buttons, boxes, the back arrow, the
  remove × on a photo.
- `RecordActivities`: the buttons share a line while they fit, then wrap. A
  button standing alone on a page is full width. It gets a class of its own: the
  buttons in cards and in `RecordActivities` share today's class and would widen
  too.
- `PageHeader`: the back arrow is left out when there is nothing to go back to.
- The form's desktop sizes are written on the elements, so the phone rules, in
  the renderer's css, need class names on them and `!important`. The rules sit
  under a class on `ActivityFormModal`'s own box. The Console's workbench uses the
  same form in a dialog of its own, with the same css around it, and stays as it
  is. The DSL editor uses `ActivityFormModal`, so in a very narrow Console window
  its form fills the window too.

## 6. Photos and files

- `Photos`: three across, filling the width. The stored thumbnails are 320 pixels
  on the long side, enough for that.
- **In a form, two buttons: "Take photo" and "Choose photos"** ("Choose photo"
  where only one is allowed). Today there is one, and it asks for the camera, so
  a customer may be unable to send a picture they already have. The tiles are 104
  pixels on a phone, so the remove × leaves room to tap the photo.
- **Every touch screen gets the two buttons** (the user), a tablet included, since
  the one button has the same fault there: by touch (`(pointer: coarse)`), not by
  size. A computer with a mouse keeps one. The workbench, which uses the same
  form, follows.
- **Both file pickers stay mounted at every width.** If one went away while the
  camera is open, the picture would be lost.
- **Opening a photo or file:** today the app fetches the address, then opens a
  tab. An iPhone may block a tab opened after a wait. So:
  1. the tab is opened on the tap, before anything is fetched, and **cut off from
     our page at once** (`tab.opener = null`), since a file may be a web page. It
     cannot be opened with `noopener`, as today: that gives us no tab to fill;
  2. it is given its address when that arrives;
  3. if the address fails, the tab closes and the photo or file says it could not
     be opened;
  4. if the browser refuses the tab, a link to the photo or file shows in its
     place, which no browser blocks. It does not open in the same tab: that would
     lose a half-filled form.
- That changes every place these are drawn: pages, forms, and the Console's
  workbench (`ValueCell`, `RecordDetails`). On a desktop an empty tab shows for a
  moment first.

## 7. The Runtime around the page

- **Top bar:** the business (organisation) name and Sign out. The solution's
  name, the operation, the bell and the person's name are not shown. The bell has
  had nothing to show since activities moved to the server.
- **The business name opens a person's only app**, as the solution's name does on
  a desktop.
- **The menu** opens from ☰ over the page, and starts closed, or open when no app
  is open yet, since the screen then says to choose one. It closes when an app is
  tapped, the one already open included, and on ☰, a tap outside or Escape. Back
  does what it does today. It lies above the page and below forms. Whether it is
  open is not remembered, so the desktop's choice (`fluxus:sdm:nav-open`) is left
  alone. Its items become buttons, which a keyboard can reach. This cannot wait for the staff's own phone work: once the page fits
  the screen, today's menu would leave the page 170 of 390 pixels.
- **The public enquiry page** shows the business name; no Sign out.
- **`SignIn`, `CodeSignIn`, `MagicLink`, `NoAccess`:** full-width boxes and
  buttons, 16-pixel text. `SignIn` and `MenuNav` have their sizes on the elements
  and need class names.

## 8. Not in this

- Designing or testing the inspectors' and office's pages on a phone. They get
  everything above.
- `Map`, `Contributions`, `Tabs`, `Files` beyond stacking and tap size.
- A phone-size preview in the page editor.
- The Console and Platform apps, beyond what §5 and §6 say of the Console.
- Working offline; an app from an app store.

**To do before real customers, not part of this:** the organisation is called
"Trajce's Org", which is what customers will see at the top. The browser tab, and
so a bookmark, says "Fluxus — Runtime".

## 9. Order of building

1. `PHONE`, `usePhone()`, the page as one column (§2, §3).
2. `RecordList` cards (§4). What a card shows is worked out in a file of its own,
   without drawing, so it can be tested.
3. Forms, buttons, titles, photos and files (§5, §6).
4. The Runtime: viewport line, top bar, menu, sign-in screens (§7).
5. The documents that describe this in passing: blueprint (*Phone and desktop*, and
   the Runtime's "shows the solution's identity" in *Components*), CUSTOMER_PORTAL
   §1, §2 and §9.

**Each step updates its package's SPEC in the same commit.** Page-runtime's says
the back arrow is greyed "rather than vanishing"; that is now the desktop only.
The Runtime's describes the solution's name opening the only app, the public
page's header, the shell and the identity line.

The viewport line goes in the same commit as the rest, or last. On its own it
makes every page worse on a phone.

## 10. Tests when built

- **Automatic:** what a card shows (heading, no values at all, photo first, empty
  and missing labels, an unknown action, one `OpenApp`, several, none, one with
  `RunActivity`); which lists stay tables; panel styles on a phone and, unchanged,
  on a desktop. These are plain functions: page-runtime has no way to test drawing.
- **In Chrome's phone mode, 390 and 360 wide:**
  - the six screens in the picture; nothing scrolls sideways;
  - Back returns to the same place in the list;
  - an activity from a card halfway down a long page: the page stays where it was;
  - turned on its side (844 by 390): still the phone view, the place kept;
  - the window widened and narrowed again with a half-filled form, an open filter, a selected row, the menu, and
    the code dialog;
  - tabs in both modes, and after the view switches;
  - a magic link's session ending over a form: the form is still there after the
    new code;
  - keyboard only: open a card, use the menu, close a form.
- **On a real iPhone and a real Android phone:** no zoom when a box is tapped;
  the keyboard does not cover Submit; both photo buttons; **turning the phone
  between "Take photo" and the picture**; a photo from an iPhone's own library is
  accepted; the emailed code offered above the keyboard.
- **Opening a photo or file:** on a phone, on a desktop, on a public form before it
  is sent, from a magic link, from the workbench, with pop-ups blocked, and when
  the address fails.
- **On a desktop:** the portal, a job, the page editor's preview and the
  workbench's form look as before.

**A real phone cannot use the Runtime running on a laptop.** Choosing a photo needs
an `https` address, the page would look for the server on the phone itself, and Neon
and the photo storage must both allow the address. It needs a Runtime put online
against the dev database. Vercel's preview of the server already uses that, but has
no photo storage set. To be arranged before that test; the rest does not wait for it.

## 11. Checked while writing

Read from the code, and read-only from the live pages of `inspections-dev`, on
2026-12-30. **Not checked on a phone:** the iPhone zoom, the blocked tab and what
the camera button offers are known browser behaviour, not tried here. The cold
review had no phone or browser either.

**After the build:** the checks of §10 in Chrome's phone mode, at 390 and 360 wide
and on its side, run by script against the built screens with the live pages and
model of `inspections-dev` and made-up records, no server. The desktop was compared
with the version before, picture against picture, on twelve screens: identical.

**The cold test**, the same day, found six faults, fixed and checked again the same
way: activity buttons losing their height while loading again (§3), the space beside
a card's buttons doing nothing (§4), some targets under 44 pixels and the workbench's
form changing in a narrow window (§5), and the menu staying open on a tap on the top
bar or over an app picked before the window narrowed (§7). The user then tried it in
Chrome's phone mode.

**On a real phone**, the same day, the user tried it on deployed dev
([DEPLOYMENT](DEPLOYMENT.md)): it works as expected.

**Not checked:** the page editor's preview and the workbench in the Console, and a
second make of phone.
