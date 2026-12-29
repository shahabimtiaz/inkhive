import { Pencil, Trash2 } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useState } from 'react'
import type { Version } from '../api/types'
import { errorMessage } from '../api/client'
import { type EditorUiStore, patchUi } from '../editor/ui-state'
import { useStore } from '../lib/store'
import { clockTime, groupByDay } from '../lib/time'
import { api } from '../services'
import { confirm } from './ui/confirm'
import { IconButton } from './ui/icon-button'
import { InlineEdit } from './ui/inline-edit'
import { attempt } from './ui/toasts'

const MAX_LABEL = 200

interface VersionsPanelProps {
  documentId: string
  ui: EditorUiStore
  canWrite: boolean
  /** Changes when the list on the server is known to have changed. */
  revision: number
}

export const VersionsPanel = ({ documentId, ui, canWrite, revision }: VersionsPanelProps) => {
  const [versions, setVersions] = useState<Version[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { previewedVersion } = useStore(ui)

  const load = useCallback(
    (signal?: AbortSignal) =>
      api.listVersions(documentId, signal).then(
        list => {
          if (signal?.aborted) return
          setVersions(list)
          setError(null)
        },
        (reason: unknown) => {
          if (!signal?.aborted) setError(errorMessage(reason))
        },
      ),
    [documentId],
  )
  useEffect(() => {
    const aborter = new AbortController()
    void load(aborter.signal)
    return () => aborter.abort()
  }, [load, revision])

  const replace = (version: Version) =>
    setVersions(list => list?.map(other => (other.id === version.id ? version : other)) ?? null)

  const remove = async (version: Version) => {
    const yes = await confirm({
      title: 'Delete this version?',
      body: 'It can’t be brought back. The document itself does not change.',
      action: 'Delete version',
      danger: true,
    })
    if (!yes) return
    const done = await attempt('The version wasn’t deleted.', async () => {
      await api.deleteVersion(documentId, version.id)
      return true
    })
    if (!done) return
    setVersions(list => list?.filter(other => other.id !== version.id) ?? null)
    if (ui.get().previewedVersion?.id === version.id) patchUi(ui, { previewedVersion: null })
  }

  return (
    <>
      {canWrite && <NewVersionForm documentId={documentId} onCreated={() => void load()} />}
      {error && (
        <div className="panel-empty" role="alert">
          <p>The versions can’t be shown. {error}</p>
          <button type="button" className="button" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}
      {!versions && !error && <p className="panel-empty">Loading versions…</p>}
      {versions?.length === 0 && (
        <p className="panel-empty">
          No versions yet. They are saved automatically while people write.
        </p>
      )}
      {groupByDay(versions ?? []).map(group => (
        <section key={group.label} className="version-day">
          <h3>{group.label}</h3>
          <ul>
            {group.items.map(version => (
              <VersionRow
                key={version.id}
                documentId={documentId}
                version={version}
                isOpen={previewedVersion?.id === version.id}
                canWrite={canWrite}
                onOpen={() => patchUi(ui, { previewedVersion: version })}
                onRenamed={replace}
                onDelete={() => void remove(version)}
              />
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}

const NewVersionForm = ({
  documentId,
  onCreated,
}: {
  documentId: string
  onCreated: () => void
}) => {
  const [label, setLabel] = useState('')
  const [isSaving, setSaving] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    const version = await attempt('The version wasn’t saved.', () =>
      api.createVersion(documentId, label.trim()),
    )
    setSaving(false)
    if (!version) return
    setLabel('')
    onCreated()
  }
  return (
    <form className="version-form" onSubmit={event => void submit(event)}>
      <input
        className="field"
        aria-label="Name of the new version"
        placeholder="Name this version"
        maxLength={MAX_LABEL}
        data-testid="version-label"
        value={label}
        onChange={event => setLabel(event.target.value)}
      />
      <button
        type="submit"
        className="button"
        data-kind="primary"
        disabled={isSaving}
        data-testid="version-create"
      >
        {isSaving ? 'Saving…' : 'Save version'}
      </button>
    </form>
  )
}

interface VersionRowProps {
  documentId: string
  version: Version
  isOpen: boolean
  canWrite: boolean
  onOpen: () => void
  onRenamed: (version: Version) => void
  onDelete: () => void
}

const VersionRow = (props: VersionRowProps) => {
  const { documentId, version, isOpen, canWrite, onOpen, onRenamed, onDelete } = props
  const [isRenaming, setRenaming] = useState(false)
  const time = clockTime(version.createdAt)

  const rename = async (label: string) => {
    const renamed = await attempt('The version wasn’t renamed.', () =>
      api.renameVersion(documentId, version.id, label),
    )
    if (renamed) onRenamed(renamed)
  }

  return (
    <li className="version" data-active={isOpen} data-testid="version">
      {isRenaming ? (
        <InlineEdit
          value={version.label ?? ''}
          label="Name of this version"
          maxLength={MAX_LABEL}
          testId="version-rename-input"
          onSave={label => void rename(label)}
          onDone={() => setRenaming(false)}
        />
      ) : (
        <button
          type="button"
          className="version-open"
          aria-pressed={isOpen}
          data-testid="version-open"
          onClick={onOpen}
        >
          <strong>{version.label ?? time}</strong>
          <small>
            {version.label && `${time} `}
            {version.author && `by ${version.author}`}
          </small>
        </button>
      )}
      {canWrite && !isRenaming && (
        <span className="row-actions">
          <IconButton
            label={`Rename version from ${time}`}
            testId="version-rename"
            onClick={() => setRenaming(true)}
          >
            <Pencil />
          </IconButton>
          <IconButton
            label={`Delete version from ${time}`}
            testId="version-delete"
            onClick={onDelete}
          >
            <Trash2 />
          </IconButton>
        </span>
      )}
    </li>
  )
}
