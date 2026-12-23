# Inspections — target features

Captured 2026-12-23 from the user, while discussing a marketing demo. This is
where the finished app is meant to land. None of it is specced or built yet
beyond what [SPEC.md](SPEC.md) covers. It needs sorting into parts before any
of it is built.

## Enquiry and booking
- Enquiries come in through a web request, not by email.
- AI helps the customer review the enquiry and asks for any missing
  information before it is submitted. AI can also create the booking for the
  customer.
- If a quote can be generated, it is. The customer can lock it in.
- The customer receives a link to their job.
- The customer gets alerts on every change and update (e.g. quote ready).
- All of the above is automatic. Where the information doesn't meet the AI's
  criteria, an administrator steps in.

## Changes
- The customer can change appointments, bookings or details through a
  workflow, with AI help.
- Changes are allowed within set timeframes and/or if they can be
  accommodated, decided by AI. A human is brought in when AI can't resolve it,
  e.g. when a cost is involved.

## Inspection
- Inspectors work through the inspection entering data as they go, in a
  predetermined structure.
- Common defects are listed. Inspectors can add notes, voice recordings,
  photos and sketches as they go. (Sketches added 2026-12-23.)
- When the inspection is finished, AI checks the inspector's entries in real
  time and points out any problems.

## Report
- AI puts together the voice text, photos and data into the final report,
  including all relevant building code references.
- A second AI reviews the report. If it finds problems, a human reviews it
  too. How sensitive this is can be adjusted (e.g. always review, or only when
  there are problems), and what counts as a problem can be configured and
  changed.
- The customer is notified that the report is ready, can preview it, and pays
  to receive it. (Preview added 2026-12-23. How much a preview shows isn't
  decided.)
- Once paid, the customer can view and download the report.

## Throughout
- The customer can view their job history.
- Chat is available throughout the process.

## Open against the current notes
- [README.md](../README.md) says billing is out of scope. Paying for the report
  reverses that.
