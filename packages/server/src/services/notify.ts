// Where `services.notify.user` messages go on the server. The notify service
// itself is one definition in the engine (`buildNotifyModule`, EMAIL_SERVICE
// 1.5); the server's sink for it is built per request in `loadOperationHost` —
// `user` from here, `email` from services/email.ts. In-app notifications are
// unchanged: the process log by default, a test's own list where it passes one.

import type { NotifySink } from '@fluxus/engine';

/** The half of the notify sink a caller may supply: in-app messages. */
export type UserMessageSink = Pick<NotifySink, 'user'>;

export const consoleNotifySink: UserMessageSink = {
  user: (message) => {
    console.log('[notify:user]', message);
  },
};
