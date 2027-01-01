# Areas and findings: spec for the next version

**Status: written 2027-01-02 and agreed by the user the same day. A cold review is done and its fixes are in. Nothing is open, and nothing is built.**
It changes *The walk-through* of [SPEC.md](SPEC.md), which still describes what runs on dev, and the report in its Part 2.
It was written from SPEC.md and the live model on dev, read the same day.

**How to read it.** What is not marked was settled with the user on 2027-01-02. **Suggested** marks what Claude worked out while
writing. The user has since agreed to §2's validation rules and §12; the rest has not been put to them point by point. Every new name (record field, attribute,
activity, function) is suggested.

## 1. How it works

- **Start Inspection creates the job's areas**, one record for each area in the business's list. Nobody adds, changes or removes them by hand.
- **The Job page lists the areas**, each with its outcome and number of findings.
- **The inspector opens an area and adds its findings there.** The same on a desktop and a phone.
- **A finding is no longer always a defect.** It starts with a result: Defect, No defects, Cannot inspect or Not applicable.
- **The location is on the finding**, not the area. Interiors is one area, however many bedrooms there are.
- **The area's outcome is worked out from its findings**, never entered.
- **Finish Inspection needs at least one finding in every area.**

Why: areas had to be added one at a time, each through a form, before any finding could be entered; and three bedrooms needed three
area inspections of "Interiors".

**Example**

| Area | Outcome | Findings |
| --- | --- | --- |
| Site | No defects | 1 |
| Garage - Carport | Not applicable | 1 |
| Interiors | Has defects | 4 |
| Roof Void | | 0 |

Interiors, opened:

| Result | Location | Defect | Category |
| --- | --- | --- | --- |
| Defect | Bedroom 1 | Cracking | Minor defect |
| Defect | Bedroom 1 | Dampness | Major defect |
| No defects | Bedroom 2 | | |
| Cannot inspect | Bedroom 3 | | |

## 2. Add Finding

On the Area Inspection page. It asks for the **result** first, and the rest depends on it:

| Attribute | Defect | No defects | Cannot inspect | Not applicable |
| --- | --- | --- | --- | --- |
| Location / New location | required | optional | optional | – |
| Defect, Category, Safety hazard | required | – | – | – |
| Reason | – | – | required | – |
| Photos | optional | optional | optional | – |
| Comments | optional | optional | optional | optional |

- **A blank location means the whole area.**
- **Not applicable** is for an area the property does not have, such as no garage.
- **Defect** lists only the defects mapped to the area, as today.

### The location

Two attributes:

- **Location**: a drop-down of the places already used in this area on this job. Each shows once. Its default value is the last one used.
- **New location**: a text box. When it is filled in it is used, whatever the drop-down says, and the place is in the drop-down from then on.

The inspector goes from room to room: type "Bedroom 1" once, and the next finding starts there. Going back to an earlier room is a pick from the list.

- Capital letters make no difference: "bedroom 1" is saved as "Bedroom 1" when that is already there. **Suggested.**
- The list is the area's own. A place used in Interiors is not offered in Bathroom(s).
- **The first finding of an area** finds the drop-down empty.

### Validation rules (agreed 2027-01-02)

So that the report never says two opposite things about one place:

| Not allowed | Unless |
| --- | --- |
| A defect with no location | |
| Not applicable, when the area has other findings; any other finding, when it is Not applicable | |
| No defects where a defect is recorded, and the other way round | they are in different places. A blank location covers every place |
| No defects and Cannot inspect for the same named place | |
| Cannot inspect for the whole area, when it has other findings; any other finding, when the whole area could not be inspected | Cannot inspect names a location |

No defects for the whole area can sit beside Cannot inspect for a named place. Cannot inspect and a defect can share a place: a cracked wall, and a wardrobe nobody could move.

Today's validation rules stay: the job is In Progress, the person is its inspector or an Admin, and the defect is mapped to the area. That last one applies
only when the result is Defect, in Add and in Update; as it is today, it would stop a defect being changed to any other result.

