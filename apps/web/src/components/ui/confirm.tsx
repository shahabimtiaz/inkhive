import { type ReactNode, useEffect, useRef } from 'react'
import { createStore, useStore } from '../../lib/store'

interface Question {
  title: string
  body: ReactNode
  action: string
  danger?: boolean
}

const pending = createStore<(Question & { answer: (yes: boolean) => void }) | null>(null)

/** Asks before something that is hard to take back. */
export const confirm = (question: Question): Promise<boolean> =>
  new Promise(resolve => {
    pending.get()?.answer(false)
    pending.set({
      ...question,
      answer: yes => {
        pending.set(null)
        resolve(yes)
      },
    })
  })

export const Dialog = ({
  label,
  onClose,
  children,
}: {
  label: string
  onClose: () => void
  children: ReactNode
}) => {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-label={label}
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
      onPointerDown={event => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="dialog-body">{children}</div>
    </dialog>
  )
}

export const ConfirmHost = () => {
  const question = useStore(pending)
  if (!question) return null
  return (
    <Dialog label={question.title} onClose={() => question.answer(false)}>
      <h2>{question.title}</h2>
      <p>{question.body}</p>
      <div className="dialog-actions">
        <button type="button" className="button" onClick={() => question.answer(false)}>
          Cancel
        </button>
        <button
          type="button"
          className="button"
          data-kind={question.danger ? 'danger' : 'primary'}
          data-testid="confirm-action"
          onClick={() => question.answer(true)}
        >
          {question.action}
        </button>
      </div>
    </Dialog>
  )
}
