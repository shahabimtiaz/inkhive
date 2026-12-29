import type { Range } from '@tiptap/core'
import type { Version } from '../api/types'
import { createStore, type Store } from '../lib/store'
import type { SlashItem } from './slash-items'

export type Panel = 'outline' | 'comments' | 'versions'

export interface SlashMenuState {
  query: string
  items: SlashItem[]
  selected: number
  rect: () => DOMRect | null
  choose: (item: SlashItem) => void
}

export interface CommentDraft {
  /** Where the commented text is now, or null once somebody deleted it. */
  range: () => Range | null
  quote: string
}

/** What is open around one editor. Lives outside React so that extensions can change it too. */
export interface EditorUi {
  panel: Panel | null
  slashMenu: SlashMenuState | null
  editingLink: boolean
  insertingVideo: boolean
  commentDraft: CommentDraft | null
  activeThread: string | null
  previewedVersion: Version | null
}

export type EditorUiStore = Store<EditorUi>

export const createEditorUi = (): EditorUiStore =>
  createStore<EditorUi>({
    panel: null,
    slashMenu: null,
    editingLink: false,
    insertingVideo: false,
    commentDraft: null,
    activeThread: null,
    previewedVersion: null,
  })

export const patchUi = (ui: EditorUiStore, patch: Partial<EditorUi>) =>
  ui.set(current => ({ ...current, ...patch }))
