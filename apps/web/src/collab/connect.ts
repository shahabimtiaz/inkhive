import { HocuspocusProvider } from '@hocuspocus/provider'
import type { Awareness } from 'y-protocols/awareness'
import type { SessionDeps } from './open-document'
import { settleCaret } from './settle-caret'

export const connectWith =
  (getToken: () => string | null): SessionDeps['connect'] =>
  (id: string, awareness: Awareness, events) =>
    new HocuspocusProvider({
      url: `${window.location.origin.replace(/^http/, 'ws')}/collab/${encodeURIComponent(id)}`,
      name: id,
      document: awareness.doc,
      awareness,
      token: () => getToken() ?? '',
      // Called before the provider applies the message.
      onMessage: settleCaret,
      onStatus: ({ status }) => events.onStatus(status),
      onSynced: () => events.onSynced(),
      onUnsyncedChanges: ({ number }) => events.onUnsyncedChanges(number),
      onAuthenticated: ({ scope }) => events.onScope(scope === 'readonly' ? 'read' : 'write'),
      onAuthenticationFailed: ({ reason }) => events.onDenied(reason),
      onStateless: ({ payload }) => events.onMessage(payload),
    })
