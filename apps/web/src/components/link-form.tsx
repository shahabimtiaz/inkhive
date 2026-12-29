import type { Editor } from '@tiptap/core'
import { type FormEvent, useState } from 'react'
import { normalizeLink } from '../editor/links'

const saveLink = (editor: Editor, href: string) => {
  const chain = editor.chain().focus()
  if (editor.isActive('link')) {
    chain.extendMarkRange('link').setLink({ href }).run()
  } else if (editor.state.selection.empty) {
    const text = href.replace(/^mailto:/, '')
    chain.insertContent({ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] }).run()
  } else {
    chain.setLink({ href }).run()
  }
}

export const LinkForm = ({ editor, onClose }: { editor: Editor; onClose: () => void }) => {
  const current = (editor.getAttributes('link').href as string | undefined) ?? ''
  const [value, setValue] = useState(current)
  const [invalid, setInvalid] = useState(false)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const href = normalizeLink(value)
    if (!href) {
      setInvalid(true)
      return
    }
    saveLink(editor, href)
    onClose()
  }

  return (
    <form
      className="link-form"
      onSubmit={submit}
      onKeyDown={event => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        onClose()
        editor.commands.focus()
      }}
    >
      <input
        className="field"
        autoFocus
        inputMode="url"
        aria-label="Link address"
        aria-invalid={invalid}
        aria-describedby={invalid ? 'link-error' : undefined}
        placeholder="example.com or name@example.com"
        data-testid="link-input"
        value={value}
        onChange={event => {
          setValue(event.target.value)
          setInvalid(false)
        }}
      />
      <button type="submit" className="button" data-kind="primary" data-testid="link-save">
        {current ? 'Save link' : 'Add link'}
      </button>
      {invalid && (
        <p id="link-error" className="field-error" role="alert">
          Enter a web address or an email address.
        </p>
      )}
    </form>
  )
}
