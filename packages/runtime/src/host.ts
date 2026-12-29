// The Runtime app's connection to @fluxus/server (backend stage 2). Records
// and activity runs live server-side; this module holds the connected client,
// whose snapshot the published pages render from.
//
// Since M15 the app renders published pages only — the workbench moved to the
// Console — so the engine built here exists for one job: re-reporting config
// findings at boot. Page expressions go through the PageRuntime handle, and
// the workbench builds its own engine from whichever client its host passes.
//
// Module-level singletons as before — one client, one adapter, one engine for
// the lifetime of the app — but assigned by initHost(), which main.tsx awaits
// before rendering. There is no localStorage fallback by ruling: if the
// server is down, boot fails loudly.

import { createEngine, buildGeoModule, buildTimeModule, buildMathModule, buildNotifyModule } from '@fluxus/engine';
import type { ContextUser } from '@fluxus/engine';
import { FluxusClient, orgFromPath, type AuthSession, type HostAuth, type VisitorSession } from '@fluxus/client';
import { createPageRuntime, type PageRuntime, type PageScroll } from '@fluxus/page-runtime';
import { NotificationLog, notifySink } from './store/NotificationLog';

// Dormant while hooks run server-side (their notify goes to the server sink);
// stays wired so the manifest validates and the bell returns with the
// unified-log design.
export const notificationLog = new NotificationLog();

export let client: FluxusClient;
// The shell's user menu (M10): who is signed in, and the auth handle for
// sign-out. Both null/undefined in the demo (auth unconfigured) posture.
export let currentSession: AuthSession | null = null;
export let hostAuth: HostAuth | undefined;
// The run-a-page cluster's injected handle (@fluxus/page-runtime): renders
// published pages in the workbench — the first step of workbench → Runtime app.
export let pageRuntime: PageRuntime;

// Opening an app has to reach the shell's state, but the page runtime is built
// here at boot — before React exists — so the seam lives at module level and
// RuntimeProvider fills it. Unfilled, an attempt throws rather than doing
// nothing: a page that cannot navigate should say so.
let appNavigator: ((appId: string, recordId: string | null) => void) | null = null;

export function setAppNavigator(fn: ((appId: string, recordId: string | null) => void) | null): void {
  appNavigator = fn;
}

/** Said of an app id the caller may not run here, or that is no app of this
 *  operation (APPS_AND_INSTANCES §2.7). */
export const NOT_SET_UP = 'This app is not set up for this operation';

/**
 * Open an app by its id in the operation's apps list (`services.app.open`, an
 * `OpenApp` button, a menu item): only one the caller may run, which `apps.user` sent. The server
 * checks every call the app then makes; this only keeps a page from opening
 * what it has no definition of.
 */
export function openApp(appId: string, recordId: string | null): void {
  if (!client.findApp(appId)) throw new Error(NOT_SET_UP);
  if (!appNavigator) throw new Error('Cannot open an app — the shell is not mounted yet');
  appNavigator(appId, recordId);
}

// How many pages deep this tab is inside the app (2026-09-23): each page
// opened is a history entry carrying its depth, so PageHeader's back arrow can
// tell a page with somewhere to go back to from the first one opened — the
// browser will not say whether Back would leave the app.
const DEPTH = 'fluxusDepth';
export const historyDepth = (): number => Number((window.history.state as Record<string, unknown> | null)?.[DEPTH] ?? 0);
export const depthState = (depth: number): Record<string, unknown> => ({ [DEPTH]: depth });

// Where the reader was on each page (2026-09-26): the open page's panel scroll
// rides its own history entry, so Back and Forward put them back where they
// were. Written to the entry a moment after scrolling stops — browsers limit
// how often an entry may be rewritten — and at once before another page is
// opened, since after that the entry is no longer the current one.
const SCROLL = 'fluxusScroll';
const SCROLL_SAVE_MS = 200;
let pendingScroll: PageScroll | null = null;
let scrollTimer: ReturnType<typeof setTimeout> | undefined;

export const historyScroll = (): PageScroll | null =>
  ((window.history.state as Record<string, unknown> | null)?.[SCROLL] as PageScroll | undefined) ?? null;

