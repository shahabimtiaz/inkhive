import { type KeyboardEvent, useState } from 'react'

interface InlineEditProps {
  value: string
  label: string
  maxLength: number
  testId?: string
  /** Called with the trimmed text when it changed and is not empty. */
  onSave: (value: string) => void
  onDone: () => void
}

/** A text field that takes the place of the text it edits. Enter saves, Escape gives up. */
export const InlineEdit = ({ value, label, maxLength, testId, onSave, onDone }: InlineEditProps) => {
  const [draft, setDraft] = useState(value)
  const finish = (save: boolean) => {
    const next = draft.trim()
    if (save && next && next !== value) onSave(next)
    onDone()
  }
  return (
    <input
      className="field"
      aria-label={label}
      data-testid={testId}
      value={draft}
      maxLength={maxLength}
      // The person just asked to edit this very text.
      autoFocus
      onFocus={event => event.target.select()}
      onChange={event => setDraft(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
        event.stopPropagation()
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur()
        if (event.key === 'Escape') finish(false)
      }}
    />
  )
}
