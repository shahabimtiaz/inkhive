import type { JSONContent } from '@tiptap/core'

export type Access = 'write' | 'read'

export interface Doc {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  sizeBytes: number
  status: 'ok' | 'quarantined'
  access: Access
}

export interface Version {
  id: string
  label: string | null
  author: string | null
  createdAt: string
  sizeBytes: number
  pinned: boolean
}

export interface User {
  id: string
  name: string
}

export interface ServerConfig {
  loginEnabled: boolean
  askEnabled: boolean
  maxUploadBytes: number
  version: string
}

export interface UploadedFile {
  id: string
  url: string
  name: string
  size: number
  type: string
}

export interface Quotation {
  documentId: string
  title: string
  /** The headings above the quote, outermost first. */
  section: string
  /** Exactly as it is written in the document. */
  quote: string
}

export interface Source extends Quotation {
  number: number
}

export interface Answer {
  /** Empty when the documents do not answer the question. */
  statements: { text: string; sources: number[] }[]
  sources: Source[]
  /** False while recent changes cannot be found yet. */
  upToDate: boolean
}

/** Pairs of passages that are worth comparing. */
export interface RelatedPassages {
  /** Closest first. */
  pairs: [number, number][]
  /** How many passages were considered, and how many there are. */
  compared: number
  total: number
  /** False while recent changes cannot be found yet. */
  upToDate: boolean
}

export interface Contradiction {
  text: string
  quotes: [Quotation, Quotation]
}

export interface DocumentPage {
  documents: Doc[]
  nextCursor: string | null
}

export type DocumentJson = JSONContent