export function saveScroll(positions: PageScroll): void {
  pendingScroll = positions;
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(flushScroll, SCROLL_SAVE_MS);
}

/** Write what is waiting into the current entry, now. */
export function flushScroll(): void {
  clearTimeout(scrollTimer);
  if (!pendingScroll) return;
  window.history.replaceState({ ...(window.history.state ?? {}), [SCROLL]: pendingScroll }, '');
  pendingScroll = null;
}

/** Back or Forward has already moved the entry: what was waiting belonged to
 *  the page just left, and must not land on the one arrived at. */
export function dropScroll(): void {
  clearTimeout(scrollTimer);
  pendingScroll = null;
}

/** Where a visitor's session is kept: this tab only (PUBLIC_ACCESS §7.4) —
 *  a form's by its app's id, a magic link's by its key. */
const accessKey = (of: string) => `fluxus:runtime:access:${of}`;

function kept<T>(of: string): T | null {
  try {
    return JSON.parse(window.sessionStorage.getItem(accessKey(of)) ?? 'null') as T | null;
  } catch {
    return null;
  }
}

function keep(of: string, session: object | null): void {
  try {
    if (session) window.sessionStorage.setItem(accessKey(of), JSON.stringify(session));
    else window.sessionStorage.removeItem(accessKey(of));
  } catch {
    // No storage (a private window): the session lasts as long as the page.
  }
}

/**
 * A visitor's boot (PUBLIC_ACCESS §7.4): `?app=<id>` with no `?operation=`
 * opens the app with no sign-in when it is public. False when it is not
 * available that way (not public, missing, expired) — the caller then boots
 * the ordinary way, sign-in first. One app, no menu, no navigation.
 */
export async function initPublicHost(appId: string): Promise<boolean> {
  const opened = await FluxusClient.openPublic({
    url: import.meta.env.VITE_FLUXUS_API_URL,
    appId,
    session: kept<VisitorSession>(appId),
  });
  if (!opened) return false;
  // The session a right code starts is kept for this tab (§7.4).
  opened.onSession = (session) => keep(appId, session);
  toCodeSignIn(opened, appId);
  hostPublic(opened);
  return true;
}

// ── From the public page to signing in (CODE_SIGN_IN §5) ─────────────────────

const NEW_USER = 'new-user';

/** An activity on a public page made its visitor a user: their session is over,
 *  and they sign in with a code. The page is replaced, so Back does not return
 *  to one that can read nothing; their email goes by this tab's storage, never
 *  in the address. `of` is what their session was kept under. */
function toCodeSignIn(opened: FluxusClient, of: string): void {
  opened.onBecameUser = (email) => {
    keep(of, null);
    keep(NEW_USER, { email });
    const to = new URLSearchParams({ operation: opened.operationId, 'sign-in': 'code' });
    window.location.replace(`${window.location.pathname}?${to}`);
  };
}

/** The email of the visitor just made a user, once: a reload must not send
 *  them another code. */
export function takeNewUser(): string | null {
  const email = kept<{ email: string }>(NEW_USER)?.email ?? null;
  keep(NEW_USER, null);
  return email;
}

export const captchaSiteKey: string | null = import.meta.env.VITE_FLUXUS_TURNSTILE_SITE_KEY ?? null;

function hostPublic(opened: FluxusClient): void {
  client = opened;
  pageRuntime = createPageRuntime({
    client,
    captchaSiteKey,
    openApp: () => { throw new Error('Opening another app is not available here'); },
    goBack: () => window.history.back(),
    canGoBack: () => historyDepth() > 0,
  });
}

// ── A magic link (PUBLIC_ACCESS §9.2) ────────────────────────────────────────

interface KeptLink { appId: string; recordId: string; token: string }

/** Email a fresh code for the link; answers the id the code is confirmed
 *  with, or null when the link's record is gone. */
export async function sendMagicLinkCode(key: string, captchaToken: string): Promise<string | null> {
  return (await FluxusClient.sendMagicLinkCode({ url: import.meta.env.VITE_FLUXUS_API_URL, key, captchaToken }))?.publicAccessId ?? null;
}

/** The link's session kept from earlier in this tab: its page is opened with
 *  no new code, and its record's id answered. Null when there is none. Whether
 *  it has ended is the server's to say, on the page's first call. */
