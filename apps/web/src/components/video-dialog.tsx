import type { Editor } from '@tiptap/core'
import { type FormEvent, useState } from 'react'
import { youtubeVideoId } from '../editor/links'
import { Dialog } from './ui/confirm'

export const VideoDialog = ({ editor, onClose }: { editor: Editor; onClose: () => void }) => {
  const [value, setValue] = useState('')
  const [invalid, setInvalid] = useState(false)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const id = youtubeVideoId(value.trim())
    if (!id) {
      setInvalid(true)
      return
    }
    onClose()
    editor
      .chain()
      .focus()
      .setYoutubeVideo({ src: `https://www.youtube.com/watch?v=${id}` })
      .run()
  }

  return (
    <Dialog label="Embed a YouTube video" onClose={onClose}>
      <form onSubmit={submit}>
        <h2>Embed a YouTube video</h2>
        <label className="labelled">
          Link to the video
          <input
            className="field"
            autoFocus
            inputMode="url"
            placeholder="https://www.youtube.com/watch?v=…"
            aria-invalid={invalid}
            data-testid="video-input"
            value={value}
            onChange={event => {
              setValue(event.target.value)
              setInvalid(false)
            }}
          />
        </label>
        {invalid && (
          <p className="field-error" role="alert">
            This is not a link to a YouTube video.
          </p>
        )}
        <p className="hint">
          Everybody who opens this document will load the video from youtube-nocookie.com.
        </p>
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button" data-kind="primary" data-testid="video-save">
            Embed video
          </button>
        </div>
      </form>
    </Dialog>
  )
}
