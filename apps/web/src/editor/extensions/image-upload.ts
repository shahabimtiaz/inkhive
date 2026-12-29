import { Extension, type Editor } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'

export interface ImageUploadOptions {
  upload: (file: File, signal: AbortSignal) => Promise<{ url: string }>
  describeError: (error: unknown) => string
}

interface Upload {
  file: File
  pos: number
  error: string | null
}

type Uploads = ReadonlyMap<string, Upload>
type Action =
  | { type: 'add'; id: string; upload: Upload }
  | { type: 'fail'; id: string; error: string }
  | { type: 'retry'; id: string }
  | { type: 'remove'; id: string }

const key = new PluginKey<Uploads>('imageUpload')

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    imageUpload: {
      /** Uploads images and puts them at `pos`, or at the selection. */
      uploadImages: (files: File[], pos?: number) => ReturnType
    }
  }
}

const reduce = (uploads: Uploads, action: Action): Uploads => {
  const next = new Map(uploads)
  if (action.type === 'add') {
    next.set(action.id, action.upload)
  } else if (action.type === 'remove') {
    next.delete(action.id)
  } else {
    const upload = next.get(action.id)
    if (upload) next.set(action.id, { ...upload, error: action.type === 'fail' ? action.error : null })
  }
  return next
}

const imagesIn = (data: DataTransfer | null) =>
  [...(data?.files ?? [])].filter(file => file.type.startsWith('image/'))

const button = (label: string, onClick: () => void) => {
  const element = document.createElement('button')
  element.type = 'button'
  element.textContent = label
  element.addEventListener('click', onClick)
  return element
}

/**
 * Uploads images that are picked, pasted or dropped. While an upload runs, or after it failed, a
 * note only this person sees holds its place; the document gets the image once it is stored.
 */
export const ImageUpload = Extension.create<ImageUploadOptions, { aborter: AbortController }>({
  name: 'imageUpload',

  addOptions() {
    return {
      upload: () => Promise.reject(new Error('No upload handler')),
      describeError: String,
    }
  },

  addStorage() {
    return { aborter: new AbortController() }
  },

  onDestroy() {
    this.storage.aborter.abort()
  },

  addCommands() {
    return {
      uploadImages:
        (files, pos) =>
        ({ editor, state, dispatch }) => {
          if (!editor.isEditable || files.length === 0) return false
          if (dispatch) {
            const at = pos ?? state.selection.to
            queueMicrotask(() => {
              for (const file of files) startUpload(editor, file, at, this.options, this.storage)
            })
          }
          return true
        },
    }
  },

  addProseMirrorPlugins() {
    const { editor, options, storage } = this

    const renderNote = (view: EditorView, id: string, upload: Upload) => {
      const dom = document.createElement('div')
      dom.className = 'upload-note'
      dom.dataset.testid = upload.error ? 'upload-error' : 'upload-progress'
      dom.setAttribute('role', upload.error ? 'alert' : 'status')
      dom.contentEditable = 'false'
      const text = document.createElement('span')
      text.textContent = upload.error
        ? `${upload.file.name} wasn’t uploaded. ${upload.error}`
        : `Uploading ${upload.file.name}…`
      dom.append(text)
      if (upload.error) {
        dom.append(
          button('Try again', () => {
            dispatchAction(view, { type: 'retry', id })
            void runUpload(editor, id, upload.file, options, storage)
          }),
          button('Dismiss', () => dispatchAction(view, { type: 'remove', id })),
        )
      }
      return dom
    }

    return [
      new Plugin<Uploads>({
        key,
        state: {
          init: () => new Map(),
          apply: (tr, uploads) => {
            const action = tr.getMeta(key) as Action | undefined
            let next = uploads
            if (tr.docChanged && uploads.size > 0) {
              next = new Map(
                [...uploads].map(([id, upload]) => [
                  id,
                  { ...upload, pos: tr.mapping.map(upload.pos) },
                ]),
              )
            }
            return action ? reduce(next, action) : next
          },
        },
        props: {
          decorations: state => {
            const uploads = key.getState(state)
            if (!uploads?.size) return null
            return DecorationSet.create(
              state.doc,
              [...uploads].map(([id, upload]) =>
                Decoration.widget(upload.pos, view => renderNote(view, id, upload), {
                  key: `${id}:${upload.error}`,
                  side: 1,
                  ignoreSelection: true,
                  stopEvent: () => true,
                }),
              ),
            )
          },
          handlePaste: (_view, event) => {
            const files = imagesIn(event.clipboardData)
            // Office apps put a picture of the text next to the text itself; prefer the text.
            if (event.clipboardData?.types.includes('text/html')) return false
            return editor.commands.uploadImages(files)
          },
          handleDrop: (view, event, _slice, moved) => {
            const files = imagesIn(event.dataTransfer)
            if (moved || files.length === 0) return false
            event.preventDefault()
            const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
            return editor.commands.uploadImages(files, pos)
          },
        },
      }),
    ]
  },
})

const dispatchAction = (view: EditorView, action: Action) =>
  view.dispatch(view.state.tr.setMeta(key, action).setMeta('addToHistory', false))

const startUpload = (
  editor: Editor,
  file: File,
  pos: number,
  options: ImageUploadOptions,
  storage: { aborter: AbortController },
) => {
  if (editor.isDestroyed) return
  const id = crypto.randomUUID()
  dispatchAction(editor.view, { type: 'add', id, upload: { file, pos, error: null } })
  void runUpload(editor, id, file, options, storage)
}

const runUpload = async (
  editor: Editor,
  id: string,
  file: File,
  options: ImageUploadOptions,
  storage: { aborter: AbortController },
) => {
  try {
    const { url } = await options.upload(file, storage.aborter.signal)
    const upload = editor.isDestroyed ? null : key.getState(editor.state)?.get(id)
    if (!upload) return
    dispatchAction(editor.view, { type: 'remove', id })
    const image = { type: 'image', attrs: { src: url, alt: file.name.replace(/\.[^.]+$/, '') } }
    const atEnd = editor.state.doc.resolve(upload.pos).after(1) === editor.state.doc.content.size
    editor.commands.insertContentAt(
      upload.pos,
      // Leaves somewhere to continue writing.
      atEnd ? [image, { type: 'paragraph' }] : image,
    )
  } catch (error) {
    if (editor.isDestroyed || storage.aborter.signal.aborted) return
    dispatchAction(editor.view, { type: 'fail', id, error: options.describeError(error) })
  }
}