export async function openKeptMagicLink(key: string): Promise<string | null> {
  const link = kept<KeptLink>(key);
  if (!link) return null;
  const opened = await FluxusClient.openPublic({ url: import.meta.env.VITE_FLUXUS_API_URL, appId: link.appId });
  if (!opened) return null;
  opened.setLinkSession(link.token);
  toCodeSignIn(opened, key);
  hostPublic(opened);
  return link.recordId;
}

/**
 * Confirm the link's code: its record's id. The first time this opens the
 * page's client; when the page is already open (its session had ended), the
 * open client carries on in the new session, so a half-filled form stays.
 */
export async function confirmMagicLink(key: string, publicAccessId: string, code: string, pageOpen: boolean): Promise<string> {
  const link = await FluxusClient.openMagicLink({ url: import.meta.env.VITE_FLUXUS_API_URL, key, publicAccessId, code });
  keep(key, { appId: link.client.apps[0].id, recordId: link.recordId, token: link.accessToken } satisfies KeptLink);
  if (pageOpen) client.setLinkSession(link.accessToken);
  else {
    toCodeSignIn(link.client, key);
    hostPublic(link.client);
  }
  return link.recordId;
}

export async function initHost(auth?: HostAuth): Promise<void> {
  // The signed-in identity: bearer token on every tRPC call, and the local
  // engine's context.user for UI-side expression parity (roles stubbed []
  // until RBAC stage 1). Auth unconfigured → both stay undefined (demo stub).
  const session = auth?.configured ? await auth.session() : null;
  currentSession = session;
  hostAuth = auth;
  const user: ContextUser | undefined = session
    ? { id: session.id, name: session.name, email: session.email, roles: [] }
    : undefined;
  // Which operation this app is running (ruled 2026-07-26): `?operation=<id>`
  // in the URL — how Console's Operations list launches the app, and a plain
  // bookmarkable address for an operation. Absent ⇒ the client's default
  // operation, so existing local links keep working.
  const operationId = new URLSearchParams(window.location.search).get('operation') ?? undefined;
  // Deployed builds bake in the live server URL; local dev (var unset) falls
  // back to the client's localhost default.
  // Runtime renders PUBLISHED pages only (CONSOLE_RUNTIME_SPEC §4); drafts
  // never leave the Console. The Console's own preview keeps rendering drafts.
  // **No records at connect** (2026-08-16, DATA_THROUGH_ACTIVITIES step 5):
  // signing in used to send every record in the operation, with its full
  // activity history, to a browser that renders pages. This app is pages-only
  // — the workbench is the Console's — so it runs on what its pages ask the
  // model for (GET activities) plus the one record each page is about, fetched
  // by id. The snapshot fills as it goes; nothing arrives unasked. Since
  // 2026-11-09 this is the only way a client connects (CONSOLE_RECORD_FETCHING).
  client = await FluxusClient.connect({
    url: import.meta.env.VITE_FLUXUS_API_URL,
    operationId,
    getToken: auth?.configured ? auth.getToken : undefined,
    pages: 'published',
  });
  // The org may also be named in the path — `/o/<orgId>/?operation=<id>`
  // (ruled 2026-08-03), so a Runtime link reads the same as a Console one. It
  // is NOT how the org is resolved: the operation determines that, server-side,
  // and `client.orgId` is the answer. Naming a different org in the path is a
  // broken link, and saying so beats silently ignoring half the address.
  const urlOrg = orgFromPath();
  if (urlOrg && urlOrg !== client.orgId) {
    throw new Error(
      `This link says organisation '${urlOrg}', but operation '${client.operationId}' belongs to '${client.orgId}'.`,
    );
  }
  pageRuntime = createPageRuntime({
    client,
    openApp,
    goBack: () => window.history.back(),
    canGoBack: () => historyDepth() > 0,
  });
  // The stored model was validated when it was saved; re-reporting here is a
  // free safety net against server/client engine version drift.
  createEngine({
    store: client.adapter,
    model: client.model,
    services: [buildNotifyModule(notifySink(notificationLog)), buildGeoModule(client.adapter), buildTimeModule(), buildMathModule()],
    user,
  }).reportModelFindings();
}