## 3. Update and Remove Finding

- **Update Finding** has the same attributes, so the result can be changed. What no longer applies is cleared: a defect changed to No defects loses its
  defect, category and safety hazard; one changed to Not applicable keeps only its comments.
- It has **one text box for the location**, filled in with what was saved. It is for correcting one finding; it does not rename the place on the others. **Suggested.**
- The location is treated as in Add Finding: spaces around it are dropped, spaces alone are blank, and a place the area's *other* findings have is saved as they spell it. So the
  capitals of a place only this finding has can be corrected.
- **Remove Finding** is unchanged.

## 4. The area's outcome

| The area's findings | Outcome |
| --- | --- |
| none | blank |
| any Defect | Has defects |
| no Defect, any No defects | No defects |
| only Cannot inspect | Not inspected |
| Not applicable | Not applicable |

The first line that fits is the outcome. **These four are the user's** (2027-01-02), in place of Claude's "Defects, part not inspected" and the like. So a locked bedroom does not
show in the outcome of an area that has other findings; it is in the area's findings, and in the report's restrictions.

**The number of findings counts every kind**, so a clean area shows 1. The outcome says it is clean.

## 5. Start and Finish Inspection

- **Start Inspection** also creates the areas, in the list's order, from those not expired. Its attributes are unchanged.
- **An area added to or expired from the business's list later** does not change a job already started.
- **Finish Inspection**: every area of the job must have a finding, and the message names those that do not. Today's validation rule goes by the business's list instead. Its others are unchanged.

## 6. Records

**`rt_area_inspections`** keeps `job` and `area`. It gains `name`, the area's name when the inspection started. **Suggested:** it is what shows when a finding points at its
area in the workbench, which shows the location today.

It loses `location`, `outcome`, `restriction`, `photos` and `comments`. Photos and comments belong to a finding, a "No defects" one included.

**`rt_findings`** keeps its fields and gains:

| Field | Type | Notes |
| --- | --- | --- |
| `result` | text (pick list) | Defect / No defects / Cannot inspect / Not applicable |
| `location` | text | blank is the whole area |
| `restriction` | text, multiline | the reason for Cannot inspect; labelled Reason |

`defect`, `category` and `safety_hazard` are blank unless the result is Defect.

**New attributes**, which are no field of a record: `known_location` (the drop-down) and `new_location` (the text box).

## 7. Activities and functions

| Activity | Change |
| --- | --- |
| `act_start_jobs` | creates the areas |
| `act_finish_jobs` | the validation rule in §5 |
| `act_add_findings` | §2. The validation rule that the area is "Inspected – defects" goes |
| `act_update_findings` | §3 |
| `act_list_area_inspections` | area, outcome, number of findings, ordered by the area's `sequence` |
| `act_list_findings` | adds result, location and reason |
| `act_get_area_inspection_page` | the outcome and the last location, without the five dropped fields |
| `act_get_finding_page` | adds result, location and reason |
| `act_list_locations_findings` | **new**, GET: the places used in one area inspection |
| `act_add_area_inspections`, `act_update_area_inspections`, `act_remove_area_inspections` | **deleted** |

`act_summarise_findings` needs no change: it counts by category and safety hazard, which only defects have.

| Function | What it gives |
| --- | --- |
| `areaSummary` | an area's outcome (§4) and number of findings, from one read of its findings. It replaces `findingCount` |
| `savedPlace` | the spelling a place is saved with |
| `placeOf` | the location meant by the two location attributes; spaces alone count as blank |
| `firstFindingAt` | the first finding at a place, so that each place is listed once |
| `findingClash` | the message when a finding breaks a validation rule in §2's table, or nothing |

**One read of each area's findings**, because the list loads again after every activity: counting each result by itself took 54 to 64 database queries for ten areas, and this takes
24. Time it on dev before calling it done; [RELATED_RECORDS](../../../docs/RELATED_RECORDS.md) is about the same problem.

