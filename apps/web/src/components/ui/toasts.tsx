import { X } from 'lucide-react'
import { createStore, useStore } from '../../lib/store'
import { errorMessage } from '../../api/client'
import { IconButton } from './icon-button'

interface Toast {
  id: number
  text: string
  kind: 'info' | 'error'
}

const toasts = createStore<Toast[]>([])
let nextId = 0

const dismiss = (id: number) => toasts.set(current => current.filter(toast => toast.id !== id))

export const notify = (text: string, kind: Toast['kind'] = 'info') => {
  const id = (nextId += 1)
  toasts.set(current => [...current.slice(-2), { id, text, kind }])
  setTimeout(() => dismiss(id), kind === 'error' ? 10_000 : 5_000)
}

/** Runs an action and tells the person when it did not work. Returns undefined in that case. */
export const attempt = async <T,>(
  what: string,
  action: () => Promise<T>,
): Promise<T | undefined> => {
  try {
    return await action()
  } catch (error) {
    notify(`${what} ${errorMessage(error)}`, 'error')
    return undefined
  }
}

export const Toasts = () => {
  const items = useStore(toasts)
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map(toast => (
        <div key={toast.id} className="toast" data-kind={toast.kind} data-testid="toast">
          <span>{toast.text}</span>
          <IconButton label="Dismiss" onClick={() => dismiss(toast.id)}>
            <X />
          </IconButton>
        </div>
      ))}
    </div>
  )
}
