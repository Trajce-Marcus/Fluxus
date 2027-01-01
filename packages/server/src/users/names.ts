// Who did it, by name (docs/ACTIVITY_HISTORY.md §4). An activity history entry
// holds its author as an id; this turns the ids into what a person is shown.

import { and, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AUTOMATION_AUTHOR, DEMO_USER } from '@fluxus/engine';
import type { DbOrTx } from '../db/client';
import { users } from '../db/schema';
import { normaliseEmail } from './types';

/** A visitor on a public page: the email they confirmed is their id, and
 *  `visitor` the one they have before that. */
const isVisitor = (author: string) => author === 'visitor' || author.includes('@');

/**
 * A name for each author, in one query. No entry for an author who is nobody:
 * none was saved, or sign-in was off. An organisation's own row gives the name,
 * and nothing of any other organisation's.
 *
 * A sign-in id is looked for in every organisation and then followed by email to
 * this one's row: until 2027-01-01 a first sign-in was written only in `default`,
 * and someone who has left will not sign in again to have it written here.
 */
export async function authorNames(
  db: DbOrTx,
  orgId: string,
  authors: Iterable<string | undefined>,
  /** What a visitor who never became a user is shown as. Their email only where
   *  the reader may see it. */
  visitorAs: 'word' | 'email' = 'word',
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const ids = new Set<string>();
  const emails = new Set<string>();
  for (const author of authors) {
    if (!author || author === DEMO_USER.id) continue;
    if (author === AUTOMATION_AUTHOR) names.set(author, 'Automation');
    else if (isVisitor(author)) {
      names.set(author, visitorAs === 'email' && author.includes('@') ? author : 'Visitor');
      if (author.includes('@')) emails.add(author);
    } else {
      names.set(author, 'Unknown user');
      ids.add(author);
    }
  }
  if (ids.size > 0) {
    const here = alias(users, 'here');
    const rows = await db
      .select({ id: users.authUserId, name: here.name })
      .from(users)
      .innerJoin(here, and(eq(here.email, users.email), eq(here.orgId, orgId)))
      .where(inArray(users.authUserId, [...ids]));
    for (const { id, name } of rows) names.set(id!, name?.trim() || 'Unnamed user');
  }
  if (emails.size > 0) {
    const rows = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(and(eq(users.orgId, orgId), inArray(users.email, [...emails].map(normaliseEmail))));
    const byEmail = new Map(rows.map((r) => [r.email, r.name?.trim() || 'Unnamed user']));
    for (const author of emails) {
      const name = byEmail.get(normaliseEmail(author));
      if (name) names.set(author, name);
    }
  }
  return names;
}