Add Finding and Update Finding both use `findingClash`, so neither can be a way round the other.

The new GET goes on the activity lists of `wf_findings` and the Area Inspection app, and the three deleted activities come off theirs.

**Also brought into line:** the label of the `restriction` attribute (Reason); the descriptions of `act_finish_jobs`, `act_add_findings`, `rt_area_inspections` and `rt_findings`;
and the `outcome` attribute, which nothing uses any more, is deleted.

## 8. Pages

| Page | Change |
| --- | --- |
| **Job**, **Inspector Job**: Findings tab | No Add area inspection button. The list shows area, outcome and findings, in the walk-through's order, with Open. No Update or Remove. The tab's name, Findings, is set on the button that goes, so it moves to the list |
| **Area Inspection** | Title: the area. Its outcome, Add finding, then the findings: result, location, defect, category, safety hazard, photos, with Update, Remove and Open. The Photos section and the area's own actions go |
| **Finding** | Title: the defect, or the result when there is none. Under it the area and location. The details add result, location and reason |

On a phone each area is a card headed by its name, and tapping it opens the area. The No. column goes for that reason: a card is headed by the first column.

## 9. The report (Part 2, not built)

Only SPEC.md's Part 2 changes:

- **Summary:** each safety hazard with its area, location and defect. The location now comes from the finding.
- **Access and restrictions:** the Cannot inspect findings, each with area, location and reason.
- **The areas:** each area once, in the list's order, with its outcome. Under it its findings **by location**, so a room's stay together, the places in the order they were first used: result, defect, category, safety hazard,
  comments, photos and code references.
- **Finalise Report** checks that every area of the job has a finding, in place of every area having an area inspection.
- **During the review**, findings can be added, updated and removed, as planned. The rows for the three deleted activities go from the table of changed conditions.
- **Also in Part 2:** the introduction to that table, step 1 of *The steps*, "Photos sit with their area inspection or finding", and the area inspection line under *Decided while
  writing*.

## 10. What is given up

- **A place's name is saved on each finding.** Correcting a misspelt room with three findings means updating all three.
- **Ten clean areas are ten visits**, each with a "No defects" finding. The user is happy to start there. First to bring back if it is tedious: one button
  that gives several areas the same result.
- **No Add finding button on the Job page's list**, and no findings shown there. Either can be added without changing the data.

## 11. What it needs from the platform

Nothing new of its own. **It does need an attribute's default value**, `default_value` ([BOOKING.pending.md](BOOKING.pending.md), *The build*), for the location drop-down. That is built
with the booking work but not committed or on dev as of 2027-01-02. Without it everything else works, and the drop-down is blank to begin with.

## 12. Moving dev

Nothing is rebuilt whole; the model is changed by a one-off script, in one transaction, dry run first. It comes **after the booking build is on dev**, as both change the Job
and Inspector Job pages.

**J-0005 is deleted** with its area inspections and findings; the user does not need it (2027-01-02). It is the only job started the old way, so nothing has to be converted. J-0001 and
J-0002 are Scheduled and get their areas when they are started.

- **If another job has been started by then**, the script stops, and the user is asked whether that one can go too.
- **The four changed pages are published in the same transaction.** Otherwise the live pages would still name the deleted activities.

## 13. Tried

The scripts for §2 to §5 were run on 2027-01-02 in a throwaway database, through the server's own activity calls, with a cut-down model: areas created in order, each place
listed once, every validation rule in §2, the outcomes of §4, what Update clears, and Finish naming the areas left.

After the review it was run again with its fixes: a defect changed to No defects, Update Finding's location, the areas' order and the number of database queries.

**Not tried:** the form in a browser, the drop-down's default value, the pages, and the script in §12.

**To test once built:** on a desktop and a phone, a whole inspection from Start to Finish, with two bedrooms, going back to the first, a locked room and an area that
is not applicable; then the same as an inspector who is not assigned, who is refused.
