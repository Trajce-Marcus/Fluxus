// @fluxus/client — how a browser host talks to @fluxus/server (backend
// stage 2). One connect call fetches the scope's config (+ page definitions)
// and no records; the host fetches the records it shows into the engine's
// MemoryAdapter, so every UI read and FluxScript expression keeps evaluating
// synchronously against a local snapshot of what is held. Every mutation is an
// `activities.run` round trip followed by a re-fetch of what is held. The
// adapter identity never changes — hosts wire their engine and subscriptions
// to it once and refresh flows through Store.subscribe.

import { createTRPCClient, httpBatchLink, httpBatchStreamLink, splitLink, TRPCClientError, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { MemoryAdapter, PUBLIC_ROLE } from '@fluxus/engine';
import type {
  ActivityHistoryEntry,
  ActivityOption,
  ActivityRawDef,
  AttributeDef,
  ClientSolutionModel,
  FunctionDef,
  ItemChange,
  TemplateDef,
  QueryActivityResult,
  ActivityHistoryAnswer,
  ActivityValues,
  RecordInstance,
  ReferenceLabel,
  RecordTypeDef,
  RoleDef,
  RunActivityResult,
  SolutionModel,
  WorkflowRawDef,
} from '@fluxus/engine';
import type { AppRouter, MessageRow, OperationMessageRow, ScriptQueryResult } from '@fluxus/server';
import { runUpload, type Descriptor, type PresignRequest, type Presigned, type UploadService } from './upload';
import { DEFAULT_URL } from './url';
import { BrowserPerf, perfLink, type PageOpenHandle } from './perf';
import { AssistantChat } from './assistantChat';

export type {
  Descriptor,
  FileDescriptor,
  PhotoDescriptor,
  PresignRequest,
  Presigned,
  UploadService,
  Exif,
} from './upload';
export { sha256Hex, readExif, dmsToDecimal, runUpload } from './upload';
export type { MessageRow, OperationMessageRow, ScriptQueryResult } from '@fluxus/server';
export type { PageOpenHandle } from './perf';
export { AssistantChat } from './assistantChat';
export type { AssistantAbout, AssistantProgress, AssistantSendOptions, AssistantTurn } from './assistantChat';
export type { AssistantProposal, AssistantReview } from '@fluxus/server';
export { createHostAuth, PASSWORD_MAX, PASSWORD_MIN } from './auth';
export type { AuthAnswer, AuthSession, HostAuth } from './auth';
export { DEFAULT_URL } from './url';

// One BrowserPerf per client, kept beside it rather than on it so the client's
// inferred type stays the plain tRPC one every class here already depends on.
const perfOf = new WeakMap<object, BrowserPerf>();

/** A visitor's session, as kept for the tab: its token, and the email its code
 *  went to (PUBLIC_ACCESS §2). */
export interface VisitorSession { token: string; email: string }

/** An address as the server compares it (its `normaliseEmail`). */
const asEmail = (email: string) => email.trim().toLowerCase();

/** What a visitor's calls carry (PUBLIC_ACCESS §7.4). */
interface VisitorAccess {
  /** What every call sends. */
  token: string | null;
  /** Opened from a magic link: the session about the link's record. */
  link: string | null;
  /** Told when the server says the link's session has ended. */
  onLinkEnded: ((call: 'query' | 'mutation') => void) | null;
}

/** Notices the server saying a magic link's session has ended (its
 *  `SESSION_ENDED`), whichever call it was said to. */
function linkEndedLink(access: VisitorAccess): TRPCLink<AppRouter> {
  return () => ({ op, next }) => observable((observer) => {
    const sub = next(op).subscribe({
      next: (value) => observer.next(value),
      error: (err) => {
        const code = (err as { data?: { code?: string } }).data?.code;
        if (access.link !== null && access.token === access.link && op.type !== 'subscription'
          && code === 'UNAUTHORIZED' && /session has ended/i.test(err.message)) access.onLinkEnded?.(op.type);
        observer.error(err);
      },
      complete: () => observer.complete(),
    });
    return () => sub.unsubscribe();
  });
}

function createTrpc(url: string, getToken?: () => Promise<string | null>, access?: VisitorAccess) {
  const perf = new BrowserPerf();
  const authorization = async (): Promise<Record<string, string>> => {
    const token = await getToken?.();
    return token ? { authorization: `Bearer ${token}` } : {};
  };
  // Bearer JWT on every call (RBAC_DESIGN §0.1) — resolved per request
  // because session tokens are short-lived. No token → no header; the
  // unconfigured server ignores it, the configured one rejects.
  //
  // The trace rides along (PERFORMANCE_LOGGING.md §5): one header per
  // HTTP request, taken from the first call in the batch that carries
  // one — a batch comes from one page, and the server's spans for every
  // procedure in it hang under that call.
  const headers = async ({ opList }: { opList: readonly { context?: Record<string, unknown> }[] }): Promise<Record<string, string>> => {
    // A visitor's session token (PUBLIC_ACCESS §7.1), once it has one.
    const trace = opList.map((o) => o.context?.fluxusTrace).find((t): t is string => typeof t === 'string');
    return {
      ...(await authorization()),
      ...(access?.token ? { 'x-fluxus-access': access.token } : {}),
      ...(trace ? { 'x-fluxus-trace': trace } : {}),
    };
  };
  const client = createTRPCClient<AppRouter>({
    links: [
      perfLink(perf),
      ...(access ? [linkEndedLink(access)] : []),
      splitLink({
        // The assistant takes minutes to answer, so its calls go alone: in a
        // batch, everything asked for at the same moment would wait for it.
        condition: (op) => op.path.startsWith('assistant.'),
        // Streamed, to show the answer as it is written.
        true: httpBatchStreamLink({ url, headers: authorization, maxItems: 1 }),
        false: splitLink({
          // A page's activity history goes alone as well (docs/ACTIVITY_HISTORY.md
          // §5): a batch shares one address line, and the preview's expression
          // could fill it.
          condition: (op) => op.path === 'page.activityHistory',
          true: httpBatchLink({ url, headers, maxItems: 1 }),
          false: httpBatchLink({ url, headers }),
        }),
      }),
    ],
  });
  perf.setSender((spans) => client.perf.record.mutate({ spans }));
  perfOf.set(client, perf);
  return client;
}
type Trpc = ReturnType<typeof createTrpc>;

/** A record read by id: the record, what it points at, and what it points at that may not be read. */
type RecordRead = RecordInstance & {
  references: RecordInstance[];
  withheld: string[];
  /** Names of its entries' authors, by the id each entry holds (docs/ACTIVITY_HISTORY.md §7). */
  people: Record<string, string>;
};

/** The record of a read by id, without what came beside it. */
const recordOf = ({ references: _references, withheld: _withheld, people: _people, ...record }: RecordRead): RecordInstance => record;

/** What a page's `ActivityHistory` component asks for (docs/ACTIVITY_HISTORY.md §5). */
export interface ActivityHistoryRequest {
  recordId: string;
  /** Where the component sits on the page. */
  slotId: string;
  /** Its `activities` expression as the page editor holds it; the Runtime has none. */
  expression?: string;
  /** Activities the person turned off. */
  off?: string[];
  search?: string;
  /** The last entry already shown. */
  before?: string;
}

/** Narrows a list to the rows whose reference field `fieldKey` holds `value` (`records.list`). */
export interface ListFilter { fieldKey: string; value: string }

/** The server refused this caller (FORBIDDEN): they are signed in, and may not. */
export const isRefused = (err: unknown): err is Error => err instanceof TRPCClientError && err.data?.code === 'FORBIDDEN';

/** The server answered that a record does not exist, or that this caller may not read it. */
const isGoneOrDenied = (err: unknown) =>
  err instanceof TRPCClientError && (err.data?.code === 'NOT_FOUND' || err.data?.code === 'FORBIDDEN');

const listKey = (typeId: string, filter?: ListFilter) =>
  `${typeId}\u0000${filter?.fieldKey ?? ''}\u0000${filter?.value ?? ''}`;

/** Ask the server what is switched on for this operation (PERFORMANCE_LOGGING.md
 *  §6) and tell the client's collector. Never throws. */
async function learnPerfSwitches(trpc: Trpc, operationId: string): Promise<void> {
  try {
    const { effective } = await trpc.perf.settings.query({ operationId });
    perfOf.get(trpc)?.configure(operationId, effective.enabled && effective.browser);
  } catch {
    perfOf.get(trpc)?.configure(operationId, false);
  }
}

export interface ConnectOptions {
  /** tRPC endpoint, e.g. http://localhost:8787/trpc (the dev server default). */
  url?: string;
  /**
   * The operation to run. connect() resolves it to its linked solution: config
   * + pages load by solutionId, records (fetched as needed) by operationId.
   */
  operationId?: string;
  /**
   * Which page set to snapshot (CONSOLE_RUNTIME_SPEC §3): `published` (Runtime —
   * latest version per path) or `draft` (Console — editable rows). Default
   * `draft` (the page builder's preview posture).
   */
  pages?: 'draft' | 'published';
  /**
   * Session-token supplier — typically HostAuth.getToken. Called per request
   * (tokens expire in minutes); omit when auth is unconfigured.
   */
  getToken?: () => Promise<string | null>;
}

/** The demo bundle keeps one id as both its operation and its solution. */
export const DEFAULT_OPERATION = 'demo/sdm';

/**
 * The operation's app menu (APPS_AND_INSTANCES §2.5): a **leaf** points at one
 * of the operation's apps, a **group** holds leaves, one level deep. No roles:
 * the server builds each caller's menu (`apps.user`) from the apps they may
 * run, and a leaf shows its app's name.
 */
export type MenuItem = MenuLeaf | MenuGroup;
export interface MenuLeaf { id: string; appId: string }
export interface MenuGroup { id: string; label: string; items: MenuLeaf[] }
export const isMenuGroup = (item: MenuItem): item is MenuGroup => 'items' in item;

/** An app the caller may run, as the Runtime receives it (`apps.user`). */
export interface UserApp {
  id: string;
  label: string;
  /** The published page it is made from. */
  pageId: string;
  /** What it needs set for this operation: JSON, as text. */
  definition: string;
}
export interface OperationRow {
  id: string;
  orgId: string;
  /** Binding and permanent — an operation is never re-pointed at another
   *  solution (ruled 2026-07-27). There is deliberately no write path. */
  solutionId: string;
  name: string;
  /** The zone its dates are in, an IANA name (OPERATION_TIME_ZONE §2.1). Set
   *  when it is created; nothing changes it yet. */
  timeZone: string;
  // Its app menu is not sent with it (APPS_AND_INSTANCES §2.3): the Runtime
  // gets each caller's from `apps.user`, the Console from `apps.list`.
}

/**
 * One app in an operation's apps list (APPS_AND_INSTANCES §2.4): a record of
 * the platform's `rt_sys_apps`, made from one published page, with its own
 * name, who may run it, and what it needs set for this operation.
 */
export interface App {
  id: string;
  /** The published page it is made from — its path, which is its id. */
  pageId: string;
  label: string;
  roleIds: string[];
  /** JSON, as text. */
  definition: string;
  /** Expired is final; the app stays listed, read-only (APPS_AND_INSTANCES §3.2). */
  status: 'active' | 'expired';
}

/** What adding or changing an app sends: no `id` adds one. */
export interface AppInput {
  id?: string;
  pageId: string;
  label: string;
  roleIds: string[];
  definition: string;
}

/** The org's profile — Console's Organisation → Settings surface (M14).
 *  `createdAt` is the registration date; `plan` is the subscribed tier. */
export interface OrgProfile {
  id: string;
  name: string;
  /** The root of authority, and the org's contact address — `contactEmail` was
   *  dropped in migration 0018 (the two were born identical and nothing read the
   *  contact). **Read-only here**: changing it is ownership transfer, which is
   *  not org-admin work and is not built. */
  ownerEmail: string | null;
  plan: string;
  status: string;
  createdAt: string | null;
}

/** A person in the organisation (USERS.md §2) — identity, and nothing else.
 *  There is no level here: being one of these grants nothing at all, and every
 *  capability is a separate grant. `authUserId` is null until their first
 *  sign-in binds it, which is what flips `status` 'invited' → 'active'. */
export interface User {
  email: string;
  name: string | null;
  authUserId: string | null;
  status: UserStatus;
  /** When the relationship ended; null unless `status` is 'expired'. */
  expiredAt: string | null;
}

/** `suspended` is a reversible pause that keeps every grant; `expired` is the
 *  terminal state and drops them all. **Neither deletes the row** — record
 *  history names its author by auth id, and the person's row is the only thing
 *  that can turn that id back into a name. */
export type UserStatus = 'invited' | 'active' | 'suspended' | 'expired';

/** A grant row, at every tier: the row IS the appointment, so it carries the
 *  person and nothing more. */
export interface Grant {
  email: string;
}

/** What `me` answers. `opAdmin` is false when no operation was named — it is
 *  not a question about no operation in particular. */
export interface Me {
  id: string;
  name: string;
  email?: string | null;
  roles: string[];
  authConfigured: boolean;
  /** The root of authority — appoints org admins, and nothing else by itself.
   *  Registration also makes the owner an org admin (an ordinary, removable
   *  row), which `orgAdmin` reports. */
  orgOwner: boolean;
  orgAdmin: boolean;
  opAdmin: boolean;
  /** May use the Console at all: owner, org admin, or sol admin of any
   *  solution. Derived, never a stored flag — a bit could contradict the
   *  grants it summarises. */
  console: boolean;
}

/** Who builds a solution, joined across the org — the Organisation → Users
 *  *Sol admins* tab, which is where the appointments are made. */
export interface SolAdminRow {
  solutionId: string;
  email: string;
}

/** Who administers an operation, joined across a solution's operations — the
 *  Solution → Users *Op admins* tab. */
export interface OpAdminRow {
  operationId: string;
  email: string;
}

/**
 * The Console-plane client (CONSOLE_RUNTIME_SPEC §8): the cross-operation
 * admin surface the page builder drives — solutions/operations CRUD and (as
 * later milestones land) publish, versions, and governance. Distinct from
 * FluxusClient, which binds to a single operation's data snapshot. Both share
 * the bearer-token transport.
 */
export class ConsoleClient {
  private constructor(private readonly trpc: Trpc, private readonly orgId: string | undefined) {}

  /**
   * `orgId` is the org this Console session is working in — the host reads it
   * from the URL (`/o/<orgId>/…`) and passes it once here, rather than
   * threading it through every call site. Omitted ⇒ the server's default org,
   * which is what a single-org deployment and the demo posture want.
   */
  static create(options: { url?: string; orgId?: string; getToken?: () => Promise<string | null> } = {}): ConsoleClient {
    return new ConsoleClient(createTrpc(options.url ?? DEFAULT_URL, options.getToken), options.orgId);
  }

  /** The session's org, or undefined when the server's default is in force. */
  get org(): string | undefined {
    return this.orgId;
  }

  /** Per-call override wins; otherwise the session's org; otherwise nothing,
   *  and the server fills in its default. */
  private scoped(orgId?: string): { orgId: string } | Record<string, never> {
    const id = orgId ?? this.orgId;
    return id ? { orgId: id } : {};
  }

  // The org tier (M14): Console's Organisation → Settings surface. Reads and
  // profile edits only — registering an org is the platform plane's
  // (`PlatformClient`), and plan/status are ours to set, not the org's.
  getOrg(orgId?: string): Promise<OrgProfile> {
    return this.trpc.orgs.get.query(this.scoped(orgId)) as Promise<OrgProfile>;
  }
  /** The name, and nothing else — see `OrgProfile.ownerEmail`. */
  putOrgProfile(input: { orgId?: string; name: string }): Promise<{ ok: true }> {
    return this.trpc.orgs.putProfile.mutate({ ...input, ...this.scoped(input.orgId) });
  }

  listSolutions(): Promise<{ id: string; name: string; origin: string }[]> {
    return this.trpc.solutions.list.query(this.scoped());
  }
  /** The server makes its id and answers it. */
  createSolution(input: { name: string }): Promise<{ id: string }> {
    return this.trpc.solutions.create.mutate({ ...input, ...this.scoped() });
  }
  /** Edit a solution's profile — name only; the id is permanent. */
  updateSolution(input: { solutionId: string; name: string }): Promise<{ ok: true }> {
    return this.trpc.solutions.update.mutate(input);
  }
  /** Delete a solution and everything under it. The server side is a TODO —
   *  this currently fails with NOT_IMPLEMENTED and destroys nothing. */
  deleteSolution(solutionId: string): Promise<{ ok: true }> {
    return this.trpc.solutions.delete.mutate({ solutionId });
  }
  listOperations(): Promise<OperationRow[]> {
    return this.trpc.operations.list.query() as Promise<OperationRow[]>;
  }
  getOperation(operationId: string): Promise<OperationRow> {
    return this.trpc.operations.get.query({ operationId }) as Promise<OperationRow>;
  }
  /** The server makes its id and answers it. */
  createOperation(input: { solutionId: string; name: string; timeZone: string }): Promise<{ id: string }> {
    return this.trpc.operations.create.mutate(input);
  }
  putOperationMenu(operationId: string, menu: MenuItem[]): Promise<{ ok: true }> {
    return this.trpc.operations.putMenu.mutate({ operationId, menu });
  }
  /** The solution's stored config artifact (opaque here) — MenuAdmin reads
   *  `default_menu` off it to show what an operation inherits (M10). */
  getSolutionModel(solutionId: string): Promise<unknown> {
    return this.trpc.model.get.query({ solutionId });
  }

  // Governance (RBAC stage 1): user roles per operation, sol users per
  // solution. All admin-gated server-side.
  operationRoles(operationId: string): Promise<{ id: string; name: string }[]> {
    return this.trpc.userRoles.roles.query({ operationId });
  }
  /** Who holds which roles in an operation. Keyed on **email** (2026-08-02), so
   *  roles can be granted to an invited user who has never signed in. */
  listUserRoles(operationId: string): Promise<{ email: string; roleIds: string[] }[]> {
    return this.trpc.userRoles.list.query({ operationId });
  }
  putUserRoles(operationId: string, email: string, roleIds: string[]): Promise<{ ok: true }> {
    return this.trpc.userRoles.put.mutate({ operationId, email, roleIds });
  }
  /** Who the caller is and what they may do. Omit `operationId` for the
   *  org-level answer — the Organisation → Users screen has no operation in
   *  hand, and asking through an arbitrary one would make org administration
   *  depend on op membership. Cosmetic: every call is re-checked server-side. */
  me(operationId?: string): Promise<Me> {
    // With an operation the server reads the org off it; without one the answer
    // is about THIS session's org, so it has to be named or `orgAdmin` would
    // report on the default org instead.
    return this.trpc.me.query(operationId ? { operationId } : this.scoped());
  }

  // ── Users, admins and roles (USERS.md) ──────────────────────────────────────
  // One population of people, then grants. Each method below belongs to exactly
  // one list, and each list is governed by one tier — read them together and the
  // model reads back out: the owner appoints org admins, org admins appoint sol
  // and op admins, op admins staff their operation and assign its roles.
  //
  // Every call is re-checked server-side. `me().orgOwner`/`.orgAdmin`/`.opAdmin`
  // are for deciding what to RENDER, never for deciding what is allowed.

  /** The organisation's people. Org-admin gated: an op admin cannot browse it,
   *  which is why `addOpUser` validates an address against it for them. */
  listUsers(orgId?: string): Promise<User[]> {
    return this.trpc.users.list.query(this.scoped(orgId));
  }
  /** Invite someone into the organisation — the only way in, and it grants
   *  nothing anywhere. Pass `operationId` when the caller is an op admin: they
   *  have no org-wide standing, so the server checks the operation they name. */
  inviteUser(input: { email: string; name?: string | null; operationId?: string; orgId?: string }): Promise<{ ok: true }> {
    return this.trpc.users.invite.mutate({ ...input, ...this.scoped(input.orgId) });
  }
  /** Suspend and reinstate — the reversible pause. Grants survive, entry stops,
   *  and the person is no admin anywhere while it lasts. `expired` is not
   *  settable here; it drops grants, so it has its own call. */
  setUserStatus(email: string, status: Exclude<UserStatus, 'expired'>, orgId?: string): Promise<{ ok: true }> {
    return this.trpc.users.setStatus.mutate({ email, status, ...this.scoped(orgId) });
  }
  /** End the relationship: drops every grant at every tier and stamps
   *  `expiredAt`, but keeps the person, so their record history stays
   *  attributable. There is no hard delete. */
  expireUser(email: string, orgId?: string): Promise<{ ok: true }> {
    return this.trpc.users.expire.mutate({ email, ...this.scoped(orgId) });
  }
  /** Bring an expired person back — as a plain member with **no grants**.
   *  Expiry kept nothing to restore, so they are appointed again from scratch. */
  unexpireUser(email: string, orgId?: string): Promise<{ ok: true }> {
    return this.trpc.users.unexpire.mutate({ email, ...this.scoped(orgId) });
  }

  /** Who administers the organisation. Visible to any org admin, **appointed by
   *  the owner alone** — no tier appoints its own tier. */
  listOrgAdmins(orgId?: string): Promise<Grant[]> {
    return this.trpc.orgAdmins.list.query(this.scoped(orgId));
  }
  orgOwner(orgId?: string): Promise<{ email: string | null }> {
    return this.trpc.orgAdmins.owner.query(this.scoped(orgId));
  }
  appointOrgAdmin(email: string, orgId?: string): Promise<{ ok: true }> {
    return this.trpc.orgAdmins.appoint.mutate({ email, ...this.scoped(orgId) });
  }
  removeOrgAdmin(email: string, orgId?: string): Promise<{ ok: true }> {
    return this.trpc.orgAdmins.remove.mutate({ email, ...this.scoped(orgId) });
  }

  /** Who builds a solution. One grade — you build it or you do not. Org-admin
   *  gated on every call, including the read: the design plane governs no
   *  people, and these rows carry real identities. */
  listSolAdmins(solutionId: string): Promise<Grant[]> {
    return this.trpc.solAdmins.list.query({ solutionId });
  }
  /** Every solution's admins at once — the organisation's *Sol admins* tab. */
  listSolAdminsByOrg(orgId?: string): Promise<SolAdminRow[]> {
    return this.trpc.solAdmins.listByOrg.query(this.scoped(orgId));
  }
  appointSolAdmin(solutionId: string, email: string): Promise<{ ok: true }> {
    return this.trpc.solAdmins.appoint.mutate({ solutionId, email });
  }
  removeSolAdmin(solutionId: string, email: string): Promise<{ ok: true }> {
    return this.trpc.solAdmins.remove.mutate({ solutionId, email });
  }

  /** Who runs an operation. Appointed by an **org admin**, never by another op
   *  admin. An admin row implies entry — no separate op-user row is needed. */
  listOpAdmins(operationId: string): Promise<Grant[]> {
    return this.trpc.opAdmins.list.query({ operationId });
  }
  /** The op admins of every operation running one solution — the solution's
   *  *Op admins* tab. */
  listOpAdminsBySolution(solutionId: string): Promise<OpAdminRow[]> {
    return this.trpc.opAdmins.listBySolution.query({ solutionId });
  }
  appointOpAdmin(operationId: string, email: string): Promise<{ ok: true }> {
    return this.trpc.opAdmins.appoint.mutate({ operationId, email });
  }
  removeOpAdmin(operationId: string, email: string): Promise<{ ok: true }> {
    return this.trpc.opAdmins.remove.mutate({ operationId, email });
  }

  /** Who may enter an operation — the op admin's list. */
  listOpUsers(operationId: string): Promise<(Grant & { name: string | null })[]> {
    return this.trpc.opUsers.list.query({ operationId });
  }
  /** Refuses an address that is not in the organisation: the pool is the only
   *  way in, so this list can never be the wider set. */
  addOpUser(operationId: string, email: string): Promise<{ ok: true }> {
    return this.trpc.opUsers.add.mutate({ operationId, email });
  }
  removeOpUser(operationId: string, email: string): Promise<{ ok: true }> {
    return this.trpc.opUsers.remove.mutate({ operationId, email });
  }

  // Page publishing (M3): snapshot the current draft as a new version; list the
  // history; fetch a version's def (the rollback source — republish it).
  publishPage(solutionId: string, path: string, readme: string): Promise<{ version: number }> {
    return this.trpc.pages.publish.mutate({ solutionId, path, readme });
  }
  listPublishedPaths(solutionId: string): Promise<string[]> {
    return this.trpc.pages.publishedPaths.query({ solutionId });
  }
  /** A new app's starting values from its page's latest published version:
   *  the example definition (or null) and the default roles. */
  pageAppDefaults(solutionId: string, path: string): Promise<{ definition: string | null; roleIds: string[] }> {
    return this.trpc.pages.appDefaults.query({ solutionId, path });
  }
  listPageVersions(solutionId: string, path: string): Promise<{ version: number; readme: string; publishedBy: string; publishedAt: string }[]> {
    return this.trpc.pages.versions.query({ solutionId, path }) as Promise<{ version: number; readme: string; publishedBy: string; publishedAt: string }[]>;
  }
  getPageVersion(solutionId: string, path: string, version: number): Promise<{ def: unknown }> {
    return this.trpc.pages.getVersion.query({ solutionId, path, version }) as Promise<{ def: unknown }>;
  }
  rollbackPage(solutionId: string, path: string, version: number): Promise<{ version: number }> {
    return this.trpc.pages.rollback.mutate({ solutionId, path, version });
  }

  // An operation's apps list and its menu (APPS_AND_INSTANCES §2.5–§2.6) —
  // its admins only. The menu is saved with `putOperationMenu`.
  listApps(operationId: string): Promise<{ apps: App[]; menu: MenuItem[] }> {
    return this.trpc.apps.list.query({ operationId }) as Promise<{ apps: App[]; menu: MenuItem[] }>;
  }
  /**
   * Every message of an operation, problems first, then newest — at most 200
   * (EMAIL_SERVICE Part 4). Its admins only.
   */
  listMessages(operationId: string): Promise<OperationMessageRow[]> {
    return this.trpc.messages.list.query({ operationId });
  }
  /** One app with its history, for the dialog that edits it. */
  getApp(operationId: string, appId: string): Promise<App & { activityHistory: ActivityHistoryEntry[] }> {
    return this.trpc.apps.get.query({ operationId, appId }) as Promise<App & { activityHistory: ActivityHistoryEntry[] }>;
  }
  /** Add an app (no `id`) or change one; every change leaves a history entry. */
  putApp(operationId: string, app: AppInput): Promise<{ id: string }> {
    return this.trpc.apps.put.mutate({ operationId, ...app });
  }
  /** Expire an app: final, and nothing is deleted. */
  expireApp(operationId: string, appId: string): Promise<{ ok: true }> {
    return this.trpc.apps.expire.mutate({ operationId, appId });
  }
}

/** An org as the platform plane sees it — the same row `getOrg` returns, but
 *  listed across orgs rather than read within one. */
export interface PlatformOrg extends OrgProfile {}

/**
 * The platform-plane client — `@fluxus/platform`'s door (ruled 2026-08-03).
 * Deliberately its own class rather than methods on ConsoleClient: this is the
 * one client that is NOT scoped to an org, and the tier that may use it is a
 * different tier. Keeping them apart means no Console screen can reach a
 * cross-org call by accident.
 *
 * Bare bones by intent: list orgs, register one. Usage and billing land here
 * eventually, but usage should fall out of the log rather than a counter table,
 * so neither is invented ahead of the need.
 */
export class PlatformClient {
  private constructor(private readonly trpc: Trpc) {}

  static create(options: { url?: string; getToken?: () => Promise<string | null> } = {}): PlatformClient {
    return new PlatformClient(createTrpc(options.url ?? DEFAULT_URL, options.getToken));
  }

  listOrgs(): Promise<PlatformOrg[]> {
    return this.trpc.platform.listOrgs.query() as Promise<PlatformOrg[]>;
  }

  /**
   * Register an org and its owner — one act, because an org whose first admin
   * is a second step is an org nobody can enter. The owner becomes its org
   * admin (status `invited`) and is told out of band: nothing is emailed, as
   * there is no mail sender yet.
   *
   * `id` is a URL slug because it IS the URL — both apps read their org from
   * `/o/<orgId>/…`.
   */
  registerOrg(input: { id: string; name: string; ownerEmail: string; ownerName?: string | null }): Promise<{ ok: true }> {
    return this.trpc.platform.registerOrg.mutate(input);
  }

  /** Every operation, for the Switches panel — each can override the platform's. */
  listOperations(): Promise<OperationRow[]> {
    return this.trpc.operations.list.query() as Promise<OperationRow[]>;
  }

  // Performance logging (docs/PERFORMANCE_LOGGING.md §8) — the dashboard's
  // three calls. Platform admins only, server-side.

  /** The platform-wide switches and every operation's override, raw — what the
   *  Switches panel edits. */
  async perfSwitches(): Promise<PerfSwitches> {
    const r = await this.trpc.perf.settings.query();
    // The raw rows come back to platform admins only; anyone else gets the
    // resolved answer, which is no use to an editor.
    if (!('platform' in r)) throw new Error('The switches are for platform admins');
    return { platform: r.platform, operations: r.operations };
  }
  /** Change only the switches named. `scope` is `'platform'` or an operation id. */
  setPerfSwitches(input: { scope: string; enabled?: SwitchValue; server?: SwitchValue; browser?: SwitchValue; dbCounts?: SwitchValue }): Promise<{ ok: true }> {
    return this.trpc.perf.setSettings.mutate(input);
  }
  /** The dashboard's panels for a time range. */
  perfReport(range: PerfRange): Promise<PerfReport> {
    return this.trpc.perf.report.query({ range }) as Promise<PerfReport>;
  }
  /** One trace's spans, for the drill-in from a slow action. */
  async perfTrace(traceId: string, range: PerfRange = '7d'): Promise<PerfSpan[]> {
    const r = (await this.trpc.perf.report.query({ range, traceId })) as { traceSpans?: PerfSpan[] };
    return r.traceSpans ?? [];
  }
}

export type SwitchValue = 'on' | 'off' | 'follow';
export type PerfRange = '1h' | '24h' | '7d';
/** One scope's switches — 'platform', or an operation id. The platform row's
 *  are on/off only. */
export interface PerfSwitchRow {
  scope: string;
  enabled: SwitchValue;
  server: SwitchValue;
  browser: SwitchValue;
  dbCounts: SwitchValue;
}
export interface PerfSwitches {
  platform: PerfSwitchRow;
  /** Only operations with an override — any other follows the platform. */
  operations: PerfSwitchRow[];
}
export interface PerfSpan {
  spanId: string;
  parentId: string | null;
  side: 'server' | 'browser';
  kind: string;
  name: string;
  startedAt: string;
  durationMs: number;
  outcome: 'ok' | 'refused' | 'error';
  message: string | null;
  counts: Record<string, number> | null;
}
export interface PerfReport {
  slowest: { kind: string; name: string; count: number; medianMs: number; p95Ms: number; maxMs: number }[];
  pageOpens: { name: string; count: number; medianMs: number; p95Ms: number }[];
  dbWakeups: { count: number; medianMs: number; maxMs: number } | null;
  recentSlowTraces: { traceId: string; startedAt: string; durationMs: number }[];
}

/**
 * The org this browser session is working in, read from `/o/<orgId>/…`
 * (ruled 2026-08-03 — Neon's shape). The URL is the only place org identity
 * lives client-side: no picker, no localStorage, so a link is a complete
 * address and two orgs can be open in two tabs without fighting.
 *
 * Absent ⇒ undefined, and the server's default org applies — which is what a
 * single-org deployment and every existing dev URL want.
 */
export function orgFromPath(pathname: string = window.location.pathname): string | undefined {
  const m = /^\/o\/([a-z0-9][a-z0-9-]*)(\/|$)/.exec(pathname);
  return m?.[1];
}

export interface RunInput {
  activityId: string;
  /** The record type the run is about (APPS_AND_INSTANCES §2.3): the anchor
   *  record's, or the type a CREATE makes. Required through an app. */
  typeId?: string;
  /** Anchor record id — omit for CREATE activities. */
  recordId?: string;
  /**
   * Attribute payload. Scalars are strings as the capture form submits;
   * file/photo attributes carry descriptor objects and multi values arrays —
   * arbitrary JSON, typed server-side by validateSubmission.
   */
  attributes?: Record<string, unknown>;
  waived?: Record<string, string>;
  acknowledgedWarnings?: boolean;
}

/** What a GET activity is asked (DSL_SPEC §5a) — its parameters are its attributes. */
export interface QueryInput {
  activityId: string;
  /** Anchor record, where the entry will land once GETs are logged (step 3). */
  recordId?: string;
  attributes?: Record<string, unknown>;
}

/**
 * The connected client for one operation's snapshot.
 *
 * Generic in the **grade of model it holds** (CLIENT_TRUST_BOUNDARY §2):
 * `connect` (the runtime plane) yields a `ClientSolutionModel` — hooks, access
 * rules and the storage gate never left the server — while `connectSolution`
 * (the design plane, sol admin) yields the full `SolutionModel`, because
 * authoring hooks is the job. Hosts that only render and run take
 * `FluxusClient` unparameterised and get the narrow grade, which is what makes
 * a stray `config.workflows[0].activities[0].before_hook` a compile error there
 * rather than a runtime `undefined`.
 */
export class FluxusClient<C extends ClientSolutionModel = ClientSolutionModel> {
  private constructor(
    private readonly trpc: Trpc,
    /** The operation this client runs; the key its records are fetched by. */
    readonly operationId: string,
    /** The operation's linked solution; the config + pages key. */
    readonly solutionId: string,
    readonly model: C,
    readonly adapter: MemoryAdapter,
    /**
     * Page definitions (path → def), snapshotted at connect. Defs are opaque here — PageDef and its validation belong to
     * the page builder. savePage/deletePage mutate this map optimistically
     * before the server round trip, so hosts keep synchronous reads.
     */
    readonly pages: Map<string, unknown>,
    /**
     * The caller's app menu, built on the server (`apps.user`, APPS_AND_INSTANCES
     * §2.5): leaves whose app they may run, groups that keep one. Empty on the
     * design plane. No fallback: an empty menu means nothing is set up.
     */
    readonly menu: MenuItem[],
    /**
     * Display names for the Runtime header (M10, extended M13). The three
     * together are the app's identity line: the **org** is the tenant the user
     * works for, the **solution** is the app they are in (solution branding,
     * not platform branding), the **operation** is which business unit's data
     * it is running on.
     */
    readonly orgName: string,
    readonly solutionName: string,
    readonly operationName: string,
    /** The org that owns this operation — authoritative, because the SERVER
     *  derives it from the operation. A host that also reads an org from its
     *  URL checks against this rather than trusting the address. */
    readonly orgId: string,
    /**
     * The caller's role ids in this operation, and whether RBAC is enforced
     * (auth configured). Hosts use these for cosmetic menu filtering; the
     * server is the real gate. When not enforced, menus show unfiltered (§7).
     */
    readonly userRoles: string[],
    readonly enforced: boolean,
  ) {}

  /**
   * Whether the caller is an admin of this solution, who alone may design it
   * (APPS_AND_INSTANCES §2.6). Learnt by `connectSolution` from whether the
   * draft pages were refused; the Console hides the model and page builders
   * when it is false. Cosmetic: every design write is refused server-side.
   */
  solutionAdmin = true;
  /**
   * The apps the caller may run in this operation (`apps.user`). Empty on the
   * design plane.
   */
  apps: UserApp[] = [];
  /**
   * The app the host has open — sent as `appId` on every call that runs, reads
   * or uploads through it (APPS_AND_INSTANCES §2.3). The Runtime sets it when
   * it opens an app; the Console never does, so its calls name no app. The
   * server checks it on every call: it is the browser's claim, nothing more.
   */
  appId: string | null = null;
  /**
   * What this client holds (CONSOLE_RECORD_FETCHING §3): each record fetched
   * by id, with what came with it, and each list fetched, with its rows and
   * labels — each counting its holders. The local copy is rebuilt from these
   * whenever one changes, and `refresh` fetches each again. The records a
   * read points at are not entries themselves, so following references never
   * grows what is held.
   */
  private readonly heldRecords = new Map<string, { holders: number; read: RecordRead | null }>();
  private readonly heldLists = new Map<string, { typeId: string; filter?: ListFilter; holders: number; rows: RecordInstance[]; labels: ReferenceLabel[] }>();

  /**
   * Design-plane connect (CONSOLE_RUNTIME_SPEC §3): bind to a solution to author
   * its model + draft pages. `operationId` names which of the solution's
   * operations supplies the records you build against — the model and pages are
   * solution-scoped, the data is one operation's (ruled 2026-07-26).
   *
   * Passing no operation is still legal (a solution with none yet) and yields an
   * empty record set, but it is the exception, not the design: authoring a hook
   * script, a datasource filter or a list column without data is guesswork, and
   * Console showing an empty table where the workbench shows four records was
   * the platform contradicting itself.
   */
  static async connectSolution(options: {
    url?: string;
    solutionId: string;
    operationId?: string;
    getToken?: () => Promise<string | null>;
  }): Promise<FluxusClient<SolutionModel>> {
    const trpc = createTrpc(options.url ?? DEFAULT_URL, options.getToken);
    const { solutionId, operationId } = options;
    // pages.list is the reachability probe (it never throws for an existing
    // solution). The catch is now belt-and-braces: since the model moved into
    // tables (2026-08-09) a solution with nothing authored yet simply assembles
    // to the empty model, and `model.get` throws only for a solution that does
    // not exist — which this call has no way to recover from anyway. Kept so an
    // older server still opens the editor blank rather than failing boot.
    //
    // A refusal is NOT swallowed: `model.get` is sol-admin gated since the
    // client trim (CLIENT_TRUST_BOUNDARY §2), and a Console user who may open
    // the org but does not build this solution must be told that, not shown an
    // empty model they will then fail to save into.
    // Draft pages are the design plane, solution admins only (APPS_AND_INSTANCES
    // §2.3); an operation admin who is not one connects with none, and the
    // Console hides the design tools from them.
    let solutionAdmin = true;
    const [pageRows, config, operation] = await Promise.all([
      trpc.pages.list.query({ solutionId }).catch((err) => {
        if (!(err instanceof TRPCClientError && err.data?.code === 'FORBIDDEN')) throw err;
        solutionAdmin = false;
        return [] as { path: string; def: unknown }[];
      }),
      (trpc.model.get.query({ solutionId }) as Promise<SolutionModel>).catch((err) => {
        if (err instanceof TRPCClientError && err.data?.code === 'FORBIDDEN') throw err;
        return { attributes: [], activities: [], recordTypes: [], workflows: [] } as SolutionModel;
      }),
      // Its time zone: a condition tried here answers as the Runtime's would.
      operationId ? trpc.operations.get.query({ operationId }) : null,
      operationId ? learnPerfSwitches(trpc, operationId) : Promise.resolve(),
    ]);
    // No records at connect (CONSOLE_RECORD_FETCHING): each workbench screen
    // fetches what it shows, as the Runtime's pages do.
    const adapter = new MemoryAdapter(config);
    const pages = new Map(pageRows.map((p) => [p.path, p.def]));
    // enforced=false: Console is the design plane, menus/roles are not
    // filtered here. With an operation bound, runActivity/refresh work exactly
    // as in the Runtime host — running an activity is how you test a workflow.
    // Display names are Runtime chrome; Console shows the solution banner it
    // already has, so the ids stand in.
    const client = new FluxusClient(trpc, operationId ?? solutionId, solutionId, config, adapter, pages, [], '', solutionId, operationId ?? '', '', [], false);
    client.solutionAdmin = solutionAdmin;
    if (operation) client.timeZone = operation.timeZone;
    return client;
  }

  /** The operations running a given solution — Console's data picker (which
   *  operation am I building against). */
  static async operationsForSolution(options: { url?: string; solutionId: string; getToken?: () => Promise<string | null> }): Promise<{ id: string; name: string }[]> {
    const trpc = createTrpc(options.url ?? DEFAULT_URL, options.getToken);
    const rows = await trpc.operations.list.query();
    return rows.filter((o) => o.solutionId === options.solutionId).map((o) => ({ id: o.id, name: o.name }));
  }

  // ── Per-entity model writes ────────────────────────────────────────────────
  // The change unit is one entity, so the write unit is too: an editor saves the
  // attribute it touched, not the graph it happens to hold. The server still
  // validates the whole graph under a per-solution lock, so two people editing
  // two different entities no longer overwrite each other. The caller reloads
  // afterwards to rebuild the adapter/pageRuntime.

  async putAttribute(def: AttributeDef): Promise<void> {
    await this.trpc.model.putAttribute.mutate({ solutionId: this.solutionId, def });
  }
  async deleteAttribute(key: string): Promise<void> {
    await this.trpc.model.deleteAttribute.mutate({ solutionId: this.solutionId, key });
  }

  async putRecordType(def: RecordTypeDef): Promise<void> {
    await this.trpc.model.putRecordType.mutate({ solutionId: this.solutionId, def });
  }
  async deleteRecordType(id: string): Promise<void> {
    await this.trpc.model.deleteRecordType.mutate({ solutionId: this.solutionId, id });
  }

  /** One activity in the solution's pool (APPS_AND_INSTANCES §1.6). Save it
   *  before a workflow that lists it; delete it only once no workflow does. */
  async putActivity(def: ActivityRawDef): Promise<void> {
    await this.trpc.model.putActivity.mutate({ solutionId: this.solutionId, def });
  }
  async deleteActivity(id: string): Promise<void> {
    await this.trpc.model.deleteActivity.mutate({ solutionId: this.solutionId, id });
  }

  /** A workflow is a name and an ordered list of pool activity references. */
  async putWorkflow(def: WorkflowRawDef): Promise<void> {
    await this.trpc.model.putWorkflow.mutate({ solutionId: this.solutionId, def });
  }
  async deleteWorkflow(id: string): Promise<void> {
    await this.trpc.model.deleteWorkflow.mutate({ solutionId: this.solutionId, id });
  }

  async putFunction(def: FunctionDef): Promise<void> {
    await this.trpc.model.putFunction.mutate({ solutionId: this.solutionId, def });
  }
  async deleteFunction(id: string): Promise<void> {
    await this.trpc.model.deleteFunction.mutate({ solutionId: this.solutionId, id });
  }

  /** Document templates (PDF_SERVICE §1) — not part of the model this client
   *  holds; the Console's Document templates section reads them here. */
  async listTemplates(): Promise<TemplateDef[]> {
    return this.trpc.model.listTemplates.query({ solutionId: this.solutionId }) as Promise<TemplateDef[]>;
  }
  async putTemplate(def: TemplateDef): Promise<void> {
    await this.trpc.model.putTemplate.mutate({ solutionId: this.solutionId, def });
  }
  async deleteTemplate(id: string): Promise<void> {
    await this.trpc.model.deleteTemplate.mutate({ solutionId: this.solutionId, id });
  }

  async putRole(def: RoleDef): Promise<void> {
    await this.trpc.model.putRole.mutate({ solutionId: this.solutionId, def });
  }
  async deleteRole(id: string): Promise<void> {
    await this.trpc.model.deleteRole.mutate({ solutionId: this.solutionId, id });
  }

  /** Several items of the model at once, all or nothing (AI_ASSISTANT §3).
   *  Saved, and published as a version with the note; no note only checks. */
  async changeModel(changes: ItemChange[], note: string | null): Promise<void> {
    await this.trpc.model.change.mutate({ solutionId: this.solutionId, changes: changes as { collection: ItemChange['collection']; before: Record<string, unknown> | null; after: Record<string, unknown> | null }[], note });
  }

  /** Whether the AI assistant is set up on the server (AI_ASSISTANT §5). */
  async assistantReady(): Promise<boolean> {
    return (await this.trpc.assistant.ready.query({ solutionId: this.solutionId })).ready;
  }
  /** A new chat with it about this solution. Nothing keeps it but the caller. */
  assistantChat(): AssistantChat {
    return new AssistantChat((input, signal) => this.trpc.assistant.ask.mutate({ solutionId: this.solutionId, ...input }, { signal }));
  }

  /**
   * Model history (ruled 2026-07-26) — the same publish surface pages have had
   * since M3, and what replaces git as the record of model change now that the
   * database is the source of truth. Append-only: rollback republishes.
   */
  async publishModel(readme: string): Promise<{ version: number }> {
    return this.trpc.model.publish.mutate({ solutionId: this.solutionId, readme });
  }

  async modelVersions(): Promise<{ version: number; readme: string; publishedBy: string; publishedAt: string }[]> {
    return this.trpc.model.versions.query({ solutionId: this.solutionId }) as Promise<{ version: number; readme: string; publishedBy: string; publishedAt: string }[]>;
  }

  /** Restore an older version as the draft and record it as a new version. */
  async rollbackModel(version: number): Promise<{ version: number }> {
    return this.trpc.model.rollback.mutate({ solutionId: this.solutionId, version });
  }

  /**
   * Resolve the operation to its solution, then fetch config + page set (both
   * by operation) and build the local snapshot, empty of records. Throws
   * (with the server's message) when the server is unreachable or the
   * operation/solution is missing — hosts surface that as their boot error;
   * there is no localStorage fallback by ruling.
   *
   * The model arrives **trimmed to this caller's roles** (`getForOperation`,
   * CLIENT_TRUST_BOUNDARY §2): no hooks, no access rules, no record type they
   * cannot read. The data was always filtered this way; since 2026-08-09 the
   * model is too.
   */
  static async connect(options: ConnectOptions = {}): Promise<FluxusClient> {
    const trpc = createTrpc(options.url ?? DEFAULT_URL, options.getToken);
    const operationId = options.operationId ?? DEFAULT_OPERATION;
    const op = await trpc.operations.get.query({ operationId });
    const solutionId = op.solutionId;
    const published = options.pages === 'published';
    const [config, userApps, draftPages, me] = await Promise.all([
      trpc.model.getForOperation.query({ operationId }) as Promise<ClientSolutionModel>,
      // The apps the caller may run, their published pages, and the menu built
      // from them (APPS_AND_INSTANCES §2.7) — what the Runtime renders.
      trpc.apps.user.query({ operationId }),
      published ? Promise.resolve(null) : trpc.pages.list.query({ solutionId }),
      trpc.me.query({ operationId }),
      // Rides the same HTTP batch. A server that predates the switches (or a
      // failure) leaves browser logging off — never an error at connect.
      learnPerfSwitches(trpc, operationId),
    ]);
    const adapter = new MemoryAdapter(config);
    const pages = new Map((draftPages ?? userApps.pages).map((p) => [p.path, p.def]));
    const menu = userApps.menu as MenuItem[];
    const solutionName = (op as { solutionName?: string }).solutionName ?? solutionId;
    const orgName = (op as { orgName?: string }).orgName ?? op.orgId;
    const client = new FluxusClient(trpc, operationId, solutionId, config, adapter, pages, menu, orgName, solutionName, op.name, op.orgId, me.roles, me.authConfigured);
    client.apps = userApps.apps;
    client.timeZone = op.timeZone;
    return client;
  }

  /**
   * The operation's time zone, an IANA name (OPERATION_TIME_ZONE §2.2): what
   * every script run here reads dates in, as the server does. UTC when no
   * operation is bound — the Console on a solution alone.
   */
  timeZone = 'UTC';

  /**
   * Whether this client is a visitor's on a public app (PUBLIC_ACCESS §7.4):
   * made by `openPublic`, with no sign-in token, no menu and one app.
   */
  visitor = false;
  /** A visitor's session token, sent as `x-fluxus-access` on every call. */
  private access: VisitorAccess = { token: null, link: null, onLinkEnded: null };

  get accessToken(): string | null {
    return this.access.token;
  }

  /** The email the session's code went to — the only one its create may carry.
   *  Null with no session, and in a magic link's (whose create asks for its
   *  own code whatever the email). */
  private sessionEmail: string | null = null;

  /** Told whenever the session changes — the Runtime keeps it for the tab. */
  onSession: ((session: VisitorSession | null) => void) | null = null;

  /** Hold the session a right code started, or drop it (null). On a page
   *  opened from a magic link, dropping one goes back to the link's own. */
  setSession(session: VisitorSession | null): void {
    if (session === null && this.access.link !== null) {
      this.setLinkSession(this.access.link);
      return;
    }
    this.access.token = session?.token ?? null;
    this.sessionEmail = session?.email ?? null;
    this.sessionHasRecord = false;
    this.onSession?.(session);
  }

  /** Whether the session can carry a create for this email: a live one, with
   *  no record of its own yet, confirmed for that same email. */
  sessionServesCreate(email: string): boolean {
    return this.access.token !== null && !this.sessionHasRecord && this.sessionEmail === asEmail(email);
  }

  /**
   * This client's page is open from a magic link (PUBLIC_ACCESS §9.2), in this
   * session: about the link's record, so a create asks for a new code. That
   * code starts a session of its own, for the new record; once it has saved,
   * the page goes back to this one.
   */
  setLinkSession(token: string): void {
    this.access.link = token;
    this.access.token = token;
    this.sessionEmail = null;
    this.sessionHasRecord = true;
  }

  /** Told when the magic link's session has ended, and by which kind of call:
   *  the host asks for a fresh code, then calls `setLinkSession`. */
  set onLinkSessionEnded(fn: ((call: 'query' | 'mutation') => void) | null) {
    this.access.onLinkEnded = fn;
  }

  /** Told when an activity run here has made the visitor a user of the
   *  operation (CODE_SIGN_IN §5), with their email: they are a visitor no
   *  longer, so the host takes them to sign in. */
  onBecameUser: ((email: string) => void) | null = null;

  /** Whether a create has saved in this session: it is about that record from
   *  then on, and another create needs a new code (PUBLIC_ACCESS §7.3). */
  sessionHasRecord = false;

  /** A create has saved. The session stays for the open page, but is not kept
   *  for the tab: a reload starts afresh. On a page opened from a magic link,
   *  the page goes back to the link's session. */
  private markSessionRecord(): void {
    if (this.access.link !== null) {
      this.setLinkSession(this.access.link);
      return;
    }
    this.sessionHasRecord = true;
    this.onSession?.(null);
  }

  /**
   * Ask for a one-time code for the open public app's form (PUBLIC_ACCESS
   * §8.1): its create activity, the form's values without its files, the
   * reasons for waived attributes, and the Turnstile token. Nothing runs; the answer is the same whether or not a
   * code went out.
   */
  async sendCode(input: { activityId: string; attributes: Record<string, unknown>; waived?: Record<string, string>; captchaToken: string }): Promise<{ publicAccessId: string }> {
    if (!this.appId) throw new Error('No app is open');
    return this.trpc.publicAccess.sendCode.mutate({ appId: this.appId, ...input });
  }

  /** Confirm the code sent to `email`: a right one starts the 2-hour session,
   *  held from now on. */
  async confirmCode(publicAccessId: string, code: string, email: string): Promise<void> {
    const { accessToken } = await this.trpc.publicAccess.openPage.mutate({ publicAccessId, code });
    this.setSession({ token: accessToken, email: asEmail(email) });
  }

  /**
   * A visitor's connect (PUBLIC_ACCESS §7.4): open a public app by its id —
   * `publicAccess.open`, which answers its operation, its published page and
   * only the model it needs. No sign-in token, no perf switches, no menu.
   * `session` is one kept from earlier in the tab. Null when the
   * app is not available this way (not public, missing, expired — one
   * answer); the host then boots the ordinary way.
   */
  static async openPublic(options: { url?: string; appId: string; session?: VisitorSession | null }): Promise<FluxusClient | null> {
    const access: VisitorAccess = { token: options.session?.token ?? null, link: null, onLinkEnded: null };
    const trpc = createTrpc(options.url ?? DEFAULT_URL, undefined, access);
    let opened;
    try {
      opened = await trpc.publicAccess.open.query({ appId: options.appId });
    } catch (err) {
      if (err instanceof TRPCClientError && err.data?.code === 'NOT_FOUND') return null;
      throw err;
    }
    const client = FluxusClient.fromOpened(trpc, access, opened);
    client.sessionEmail = options.session?.email ?? null;
    return client;
  }

  /** Ask for a fresh code to open a magic link (PUBLIC_ACCESS §8.3). Null
   *  when the link's record is gone; otherwise the answer is the same whether
   *  or not a code went out. */
  static async sendMagicLinkCode(options: { url?: string; key: string; captchaToken: string }): Promise<{ publicAccessId: string } | null> {
    try {
      return await createTrpc(options.url ?? DEFAULT_URL).publicAccess.sendCode.mutate({ key: options.key, captchaToken: options.captchaToken });
    } catch (err) {
      if (err instanceof TRPCClientError && err.data?.code === 'NOT_FOUND') return null;
      throw err;
    }
  }

  /**
   * Open a magic link with the code it sent (PUBLIC_ACCESS §8.3, §9.2): its
   * app, as `openPublic` gives it, in a session about its record. Throws the
   * server's message on a wrong or expired code.
   */
  static async openMagicLink(options: { url?: string; key: string; publicAccessId: string; code: string }): Promise<{ client: FluxusClient; recordId: string; accessToken: string }> {
    const access: VisitorAccess = { token: null, link: null, onLinkEnded: null };
    const trpc = createTrpc(options.url ?? DEFAULT_URL, undefined, access);
    const { accessToken, recordId, opened } = await trpc.publicAccess.openPage.mutate({ publicAccessId: options.publicAccessId, code: options.code, key: options.key });
    if (!opened || recordId === null) throw new Error('This link is not available');
    const client = FluxusClient.fromOpened(trpc, access, opened);
    client.setLinkSession(accessToken);
    return { client, recordId, accessToken };
  }

  private static fromOpened(trpc: Trpc, access: VisitorAccess, opened: Awaited<ReturnType<Trpc['publicAccess']['open']['query']>>): FluxusClient {
    const model = opened.model;
    const client = new FluxusClient(
      trpc, opened.operationId, opened.solutionId, model, new MemoryAdapter(model),
      new Map([[opened.page.path, opened.page.def]]), [],
      opened.orgName, opened.solutionName, opened.operationName, opened.orgId,
      [PUBLIC_ROLE.id], true,
    );
    client.visitor = true;
    client.timeZone = opened.timeZone;
    client.access = access;
    client.solutionAdmin = false;
    client.apps = [opened.app];
    client.appId = opened.app.id;
    return client;
  }

  /** The app named by an id, if the caller may run it in this operation. */
  findApp(appId: string): UserApp | null {
    return this.apps.find((a) => a.id === appId) ?? null;
  }

  /** What every call through the open app carries: its id, when one is open. */
  private get viaApp(): { appId?: string } {
    return this.appId ? { appId: this.appId } : {};
  }

  /** Upsert a page: local snapshot first (sync readers), then the server. */
  async savePage(path: string, def: unknown): Promise<void> {
    this.pages.set(path, def);
    await this.trpc.pages.put.mutate({ solutionId: this.solutionId, path, def });
  }

  async deletePage(path: string): Promise<void> {
    this.pages.delete(path);
    await this.trpc.pages.delete.mutate({ solutionId: this.solutionId, path });
  }

  /**
   * The upload surface capture widgets inject (ATTRIBUTE_TYPES_FILES_SCALARS
   * §10): `upload` runs the full hash → EXIF → thumbnail → presign → direct-
   * to-R2 PUT flow and resolves to a stored descriptor; `resolveUrl` presigns a
   * GET for display. Scope is bound here so widgets stay scope-blind.
   */
  get uploads(): UploadService {
    const presign = (req: PresignRequest): Promise<Presigned> =>
      this.trpc.files.presignUpload.mutate({ solutionId: this.solutionId, operationId: this.operationId, ...this.viaApp, ...req }) as Promise<Presigned>;
    return {
      upload: (attributeKey, file, onProgress) => runUpload(attributeKey, file, presign, onProgress),
      resolveUrl: async (storageKey) =>
        (await this.trpc.files.presignGet.query({ solutionId: this.solutionId, operationId: this.operationId, ...this.viaApp, key: storageKey })).url,
    };
  }

  /**
   * A page is being asked for (PERFORMANCE_LOGGING.md §3): times it until the
   * page says every component on it has finished loading, and makes the calls
   * it makes in the meantime part of that one trace. Null when browser logging
   * is off for this operation — callers just skip the timing.
   */
  pageOpen(pagePath: string): PageOpenHandle | null {
    return perfOf.get(this.trpc)?.beginPage(pagePath) ?? null;
  }

  /**
   * One record into the snapshot, by id, held until `releaseRecord` — how a
   * host reaches the record it is about (a page's anchor, the record a
   * component's callback named, the record the workbench shows). A host may
   * hold several at once, and the same one more than once. A record the caller
   * may not read is refused.
   *
   * The records it points at come with it, two levels deep and readable ones
   * only (2026-10-12): a page holding only its own record could not otherwise
   * show `context.record.area.name`, nor a form name what a reference holds.
   * Those it points at but may not read are marked withheld, so following one
   * says "Record access denied" instead of reading as blank.
   */
  async fetchRecord(recordId: string): Promise<RecordInstance> {
    const entry = this.heldRecords.get(recordId) ?? { holders: 0, read: null };
    entry.holders++;
    this.heldRecords.set(recordId, entry);
    let read: RecordRead;
    try {
      read = await this.readRecord(recordId);
    } catch (err) {
      this.releaseEntry(this.heldRecords, recordId, entry);
      throw err;
    }
    // Released while the read was in flight: nothing to hold.
    if (this.heldRecords.get(recordId) === entry) {
      entry.read = read;
      this.rebuild();
    }
    return recordOf(read);
  }

  /** Let go of a record `fetchRecord` holds; it leaves the snapshot when its last holder does. */
  releaseRecord(recordId: string): void {
    const entry = this.heldRecords.get(recordId);
    if (entry) this.releaseEntry(this.heldRecords, recordId, entry);
  }

  /**
   * One holder of this entry lets go — of this entry only: a fetch that
   * failed after its entry was released and another made in its place must
   * not take a hold away from the new one.
   */
  private releaseEntry<E extends { holders: number }>(held: Map<string, E>, key: string, entry: E): void {
    if (held.get(key) !== entry) return;
    if (--entry.holders > 0) return;
    held.delete(key);
    this.rebuild();
  }

  /**
   * Whether a record is held by id, in full — with its history and the
   * records it points at — as opposed to only as a list row or as a
   * reference. What a screen waits on before it opens a form on the record,
   * whose expressions may follow those references.
   */
  isRecordFetched(recordId: string): boolean {
    return this.heldRecords.get(recordId)?.read != null;
  }

  private async readRecord(recordId: string): Promise<RecordRead> {
    // Never through an app (PAGE_RECORD_DATA §2): a whole record is the
    // workbench's, which calls with none; the server refuses one naming an app.
    const read = (await this.trpc.records.get.query({ operationId: this.operationId, recordId })) as
      RecordInstance & { references?: RecordInstance[]; withheld?: string[]; people?: Record<string, string> };
    return { ...read, references: read.references ?? [], withheld: read.withheld ?? [], people: read.people ?? {} };
  }

  /** Names of the people in a held record's activity history, by the id each
   *  entry holds as its author; empty until `fetchRecord` has read it. */
  authorNames(recordId: string): Record<string, string> {
    return this.heldRecords.get(recordId)?.read?.people ?? {};
  }

  /**
   * One record type into the snapshot, held until `releaseRecords` — the
   * Console's workbench lists (`records.list` is for operation admins with no
   * app, so it serves no Runtime user). Every row of the type, or with
   * `filter` only those whose reference field holds a value (the related
   * records panel). Rows come without their history, and with the labels
   * their references show in place of the records behind them.
   */
  async fetchRecords(typeId: string, filter?: ListFilter): Promise<RecordInstance[]> {
    const key = listKey(typeId, filter);
    const entry = this.heldLists.get(key) ?? { typeId, filter, holders: 0, rows: [], labels: [] };
    entry.holders++;
    this.heldLists.set(key, entry);
    let list: { rows: RecordInstance[]; labels: ReferenceLabel[] };
    try {
      list = await this.readList(typeId, filter);
    } catch (err) {
      this.releaseEntry(this.heldLists, key, entry);
      throw err;
    }
    if (this.heldLists.get(key) === entry) {
      entry.rows = list.rows;
      entry.labels = list.labels;
      this.rebuild();
    }
    return list.rows;
  }

  /** Let go of a list `fetchRecords` holds; its rows leave the snapshot when its last holder does. */
  releaseRecords(typeId: string, filter?: ListFilter): void {
    const key = listKey(typeId, filter);
    const entry = this.heldLists.get(key);
    if (entry) this.releaseEntry(this.heldLists, key, entry);
  }

  private async readList(typeId: string, filter?: ListFilter): Promise<{ rows: RecordInstance[]; labels: ReferenceLabel[] }> {
    return (await this.trpc.records.list.query({ operationId: this.operationId, typeId, ...filter })) as
      { rows: RecordInstance[]; labels: ReferenceLabel[] };
  }

  /**
   * The local copy is what is held, and nothing else: every list's rows and
   * labels, then every record read by id with what came with it — a read by
   * id carries history a list row does not, so it wins. Rebuilt whole on every
   * change, so a fetch landing during a refresh is never wiped by it.
   */
  private rebuild(): void {
    const records = new Map<string, RecordInstance>();
    const withheld: string[] = [];
    const labels: ReferenceLabel[] = [];
    for (const list of this.heldLists.values()) {
      for (const r of list.rows) records.set(r.id, r);
      labels.push(...list.labels);
    }
    for (const { read } of this.heldRecords.values()) {
      if (!read) continue;
      for (const r of read.references) records.set(r.id, r);
      withheld.push(...read.withheld);
    }
    for (const { read } of this.heldRecords.values()) {
      if (!read) continue;
      records.set(read.id, recordOf(read));
    }
    this.adapter.replaceRecords(records, withheld, labels);
  }

  /**
   * Bring the snapshot back in line with the server after an activity run;
   * subscribers re-render. Fetches everything held again, in parallel — one
   * `records.get` per record held by id, one `records.list` per list.
   *
   * A record the server answers is gone or not readable stops being in the
   * snapshot, but its holders keep their hold (so their releases still pair,
   * and a later fetch of it re-reads it). Any other failure — a lost
   * connection — keeps the last copy, as a failed list keeps its last rows. A
   * record whose first fetch is still out is left to that fetch.
   */
  async refresh(): Promise<void> {
    if (this.heldRecords.size === 0 && this.heldLists.size === 0) return;
    await Promise.all([
      ...[...this.heldRecords.entries()].map(async ([recordId, entry]) => {
        if (!entry.read) return;
        try {
          entry.read = await this.readRecord(recordId);
        } catch (err) {
          if (isGoneOrDenied(err)) entry.read = null;
        }
      }),
      ...[...this.heldLists.values()].map(async (entry) => {
        try {
          const list = await this.readList(entry.typeId, entry.filter);
          entry.rows = list.rows;
          entry.labels = list.labels;
        } catch {
          // keeps its last rows
        }
      }),
    ]);
    this.rebuild();
  }

  /**
   * Run an activity server-side (hooks + persistence live there only), then
   * refresh the snapshot. Refresh happens even when the run throws — harmless
   * since a failed run keeps nothing (all or nothing,
   * FILES_AND_AUTOMATION_ENTRIES 4.1); it once picked up the entry a failed
   * after hook left. Not when it made the visitor a user (`onBecameUser`).
   */
  async runActivity(input: RunInput): Promise<RunActivityResult & { becameUser?: string }> {
    let becameUser = false;
    try {
      const result = (await this.trpc.activities.run.mutate({
        operationId: this.operationId,
        ...this.viaApp,
        activityId: input.activityId,
        typeId: input.typeId,
        recordId: input.recordId,
        attributes: input.attributes ?? {},
        waived: input.waived,
        acknowledgedWarnings: input.acknowledgedWarnings,
      })) as RunActivityResult & { becameUser?: string };
      if (result.becameUser) {
        // Their visitor's session is over: every read here would be refused.
        becameUser = true;
        this.onBecameUser?.(result.becameUser);
        return result;
      }
      // Here, not in the form: the page reads again as soon as this answers,
      // and on a magic link's page it must read in the link's session.
      if (this.visitor && result.status === 'done' && this.model.activities.find((a) => a.id === input.activityId)?.record_map === 'CREATE') {
        this.markSessionRecord();
      }
      return result;
    } finally {
      if (!becameUser) await this.refresh();
    }
  }

  /**
   * Start the activity the open app's page names as `openingActivityId`
   * (BOOKING §8.6). The server decides: with its conditions not met nothing
   * runs, and this answers the same. Throws when it fails, and when it asks for
   * a warning to be confirmed, since nobody is there to do it. Answers what its
   * after hook said, for the page to show. No refresh: the page has read
   * nothing yet.
   */
  async startOpening(activityId: string): Promise<string[]> {
    const result = await this.trpc.activities.run.mutate({ operationId: this.operationId, ...this.viaApp, activityId, opening: true });
    if (result.status === 'needs-confirmation') throw new Error(result.warnings.join(' · '));
    if (result.status === 'done' && result.becameUser) this.onBecameUser?.(result.becameUser);
    return result.status === 'done' ? result.warnings : [];
  }

  /**
   * Ask a GET activity its question (DSL_SPEC §5a). The counterpart to
   * `runActivity`: the app names an activity in the model and the server
   * answers, instead of the app carrying its own query.
   *
   * `recordId` is the anchor the read is logged against (step 3) — a page
   * passes its own record. No record data changes, and the light entry the
   * server records is of no interest to the browser that caused it, so there
   * is deliberately no snapshot refresh: it would double the round trips of
   * every page that reads.
   */
  async query(input: QueryInput): Promise<QueryActivityResult> {
    return (await this.trpc.activities.query.query({
      operationId: this.operationId,
      ...this.viaApp,
      activityId: input.activityId,
      recordId: input.recordId,
      attributes: input.attributes ?? {},
    })) as QueryActivityResult;
  }

  /**
   * What an activity needs to start on a record (PAGE_RECORD_DATA §4): the
   * record's id and type, its fields matching the activity's attributes, and
   * labels for the records its references point to — never the whole record.
   * The server runs the same checks as running the activity.
   */
  async activityValues(input: { activityId: string; recordId: string }): Promise<ActivityValues> {
    return (await this.trpc.activities.activityValues.query({
      operationId: this.operationId,
      ...this.viaApp,
      activityId: input.activityId,
      recordId: input.recordId,
    })) as ActivityValues;
  }

  /**
   * Which actions each item offers the signed-in user — the server decides,
   * with the real user, and the browser draws what comes back
   * (ACTIONS_OFFERED_BY_SERVER). An item is a record (its actions) or a record
   * type (its CREATEs, with no record — a create button); an empty `{}` asks
   * for the open app's own activities (APPS_AND_INSTANCES step 5). One answer
   * per item, in the order asked; a record the caller may not read answers an
   * empty list, as a missing one does.
   */
  async pageActivities(items: ({ recordId: string } | { typeId: string } | Record<string, never>)[]): Promise<ActivityOption[][]> {
    return await this.trpc.page.activities.query({ operationId: this.operationId, ...this.viaApp, items });
  }

  /**
   * A part of a record's activity history, for an `ActivityHistory` component
   * (docs/ACTIVITY_HISTORY.md §5). Through an app the server reads which
   * activities show from the published page, so only the slot is named; with no
   * app — the page editor's preview — the expression goes with the call.
   */
  async pageActivityHistory({ slotId, expression, ...asked }: ActivityHistoryRequest): Promise<ActivityHistoryAnswer> {
    return (await this.trpc.page.activityHistory.query({
      operationId: this.operationId,
      ...this.viaApp,
      ...(this.appId ? { slotId } : { expression: expression ?? '' }),
      ...asked,
    })) as ActivityHistoryAnswer;
  }

  /**
   * Ad-hoc FluxScript, read-only, against this operation's records — the
   * Console's DSL Editor. Not an application data path: see the reasoning on
   * `scripts.query` in the server router.
   *
   * A failed script comes back as a result carrying `error`, not as a thrown
   * TRPCClientError — the editor needs the message and its position to show
   * against the source. Transport and gate failures still throw.
   */
  /**
   * The messages sent about a record, newest first (EMAIL_SERVICE Part 3) —
   * the workbench's Messages list. Operation admins only; not held in the
   * snapshot, so each call reads them as they are now.
   */
  async fetchMessages(recordId: string): Promise<MessageRow[]> {
    return await this.trpc.messages.forRecord.query({ operationId: this.operationId, recordId });
  }

  async runScript(input: { source: string; recordId?: string }): Promise<ScriptQueryResult> {
    return (await this.trpc.scripts.query.query({
      operationId: this.operationId,
      source: input.source,
      recordId: input.recordId,
    })) as ScriptQueryResult;
  }
}
