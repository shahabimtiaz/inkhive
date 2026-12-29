import { CollaborationCaret } from '@tiptap/extension-collaboration-caret'
import type { Awareness } from 'y-protocols/awareness'
import { colorOf } from '../../collab/presence'
import type { User } from '../../api/types'

/** The extension only ever uses the provider's awareness, which exists before any connection. */
export const caretFor = (awareness: Awareness, user: User) =>
  CollaborationCaret.configure({
    provider: { awareness },
    user: { id: user.id, name: user.name, color: colorOf(user.id) },
    render: peer => {
      const caret = document.createElement('span')
      caret.className = 'caret'
      caret.style.setProperty('--peer', peer.color)
      const label = document.createElement('span')
      label.className = 'caret-label'
      label.dataset.testid = 'remote-caret'
      label.textContent = peer.name || 'Someone'
      caret.append(label)
      return caret
    },
  })
