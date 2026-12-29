import { useEditor } from '@tiptap/react'
import { useEffect, useState } from 'react'
import type { DocumentJson, Version } from '../api/types'
import { errorMessage } from '../api/client'
import { contentExtensions, contentSchema } from '../editor/extensions/content'
import { fullTime } from '../lib/time'
import { api } from '../services'
import { EditorHost } from './editor-host'
import { confirm } from './ui/confirm'
import { attempt } from './ui/toasts'

interface VersionPreviewProps {
  documentId: string
  version: Version
  canWrite: boolean
  onClose: () => void
  onRestored: () => void
}

type Loaded = { json: DocumentJson } | { error: string } | null

export const VersionPreview = (props: VersionPreviewProps) => {
  const { documentId, version, canWrite, onClose, onRestored } = props
  const [loaded, setLoaded] = useState<Loaded>(null)
  const [isRestoring, setRestoring] = useState(false)

  useEffect(() => {
    const aborter = new AbortController()
    const show = (next: Loaded) => {
      if (!aborter.signal.aborted) setLoaded(next)
    }
    api.versionContent(documentId, version.id, aborter.signal).then(
      json => {
        try {
          contentSchema.nodeFromJSON(json).check()
          show({ json })
        } catch {
          show({ error: 'It has content this editor doesn’t support.' })
        }
      },
      (error: unknown) => show({ error: errorMessage(error) }),
    )
    return () => aborter.abort()
  }, [documentId, version.id])

  const restore = async () => {
    const yes = await confirm({
      title: 'Restore this version?',
      body: 'The document changes for everybody who has it open. What it says now is saved as a version first, so you can go back.',
      action: 'Restore version',
    })
    if (!yes) return
    setRestoring(true)
    const done = await attempt('The version wasn’t restored.', () =>
      api.restoreVersion(documentId, version.id),
    )
    setRestoring(false)
    if (!done) return
    onRestored()
  }

  return (
    <section className="preview" aria-label="Version preview" data-testid="version-preview">
      <div className="preview-bar">
        <p>
          <strong>{version.label ?? 'Earlier version'}</strong> {fullTime(version.createdAt)}
        </p>
        <button type="button" className="button" data-testid="version-close" onClick={onClose}>
          Back to the document
        </button>
        {canWrite && (
          <button
            type="button"
            className="button"
            data-kind="primary"
            disabled={isRestoring || !loaded || 'error' in loaded}
            data-testid="version-restore"
            onClick={() => void restore()}
          >
            {isRestoring ? 'Restoring…' : 'Restore this version'}
          </button>
        )}
      </div>
      <div className="page">
        {!loaded && <p className="panel-empty">Loading this version…</p>}
        {loaded && 'error' in loaded && (
          <p className="panel-empty" role="alert">
            This version can’t be shown. {loaded.error}
          </p>
        )}
        {loaded && 'json' in loaded && <ReadOnlyContent json={loaded.json} />}
      </div>
    </section>
  )
}

const ReadOnlyContent = ({ json }: { json: DocumentJson }) => {
  const editor = useEditor(
    {
      extensions: contentExtensions,
      content: json,
      editable: false,
      shouldRerenderOnTransaction: false,
      editorProps: { attributes: { class: 'prose', 'data-testid': 'version-content' } },
    },
    [json],
  )
  return <EditorHost editor={editor} />
}
