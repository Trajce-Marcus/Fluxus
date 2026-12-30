# The assistant's trial: results

*2026-12-30. A made-up library solution (19 activities, 3 record types, 2 apps), five fresh agents on Opus at high effort, each given only the guide, its instructions and the model. Uncommitted draft.*

## Reviews

Nine faults were planted, each confirmed by playing it on the engine first. The save check passes the workflow; the Workflow viewer's checks catch one of the nine (the repair).

| Planted fault | First | Second |
|---|---|---|
| One item promised to two members | found | found |
| Cancelling leaves the item set aside | found | found |
| A damaged item can never be recorded as repaired | found | found |
| Nobody can renew (the count starts blank) | found | found |
| A member can cancel someone else's request | found | found |
| A suspended member can still borrow | found | found |
| A declined member is not told why | found | found |
| The desk cannot release an uncollected item | found | found |
| The late fee is charged to the wrong people | found | found |

Both also found a real fault nobody planted (correcting a member's email locks them out). Neither reported the two oddities described as deliberate. The second raised one far-fetched issue (a list cut off at 500 open loans); the instructions now rule those out. That wording has not been tried again.

## Changes

| Request | Save check | Played on the engine |
|---|---|---|
| Reserve an item that's out | passed first time | works: next in line, cancelled, damaged then repaired, suspended, lost |
| Fix four issues from the review | passed first time | works |
| Text a week overdue, automatically; show red on the desk | passed first time | works, as a librarian's button. It said a timer and a page change are not configuration |

The engine runs were in memory with stand-in email and text; the save check was the server's own, on a throwaway database.

## Time and cost

About 58,000 tokens and under a minute for each review; 74,000 tokens and about three minutes for the reservations change; 60,000 and 58,000 tokens for the other two. At API prices that is roughly 40 cents a review and 35 to 70 cents a change. The dollar figures are estimates from the token counts, and include Claude Code's own instructions.

## What this does not show

- One small workflow, with faults planted by the same author as the instructions. A bigger or stranger one could go worse.
- No conversation: nobody answered the agents' questions.
- The agents also carried Claude Code's own instructions, which the real assistant will not have.

## In full: Review, first agent

> I read the scripts for Loans, Items and Members. I have not run anything, and I can't see how the app pages are laid out.
>
> # How it works
>
> **Joining.** A librarian adds a member. The member gets a welcome email with a sign-in link and uses the My library app. Librarians work in the Desk app.
>
> **A loan, step by step**
> - A member requests any item that hasn't been withdrawn. The loan is **Requested**.
> - A librarian approves it. The loan becomes **Ready**, the item is **Set aside**, and the member is emailed to come and get it. Or the librarian declines it, and the loan ends as **Declined**.
> - The member can cancel until they collect. The loan ends as **Cancelled**.
> - At the desk, the librarian hands the item over. The loan is **On loan**, due in three weeks, and the item is **Out**.
> - The member may renew twice, for three more weeks each time.
> - The loan ends as **Returned** or **Lost**. On return, a late fee goes on the member's account, and the item becomes **Available** or **Damaged**. If the item is lost, it is withdrawn for good.
>
> **Members and items.** Librarians can suspend and reinstate members and take payment for fees. They can also repair damaged items and withdraw items that are on the shelf.
>
> # Issues
>
> ## The late fee is charged to the wrong people
> - **Where**: Return item (the `lateFee` function)
> - **What happens**: Anna returns a book a week early and is charged $5. Ben returns his a month late and pays nothing.
> - **Why**: The test is backwards. `if date(loan.due_date) > now()` means "the due date is still to come", and that is when it returns 5.
> - **Suggested change**: Charge when the due date has passed: `date(loan.due_date) < now()`. If the workflow is already in use, check the fees charged so far.
>
> ## A damaged item can never be recorded as repaired
> - **Where**: Return item, then Record repair
> - **What happens**: Carla returns a game damaged. It gets fixed, but the librarian is never offered "Record repair". It can't be withdrawn either, because that needs an item on the shelf. Meanwhile members can still request it, and a librarian can approve and lend it unrepaired.
> - **Why**: Returning sets the item to `'Damaged'`, but Record repair needs `context.record.status = 'In repair'`. Nothing ever sets "In repair".
> - **Suggested change**: Offer Record repair when the item is "Damaged".
>
> ## Nobody can ever renew
> - **Where**: Renew loan, On loan
> - **What happens**: David wants three more weeks. The choice never appears, even on his first loan.
> - **Why**: The condition needs `context.record.renewals < 2`, but the number of renewals has no starting value. It is blank, and a blank is never "less than 2".
> - **Suggested change**: Start renewals at 0. Loans that already exist will still be blank, so set those to 0 or treat blank as 0 in both the condition and the sum.
>
> ## An item can be promised to someone while another person has it
> - **Where**: Approve request, Requested
> - **What happens**: Emma has a film at home. Farid requests it and a librarian approves. Farid is emailed that it "is waiting for you at the desk", and it isn't. The film now shows as Set aside although Emma has it. When she returns it, it shows as Available although it is promised to Farid. The same happens if two people request the same item and both are approved. Approving an old request for a withdrawn item also brings that item back into use.
> - **Why**: Approve checks only the loan: `context.record.status = 'Requested'`. It never looks at the item. The request list shows the item's status but leaves out only withdrawn items.
> - **Suggested change**: Refuse approval unless the item is Available, with a message such as "This item is not on the shelf. Leave the request waiting, or decline it."
>
> ## Suspended members can still borrow
> - **Where**: Request item, Approve request and Hand over
> - **What happens**: Grace is suspended over unpaid fees. She requests a book that evening, it is approved, and she collects it. Nobody is warned.
> - **Why**: Suspend member promises she "cannot borrow anything else until they are reinstated". Request item checks only that a membership exists: `records.members.where(email = context.user.email).count = 0`. No step in Loans looks at the member's status.
> - **Suggested change**: Refuse a request from a suspended member and say why. Check again at Approve and Hand over, for anyone suspended after they asked.
>
> ## Cancelling leaves the item set aside
> - **Where**: Cancel request, Ready
> - **What happens**: Henry's book is behind the desk and he cancels. The loan disappears from the desk's list and nobody is told. The book stays "Set aside" for nobody. It can't be withdrawn, and it only moves again if someone else requests it and is approved. Once approval requires an Available item, as suggested above, even that way out closes.
> - **Why**: Cancel changes only the loan: `context.record.update({ status: 'Cancelled' })`. Nothing puts the item back.
> - **Suggested change**: If the loan was Ready, also set the item to Available, and tell the desk to put it back on the shelf. Make this change together with the approval check.
>
> ## An item nobody collects is stuck behind the desk
> - **Where**: Ready
> - **What happens**: Isla is told her book is ready and never comes. The librarian can't cancel or decline it. The only choice offered is "Hand over", so they would have to pretend she took it and then returned it.
> - **Why**: Decline needs the status to be `'Requested'`. Cancel needs `'role_members' in context.user.roles` and is not in the Desk app. Nothing expires by itself.
> - **Suggested change**: Give librarians a way to end a Ready loan that puts the item back to Available and emails the member.
>
> ## One member can cancel another member's request
> - **Where**: Cancel request, Requested or Ready
> - **What happens**: Jack could cancel Kim's request, and Kim would not be told. The "My loans" list shows Jack only his own loans, so he would not normally come across hers there. But if he reaches her loan any other way, nothing refuses him.
> - **Why**: The condition asks only that the person is a member: `'role_members' in context.user.roles`. Members are also allowed to read all loans. Renew loan does check that the loan is theirs.
> - **Suggested change**: Add the check Renew already has: `context.record.member.email = context.user.email`.
>
> ## A declined member is never told why
> - **Where**: Decline request
> - **What happens**: The librarian types "This copy is too fragile to lend". Liam gets no email and sees only "Declined" in his list.
> - **Why**: The description says "The member is told why", but the script only does `context.record.update({ status: 'Declined' })`. The loan has no field for the reason, so it stays in the activity history, and "My loans" doesn't show it.
> - **Suggested change**: Email the member the reason. You could also keep it on the loan and show it in "My loans".
>
> ## Correcting a member's email cuts them off
> - **Where**: Edit member
> - **What happens**: Mia changes her email and the librarian updates it. She still signs in with the old address, so her loans vanish from her list and a new request says "We could not find your membership." The new address was never given access. The same happens when a librarian fixes a typing mistake made at sign-up: the correct address never gets a welcome email or a way in.
> - **Why**: Sign-in access is given only in Add member, to the address typed then. Edit member has no script after it, while Loans finds a member by matching `email = context.user.email`.
> - **Suggested change**: Take email out of Edit member and add a separate "Change email" activity that saves the new address, gives it access and sends the sign-in link. Decide what should happen to the old address's access.
>
> # Questions
>
> - **Is an item late on the day it is due?** The due time is exactly three weeks after hand over, to the minute. Once the fee is corrected, something handed over at 10 am and returned at 3 pm on the due day may count as late.
> - **Should there be limits on renewing?** Once renewing works, a member could renew an overdue loan and avoid the fee. They could also renew while suspended, or while someone else is waiting for the item.
> - **Should a member pay for a lost item?** Mark as lost charges nothing, not even a late fee if the loan was overdue.
> - **What should happen to an item that is damaged beyond repair?** Only an item on the shelf can be withdrawn, so a librarian would have to record a repair that never happened first.

## In full: Review, second agent

> ## How it works
>
> A member asks for an item in My library, and the request waits as **Requested**. A librarian then does one of two things:
>
> - **Approves it.** The item goes behind the desk, the loan becomes **Ready** and the member is emailed.
> - **Declines it.** The loan ends as **Declined**.
>
> The member can cancel until they collect. At the desk the librarian hands the item over. The loan becomes **On loan** and is due in three weeks, and the member may renew it twice.
>
> The loan ends as **Returned** or **Lost**. A return should charge $5 if late, and should keep a damaged item off the shelf until it is repaired. A lost item is withdrawn for good.
>
> Items move between Available, Set aside, Out, damaged and Withdrawn, mostly because of what happens to a loan. Librarians add members, suspend them, reinstate them and take their payments.
>
> ## Issues, most serious first
>
> ### 1. The late fee is charged to the wrong people
> - **Where:** Return item, for every loan.
> - **What happens:** Ana returns her book a week early and is charged $5. Ben returns his a month late and pays nothing.
> - **Why:** The fee function has the comparison backwards: `if date(loan.due_date) > now() { return 5 }`. That is true while the due date is still ahead.
> - **Suggested change:** Charge when the due date has passed. The due date also carries the time of the handover, so make any return on the due day count as on time. Fees already charged will need correcting by hand.
>
> ### 2. The same item can be promised to two people, and a withdrawn item can come back
> - **Where:** Approve request, when the loan is Requested.
> - **What happens:** Ana and Ben both ask for the same film. The librarian approves both, and both are emailed that it is waiting. Ana collects it, and Ben comes in for nothing. If Ben is approved while Ana already has it, the film shows as "Set aside" although it is at her house.
>   - The same gap affects items that are gone. Ben asks for a book, and it is then withdrawn or lost. Approving his request changes it from "Withdrawn" to "Set aside", so it is back in the collection.
> - **Why:** Approval looks only at the request: `context.record.status = 'Requested'`. It never checks the item, then runs `context.record.item.update({ status: 'Set aside' })`. The member's list of choices leaves out only withdrawn items, and only at the moment of asking.
> - **Suggested change:** Allow approval only when the item is Available. Other requests can wait or be declined. Make this change together with issues 5 and 6, or items left as "Set aside" could never be lent again.
>
> ### 3. A damaged item can never be marked as repaired
> - **Where:** Return item with condition "Damaged", then Record repair.
> - **What happens:** Ana returns a game with a broken box. The librarian fixes it, but Record repair is never offered. Withdraw item is not offered either. Meanwhile members can still request the game, and approving a request sends it out unrepaired.
> - **Why:** The return sets the item to `'Damaged'`, but Record repair needs `context.record.status = 'In repair'`. Nothing ever sets "In repair".
> - **Suggested change:** Use one status in both places, and correct any items already marked "Damaged". The check in issue 2 stops them being lent before repair.
>
> ### 4. Nobody can renew
> - **Where:** Renew loan, when the loan is On loan.
> - **What happens:** Ana wants three more weeks, but Renew loan is never offered to her, even the first time.
> - **Why:** The condition includes `context.record.renewals < 2`. The renewals count has no starting value, so it is blank, and a blank is never "less than 2".
> - **Suggested change:** Start the count at 0 on new loans. Existing loans will still be blank, so also treat a blank as 0, both in the condition and when adding 1.
>
> ### 5. Cancelling leaves the item set aside
> - **Where:** Cancel request, when the loan is Ready.
> - **What happens:** Ana's book is behind the desk and she cancels. The loan leaves the desk's list, but the book still shows as "Set aside". Nobody is told to reshelve it, and it cannot be withdrawn. It becomes Available again only if someone else requests, borrows and returns it.
> - **Why:** Cancelling only runs `context.record.update({ status: 'Cancelled' })`. It does nothing to the item.
> - **Suggested change:** If the loan was Ready, also set the item back to Available. Do not do this for a loan that was only Requested, because someone else may have the item. Let the desk know to reshelve it.
>
> ### 6. The desk cannot release an item nobody collects
> - **Where:** a loan that is Ready.
> - **What happens:** Ben is told his film is ready and never comes. It stays behind the desk indefinitely. The librarian's only way out is to pretend: hand it over, then return it.
> - **Why:** At Ready, the only librarian activity is Hand over. Decline needs `status = 'Requested'`, and Cancel needs `'role_members' in context.user.roles`. Nothing expires by itself.
> - **Suggested change:** Give librarians a "Not collected" activity at Ready. It should close the loan, make the item Available and email the member.
>
> ### 7. Any member can cancel another member's request
> - **Where:** Cancel request, when the loan is Requested or Ready.
> - **What happens:** Ben is allowed to cancel Ana's request, and she is not told. My loans shows him only his own loans, but that is only the list. The rule itself would let him, and members may read all loans.
> - **Why:** The condition checks that the person is a member, not which one: `'role_members' in context.user.roles`. Renew loan does check, with `context.record.member.email = context.user.email`.
> - **Suggested change:** Add the same check to Cancel request.
>
> ### 8. A suspended member can still borrow
> - **Where:** Request item, Approve request and Hand over.
> - **What happens:** Ben is suspended over unpaid fees. That evening he requests another book. It is approved and handed over, and nothing warns the librarian. The desk's list does not show that he is suspended.
> - **Why:** Suspend member promises he "cannot borrow anything else". Request item checks only that a membership exists: `records.members.where(email = context.user.email).count = 0`. No loan activity looks at the member's status.
> - **Suggested change:** Refuse the request with a message telling him to speak to the desk. Check again at approval and handover, for requests made before the suspension.
>
> ### 9. A declined member is not told why
> - **Where:** Decline request.
> - **What happens:** The librarian writes "This copy is too fragile to lend". Ana gets no email. My loans shows only "Declined", with no reason.
> - **Why:** The description says "The member is told why", but the script only runs `context.record.update({ status: 'Declined' })`. The loan has no field for the reason, so it stays in the activity history.
> - **Suggested change:** Email the member the reason. Keep it on the loan too if it should appear in My loans.
>
> ### 10. Changing a member's email cuts them off from their loans
> - **Where:** Edit member.
> - **What happens:** Ana changes her address and the librarian updates it. She signs in as before, but My loans is empty and a new request says "We could not find your membership". She cannot renew either. Her new address has not been given access.
> - **Why:** Members are matched by `email = context.user.email`. Access is given only in Add member, through `services.users.add`. Edit member changes the record and nothing else.
> - **Suggested change:** When the email changes, give the new address access and send a sign-in link, as Add member does. Decide what should happen to the old sign-in.
>
> ### 11. In a busy library, new requests drop off the desk's list
> - **Where:** Loans at the desk.
> - **What happens:** With 500 older loans still open, Ana's new request does not appear on this list, so it can go unnoticed.
> - **Why:** The list promises "Everything not finished", but it sorts oldest first and stops at 500: `.orderBy(requested_on).top(500)`. Items out on loan count towards the 500.
> - **Suggested change:** List requests and items waiting for collection separately from items on loan.
>
> ## Questions
>
> 1. **Can a member renew after the due date?** Once renewals work, Ben could renew a loan that is a week late, and the new due date could spare him the late fee.
> 2. **Can a member renew if they are suspended, or if someone else is waiting for the item?** Nothing would stop either.
> 3. **Should a lost item cost the member anything?** Mark as lost charges nothing, not even the late fee on an overdue loan.
> 4. **How should overdue loans be chased?** Nobody is reminded, and nothing happens by itself. The due date shows in both lists, but late loans are not marked. Is someone at the desk expected to check?
> 5. **Where does the librarian read the member's answer to "Anything we should know?"** It is saved on the loan but is not in Loans at the desk. If the Desk page does not show it elsewhere, it could be missed.

## In full: Change: reserve an item that is out

> **What I understood**
>
> When an item is out, a member can put their name down for it. When it comes back, it is kept behind the desk for them instead of going on the shelf, and they are told.
>
> **I assumed**
>
> - **Members use the form they already have.** "Request item" already lets them pick an item that is out. That request now becomes a reservation, so there is no second button.
> - **"Out" means anything a member can't have now:** on loan, set aside for someone else, or damaged and awaiting repair.
> - **The longest wait goes first.** This includes ordinary requests the desk hasn't dealt with yet.
> - **The desk doesn't approve a reservation when the item comes back.** It is set aside and the member is emailed automatically.
> - **Suspended members are passed over but keep their place.** They can still join the line, just as they can still make requests today.
> - **A reservation doesn't stop the current borrower renewing.**
>
> **What changes**
>
> - **Request item:** if the item isn't free, the request is saved as "Reserved" and the member sees a notice saying so. The form explains this too.
> - **Return item:** an undamaged item goes to the next member in line, who is emailed. The librarian is told to keep it behind the desk. If nobody is waiting, it goes back on the shelf as now.
> - **Record repair:** a repaired item also goes to the next member in line. This activity is now offered for damaged items (see the first point below).
> - **Cancel request:** members can cancel a reservation. If the item was already set aside for them, it goes to the next in line or becomes available again.
> - **Approve request:** not offered while the item is out, set aside for someone or damaged. Otherwise the desk could give away a reserved item.
> - **Decline request:** also works on reservations.
> - **Mark as lost:** everyone waiting for the item has their request declined and is emailed.
> - **Loans at the desk:** the list now includes reservations.
> - **Two new named functions:** one checks whether an item is free, the other passes it to the next in line.
>
> **Worth knowing**
>
> *Existing faults I corrected, because reservations would get stuck*
> - "Record repair" was never offered. Returns mark an item "Damaged", but repair looked for "In repair". It now accepts both.
> - Cancelling a request after the item was set aside left the item "Set aside" for good. It is now freed. Items already stuck this way keep that label, but can still be requested and approved.
>
> *Side effects*
> - The desk will no longer see "Approve request" on older requests for items that are out. Those members are now in the line and are served automatically.
> - If a suspended member is the only one waiting, the item goes back on the shelf. Once they are reinstated, the desk can approve their reservation by hand if the item is free.
> - If a member cancels after the item was set aside, the desk gets no notice. It only shows in the desk's list.
> - If a member never collects, the item stays behind the desk and the line stops. Nothing expires by itself, and only members can cancel. You may want a desk activity for "not collected".
>
> *Faults I noticed and left alone*
> - **Late fee is backwards:** it charges $5 for returns before the due date and nothing for late ones.
> - **"Renew loan" is never offered:** the count of renewals starts blank instead of at 0. Once that is fixed, a borrower could keep a reserved item up to six more weeks.
> - **"Cancel request" doesn't check whose request it is:** any member allowed to run it could cancel someone else's. This matters more now that there is a line to move up.
> - **Suspended members can still request items**, and the desk can still approve them.
> - **"Decline request" says the member is told why, but no message is sent.** That now applies to declined reservations too.
>
> *Pages*
> - No new page is needed. I couldn't see the pages themselves, so check that both apps show the new "Reserved" status, especially if a page groups or filters by status.
>
> I checked this by reading it through; it has not been run. Try these before relying on it: reserve then return, a damaged return then repair, a cancellation after the item is set aside, and a lost item.

## In full: Change: fix four issues

> **What I understood**
>
> An item should be promised to only one member at a time. It should become available again when that member cancels or never collects it. Members should be able to renew a loan twice, as intended.
>
> I checked this by reading it through; it has not been run. Nothing changes until you approve it.
>
> **I assumed**
>
> - When a member never collects, a librarian decides when to stop holding the item. Nothing can happen by itself after a number of days.
> - An uncollected request ends as "Cancelled", a status you already have, and the member gets an email.
> - If an item isn't free, the request stays open. The librarian can approve it later or decline it.
> - Damaged, in-repair and withdrawn items can't be approved either.
>
> **What changes**
>
> - **Approve request:** refused, with a message saying why, if the item is set aside or on loan to someone else, or can't be lent.
> - **Cancel request:** if the item was set aside for that member, it becomes Available again.
> - **Release item (new):** offered to librarians on a loan that is Ready. It cancels the request, makes the item Available and emails the member.
> - **Renew loan:** a blank number of renewals now counts as none, so loans already out can be renewed too. The limit is still two.
> - **Loans workflow and the Desk app's activity list:** Release item is added to both, after Hand over.
>
> **Worth knowing**
>
> Side effects:
> - **Items already stuck:** an item left Set aside by an earlier cancellation can be approved for the next member who requests it. Until then it still shows as Set aside.
> - **Items already promised twice:** these are not undone. Release one of the two loans.
> - **Online cancellations:** the desk isn't told when a member cancels. The item shows as Available while it is still behind the desk.
> - **Late renewals:** an overdue loan can be renewed, which moves its due date and can avoid the late fee.
>
> The Desk page:
> - If the page has its own buttons, it needs one for Release item. I can't see or change pages.
> - The desk's list doesn't show how long an item has been waiting.
>
> Faults I noticed and left alone. The first two matter most:
> - **Late fees are the wrong way round.** Returning on time costs $5 and returning late costs nothing.
> - **Damaged items can't be repaired in the system.** A return marks them "Damaged", but Record repair is only offered for "In repair". Until now a damaged item could still be lent by approving a request. With this change it can't, so it stays out of use until this is fixed.
> - **Any member can cancel another member's request.** Cancel request doesn't check whose it is, and cancelling now also frees the item.
> - **Suspended members can still request items**, and those requests can be approved.
> - **Declined members aren't told why.** The reason is kept only in the activity history, and no email is sent.
>
> I suggest fixing the first three next; each is a small change.

## In full: Change: overdue texts and red

> **Neither part can be done fully by the change below.** A solution can't send a text by itself, because nothing here happens just because time has passed. That needs a timer added to the platform. The red is a change to the desk page, which I can't make here. What I propose instead is a button that lets a librarian send the text with one press.
>
> ## What I understood
>
> When a loan is a week overdue, the member should get a text asking for the item back. Librarians should also be able to spot overdue loans at a glance on the desk screen.
>
> ## I assumed
>
> - A one-press text is worth having until a timer exists. If you only want it automatic, don't approve this change.
> - "A week overdue" means seven days or more past the due date, with the item still out.
> - One text for each due date, not a weekly reminder. If the loan is renewed and runs a week late again, the text can be sent again.
> - The wording is: "From the library: *title* is more than a week overdue. Please bring it back to the desk."
> - For the red, a loan is overdue as soon as its due date passes, not a week later.
>
> ## What changes
>
> - **New activity, "Send overdue text":** librarians can use it on a loan that is a week or more overdue. It texts the member, and is then no longer offered for that due date.
> - **No mobile number:** the text is refused, and the librarian is told to add a number or contact the member another way.
> - **Loans:** each loan now remembers which due date the member was texted about.
> - **Desk app and the Loans workflow:** both now list the new activity. Existing activities work as before.
>
> ## Worth knowing
>
> **About this change**
> - Someone has to press the button for each loan. If nobody does, no text goes out.
> - Loans already a week overdue will be offered the text as soon as this is saved.
> - **The desk page needs work:** show a loan in red when its status is "On loan" and its due date has passed. The page already receives both, so the model doesn't need to change. I can't see the page, so check whether the new button appears there by itself or has to be added.
>
> **Faults I noticed and left alone**
>
> These two affect overdue loans, so I'd fix them first:
> - **The late fee is backwards.** Items returned on time are charged $5, and late ones nothing.
> - **"Renew loan" is never offered.** The count of renewals starts blank instead of at 0, so the "fewer than two" check always fails.
>
> The others:
> - A damaged item can never be marked as repaired. Returning it sets "Damaged", but "Record repair" looks for "In repair".
> - Any member can cancel another member's request.
> - Cancelling a request that is ready to collect leaves the item "Set aside".
> - A suspended member can still request items.
> - A member whose request is declined isn't told why, though the description says they are.

