import fs from 'node:fs';
const LIB = `'role_librarians' in context.user.roles`, MEM = `'role_members' in context.user.roles`;
const text = (key, label, extra = {}) => ({ key, label, description: '', type: 'text', ...extra });
const act = (id, name, description, o = {}) => ({ id, name, description, attributes: [], before_hook: null, after_hook: null, record_map: 'UPDATE', ...o });
const q = (ref, o = {}) => ({ attribute_ref: ref, ...o });
const wf = (id, name, description, ...a) => ({ id, name, description, activities: a.map((x) => ({ activity_ref: x })) });

const model = {
  attributes: [
    text('title', 'Title'), text('author', 'Author'), text('shelf', 'Shelf'),
    text('name', 'Name'), text('email', 'Email'), text('mobile', 'Mobile'),
    { key: 'item', label: 'Item', description: 'The item to borrow', type: 'reference', type_config: { field: 'rt_loans.item', datasource: `records.items.where(status <> 'Withdrawn').orderBy(title).select(id, title, author, status)`, display_field: 'title', columns: ['title', 'author', 'status'] } },
    text('member_note', 'Anything we should know?', { type_config: { multiline: true } }),
    text('decline_reason', 'Reason', { type_config: { multiline: true } }),
    { key: 'return_condition', label: 'Condition', description: 'How the item came back', type: 'list', type_config: { datasource: `['Good', 'Damaged']` } },
    text('repair_note', 'What was done', { type_config: { multiline: true } }),
    text('suspend_reason', 'Reason', { type_config: { multiline: true } }),
  ],
  functions: [
    { id: 'fn_late_fee', name: 'lateFee', description: 'The fee charged on a loan that comes back late: a flat $5.', body: ['function lateFee(loan) {', `  if date(loan.due_date) > now() {`, '    return 5', '  }', '  return 0', '}'] },
  ],
  activities: [
    act('act_add_items', 'Add item', 'A librarian adds an item to the collection. It can be borrowed straight away.', { record_map: 'CREATE', show_condition: LIB, attributes: [q('title', { required: true }), q('author'), q('shelf', { required: true })] }),
    act('act_edit_items', 'Edit item', 'Correct the details of an item.', { show_condition: LIB, attributes: [q('title', { required: true }), q('author'), q('shelf', { required: true })] }),
    act('act_repair_items', 'Record repair', 'A damaged item has been repaired and goes back on the shelf.', { show_condition: `context.record.status = 'In repair' and ${LIB}`, attributes: [q('repair_note', { required: true })], after_hook: `context.record.update({ status: 'Available' })` }),
    act('act_withdraw_items', 'Withdraw item', 'Take an item out of the collection for good. Only an item on the shelf can be withdrawn.', { show_condition: `context.record.status = 'Available' and ${LIB}`, after_hook: `context.record.update({ status: 'Withdrawn' })` }),

    act('act_join_members', 'Add member', 'A librarian signs up a new member at the desk.', { record_map: 'CREATE', show_condition: LIB, attributes: [q('name', { required: true }), q('email', { required: true }), q('mobile')], after_hook: ['context.record.update({ joined_on: now() })', `services.users.add({ email: context.record.email, name: context.record.name, roleIds: ['role_members'] })`, `services.notify.email({ to: context.record.email, subject: 'Welcome to the library', body: 'Sign in here to borrow: ' + services.users.signInLink() })`] }),
    act('act_edit_members', 'Edit member', 'Correct a member’s contact details.', { show_condition: LIB, attributes: [q('name', { required: true }), q('email', { required: true }), q('mobile')] }),
    act('act_suspend_members', 'Suspend member', 'Stop a member borrowing, usually over unpaid fees. A suspended member keeps what they already have but cannot borrow anything else until they are reinstated.', { show_condition: `context.record.status = 'Active' and ${LIB}`, attributes: [q('suspend_reason', { required: true })], after_hook: [`context.record.update({ status: 'Suspended' })`, `services.notify.email({ to: context.record.email, subject: 'Your membership is suspended', body: attributes.suspend_reason })`] }),
    act('act_reinstate_members', 'Reinstate member', 'Lift a suspension.', { show_condition: `context.record.status = 'Suspended' and ${LIB}`, after_hook: [`context.record.update({ status: 'Active' })`, `services.notify.email({ to: context.record.email, subject: 'Welcome back', body: 'You can borrow again.' })`] }),
    act('act_clear_fees_members', 'Take payment', 'The member has paid what they owe at the desk. The full amount is always paid at once.', { show_condition: `context.record.fees_owed > 0 and ${LIB}`, after_hook: `context.record.update({ fees_owed: 0 })` }),

    act('act_request_loans', 'Request item', 'A member asks for an item. A member may have any number of requests and loans at once; that is on purpose.', { record_map: 'CREATE', show_condition: MEM, attributes: [q('item', { required: true }), q('member_note')],
      before_hook: [`if records.members.where(email = context.user.email).count = 0 {`, `  fail('We could not find your membership. Please ask at the desk.')`, `}`],
      after_hook: [`let member = records.members.where(email = context.user.email).first`, `context.record.update({ member: member.id, requested_on: now() })`] }),
    act('act_approve_loans', 'Approve request', 'A librarian takes the item off the shelf, puts it behind the desk for the member and lets them know.', { show_condition: `context.record.status = 'Requested' and ${LIB}`, after_hook: [`context.record.update({ status: 'Ready' })`, `context.record.item.update({ status: 'Set aside' })`, `services.notify.email({ to: context.record.member.email, subject: 'Your item is ready', body: context.record.item.title + ' is waiting for you at the desk.' })`] }),
    act('act_decline_loans', 'Decline request', 'The library cannot lend the item. The member is told why.', { show_condition: `context.record.status = 'Requested' and ${LIB}`, attributes: [q('decline_reason', { required: true })], after_hook: `context.record.update({ status: 'Declined' })` }),
    act('act_cancel_loans', 'Cancel request', 'The member no longer wants the item. Possible until they collect it.', { show_condition: `context.record.status in ['Requested', 'Ready'] and ${MEM}`, after_hook: `context.record.update({ status: 'Cancelled' })` }),
    act('act_collect_loans', 'Hand over', 'The member collects the item at the desk. It is due back in three weeks.', { show_condition: `context.record.status = 'Ready' and ${LIB}`, after_hook: [`context.record.update({ status: 'On loan', due_date: now().addDays(21) })`, `context.record.item.update({ status: 'Out' })`] }),
    act('act_renew_loans', 'Renew loan', 'A member keeps their item for three more weeks. Allowed twice for each loan.', { show_condition: `context.record.status = 'On loan' and context.record.renewals < 2 and context.record.member.email = context.user.email`, after_hook: `context.record.update({ due_date: date(context.record.due_date).addDays(21), renewals: context.record.renewals + 1 })` }),
    act('act_return_loans', 'Return item', 'The item is back at the desk. A late return is charged a fee, and a damaged item is kept off the shelf until it is repaired.', { show_condition: `context.record.status = 'On loan' and ${LIB}`, attributes: [q('return_condition', { required: true })], after_hook: [
      `let fee = lateFee(context.record)`, `context.record.update({ status: 'Returned', returned_on: now(), fee: fee })`,
      `context.record.member.update({ fees_owed: context.record.member.fees_owed + fee })`,
      `context.record.item.update({ status: iif(attributes.return_condition = 'Damaged', 'Damaged', 'Available') })`] }),
    act('act_lose_loans', 'Mark as lost', 'The member has lost the item. The loan and the item are closed for good; if the item turns up, a librarian adds it again as a new one. That is on purpose.', { show_condition: `context.record.status = 'On loan' and ${LIB}`, after_hook: [`context.record.update({ status: 'Lost' })`, `context.record.item.update({ status: 'Withdrawn' })`] }),
    act('act_list_my_loans', 'My loans', 'The signed-in member’s own requests and loans, newest first.', { record_map: 'GET', show_condition: MEM, returns: `records.loans.where(member.email = context.user.email).orderBy(requested_on desc).top(100).select(id, title: item.title, status, due_date, fee)` }),
    act('act_list_desk_loans', 'Loans at the desk', 'Everything not finished, for the desk.', { record_map: 'GET', show_condition: LIB, returns: `records.loans.where(status in ['Requested', 'Ready', 'On loan']).orderBy(requested_on).top(500).select(id, title: item.title, member: member.name, status, due_date)` }),
  ],
  recordTypes: [
    { id: 'rt_items', name: 'Items', description: 'The things the library lends: books, games, films.', workflow_ref: 'wf_items', access: { read: ['role_librarians', 'role_members'] }, custom_fields: [
      { key: 'title', type: 'text', required: true }, { key: 'author', type: 'text' }, { key: 'shelf', type: 'text' }, { key: 'status', type: 'text', default: 'Available' }] },
    { id: 'rt_members', name: 'Members', description: 'People who may borrow.', workflow_ref: 'wf_members', access: { read: ['role_librarians'] }, custom_fields: [
      { key: 'name', type: 'text', required: true }, { key: 'email', type: 'text', required: true, unique: true }, { key: 'mobile', type: 'text' }, { key: 'status', type: 'text', default: 'Active' }, { key: 'joined_on', type: 'date' }, { key: 'fees_owed', type: 'decimal', default: '0' }] },
    { id: 'rt_loans', name: 'Loans', description: 'One member borrowing one item, from the request to the return.', workflow_ref: 'wf_loans', access: { read: ['role_librarians', 'role_members'] }, custom_fields: [
      { key: 'item', type: 'fk_ref', fk_record_type: 'rt_items', fk_display_field: 'title' }, { key: 'member', type: 'fk_ref', fk_record_type: 'rt_members', fk_display_field: 'name' }, { key: 'member_note', type: 'text' },
      { key: 'status', type: 'text', default: 'Requested' }, { key: 'requested_on', type: 'datetime' }, { key: 'due_date', type: 'datetime' }, { key: 'returned_on', type: 'datetime' }, { key: 'renewals', type: 'int' }, { key: 'fee', type: 'decimal' }] },
  ],
  workflows: [
    wf('wf_items', 'Items', 'An item’s life in the collection.', 'act_add_items', 'act_edit_items', 'act_repair_items', 'act_withdraw_items'),
    wf('wf_members', 'Members', 'Joining, suspending and paying.', 'act_join_members', 'act_edit_members', 'act_suspend_members', 'act_reinstate_members', 'act_clear_fees_members'),
    wf('wf_loans', 'Loans', 'Members ask for items online, a librarian sets them aside, and they are collected and returned at the desk.', 'act_request_loans', 'act_approve_loans', 'act_decline_loans', 'act_cancel_loans', 'act_collect_loans', 'act_renew_loans', 'act_return_loans', 'act_lose_loans', 'act_list_my_loans', 'act_list_desk_loans'),
    wf('wf_app_desk', 'Desk', 'The activity list of the Desk app.', ...['act_add_items', 'act_edit_items', 'act_repair_items', 'act_withdraw_items', 'act_join_members', 'act_edit_members', 'act_suspend_members', 'act_reinstate_members', 'act_clear_fees_members', 'act_approve_loans', 'act_decline_loans', 'act_collect_loans', 'act_return_loans', 'act_lose_loans', 'act_list_desk_loans']),
    wf('wf_app_my_library', 'My library', 'The activity list of the My library app.', 'act_request_loans', 'act_cancel_loans', 'act_renew_loans', 'act_list_my_loans'),
  ],
  access: { roles: [{ id: 'role_librarians', name: 'Librarians', description: 'Run the desk.' }, { id: 'role_members', name: 'Members', description: 'Borrow items and use the My library app.' }] },
};
const apps = [
  { name: 'Desk', page: 'pages/desk', activity_list: 'wf_app_desk', roles: ['role_librarians'] },
  { name: 'My library', page: 'pages/my-library', activity_list: 'wf_app_my_library', roles: ['role_members'] },
];
fs.writeFileSync(new URL('./model.json', import.meta.url), JSON.stringify(model, null, 1));
fs.writeFileSync(new URL('./model-with-apps.json', import.meta.url), JSON.stringify({ apps, model }, null, 1));
