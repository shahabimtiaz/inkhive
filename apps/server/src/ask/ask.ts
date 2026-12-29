import { accessTo, type Identity } from '../auth.ts'
import type { AskConfig, Config } from '../config.ts'
import { AppError, unavailable } from '../errors.ts'
import { log } from '../log.ts'
import { closeHosts, type DecodingEvent, decodingHost, type OnDocumentCrashed } from '../maintenance/decoding-host.ts'
import type { Maintenance } from '../maintenance/maintenance.ts'
import type { PassageRecord } from '../storage/storage.ts'
import type { WorkerHost } from '../worker-host.ts'
import { workerUrl } from '../worker-url.ts'
import { type Draft, draftAnswer } from './answers.ts'
import { findContradictions } from './contradictions.ts'
import { Indexer } from './indexer.ts'
import { ProviderError } from './provider.ts'
import type { Pair, RelatedPassages } from './related.ts'
import { findQuotes, searchableWords } from './words.ts'

/** A place in a document. */
export interface Quotation {
  documentId: string
  title: string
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
  /** False while recent changes are still missing from the search. */
  upToDate: boolean
}

/** What to compare to find contradictions. */
export interface Comparison extends RelatedPassages {
  /** False while recent changes are still missing from the pairs. */
  upToDate: boolean
}

export interface Contradiction {
  text: string
  quotes: [Quotation, Quotation]
}

const PASSAGES = 12
/** Each pair is a request to the model, which takes time and may cost money. */
const MAX_PAIRS = 40
const SEARCH_TIMEOUT_MS = 30_000
/** Less than the bundled proxy waits. */
const ANSWER_TIMEOUT_MS = 90_000
const MAX_QUESTIONS_AT_ONCE = 8
/** Counted separately, so that questions are still answered while somebody compares everything. */
const MAX_COMPARISONS_AT_ONCE = 8
/** Pairing many passages keeps the search thread busy for seconds, and questions need it too. */
const MAX_PAIRINGS_AT_ONCE = 3

/** Answers questions from the documents that the person asking may open, and finds contradictions in them. */
export class Ask {
  readonly #config: AskConfig
  readonly #maintenance: Maintenance
  /** Separate threads, so that nobody waits for an answer while a big document is indexed. */
  readonly #indexHost: WorkerHost<DecodingEvent>
  readonly #searchHost: WorkerHost<DecodingEvent>
  readonly #indexer: Indexer
  #questions = 0
  #pairings = 0
  #comparisons = 0

  constructor(config: Config & { ask: AskConfig }, maintenance: Maintenance, onDocumentCrashed: OnDocumentCrashed) {
    const host = (name: string) => decodingHost(name, workerUrl('./ask/worker'), config, onDocumentCrashed)
    this.#config = config.ask
    this.#maintenance = maintenance
    this.#indexHost = host('index')
    this.#searchHost = host('search')
    this.#indexer = new Indexer(config.ask, this.#indexHost)
  }

  async start(): Promise<void> {
    await Promise.all([this.#indexHost.start(), this.#searchHost.start()])
    this.#indexer.start()
  }

  async close(): Promise<void> {
    this.#indexer.close()
    await closeHosts([this.#indexHost, this.#searchHost])
  }

  documentsChanged = (): void => this.#indexer.changed()

  async answer(question: string, identity: Identity, signal: AbortSignal): Promise<Answer> {
    if (this.#questions >= MAX_QUESTIONS_AT_ONCE) throw unavailable('Many people are asking right now, try again in a moment')
    this.#questions++
    try {
      // Taken first: what is indexed while the answer is written does not help this answer.
      const { upToDate } = this.#indexer
      const found = await this.#searchHost.call<PassageRecord[]>('search', [question, PASSAGES, patternsOf(identity)], SEARCH_TIMEOUT_MS)
      const passages = found.filter((passage) => accessTo(identity, passage.documentId) !== null)
      if (passages.length === 0) return { statements: [], sources: [], upToDate }
      const draft = await this.#useModel(signal, (limited) => draftAnswer(this.#config.answers, question, passages, limited))
      return { ...(await this.#check(draft, passages)), upToDate }
    } finally {
      this.#questions--
    }
  }

  /** Finds passages about the same thing. Whether they contradict each other is for `compare` to find out. */
  async relatedPassages(identity: Identity): Promise<Comparison> {
    if (this.#pairings >= MAX_PAIRINGS_AT_ONCE) throw manyComparing()
    this.#pairings++
    try {
      const { upToDate } = this.#indexer
      const related = await this.#searchHost.call<RelatedPassages>('related', [MAX_PAIRS, patternsOf(identity)], SEARCH_TIMEOUT_MS)
      return { ...related, upToDate }
    } finally {
      this.#pairings--
    }
  }

  /** The contradictions between two passages. Null when one of them is gone or may not be opened. */
  async compare(pair: Pair, identity: Identity, signal: AbortSignal): Promise<Contradiction[] | null> {
    if (this.#comparisons >= MAX_COMPARISONS_AT_ONCE) throw manyComparing()
    this.#comparisons++
    try {
      const passages = await this.#searchHost.call<[PassageRecord, PassageRecord] | null>('readPair', [pair], SEARCH_TIMEOUT_MS)
      if (!passages?.every((passage) => accessTo(identity, passage.documentId) !== null)) return null
      const claimed = await this.#useModel(signal, (limited) => findContradictions(this.#config.answers, passages, limited))
      // Small models mix up the two passages, so what counts is where the words really are.
      const claims = claimed.map(({ quotes }) =>
        quotes.flatMap((quote, index) => {
          const passage = [passages[index]!, ...passages].find(({ text }) => findQuotes(text, [quote])[0] !== null)
          return passage ? [{ passage, quote }] : []
        }),
      )
      const written = await this.#findInDocuments(claims.flat())
      return claimed.flatMap(({ text }, index): Contradiction[] => {
        const [first, second] = claims[index]!.flatMap((claim): Quotation[] => {
          const { documentId, title, section } = claim.passage
          const quote = written.get(claim)
          return quote ? [{ documentId, title, section, quote }] : []
        })
        // The same words on both sides contradict nothing, whatever the model says.
        if (!first || !second || searchableWords(first.quote) === searchableWords(second.quote)) return []
        return [{ text, quotes: [first, second] }]
      })
    } finally {
      this.#comparisons--
    }
  }

  async #useModel<Result>(signal: AbortSignal, work: (limited: AbortSignal) => Promise<Result>): Promise<Result> {
    const timeout = AbortSignal.timeout(ANSWER_TIMEOUT_MS)
    try {
      return await work(AbortSignal.any([signal, timeout]))
    } catch (error) {
      if (signal.aborted) throw new AppError(499, 'cancelled', 'The question was cancelled')
      // What it was asked stays out of the log.
      log.warn('The model did not answer a question', { error })
      if (timeout.aborted) throw unavailable('The AI model took too long to answer, try again in a moment')
      if (error instanceof ProviderError && error.status === 429) {
        throw unavailable('The AI model is getting too many questions, try again in a moment')
      }
      throw unavailable('The AI model could not answer. If this keeps happening, tell the person who runs this workspace')
    }
  }

  /** Keeps only statements with a quote that is in its document right now. */
  async #check(draft: Draft, passages: PassageRecord[]): Promise<Pick<Answer, 'statements' | 'sources'>> {
    const claims = draft.statements.flatMap(({ quotes }, statement) =>
      quotes.flatMap(({ passage: number, quote }) => {
        const passage = passages[number - 1]
        return passage ? [{ statement, passage, quote }] : []
      }),
    )
    const written = await this.#findInDocuments(claims)

    const sources: Source[] = []
    const statements: Answer['statements'] = []
    draft.statements.forEach(({ text }, statement) => {
      const numbers = new Set<number>()
      for (const claim of claims) {
        const quote = written.get(claim)
        if (claim.statement !== statement || !quote) continue
        const { documentId, title, section } = claim.passage
        let source = sources.find((known) => known.documentId === documentId && known.quote === quote)
        if (!source) sources.push((source = { number: sources.length + 1, documentId, title, section, quote }))
        numbers.add(source.number)
      }
      if (numbers.size > 0) statements.push({ text, sources: [...numbers] })
    })
    return { statements, sources }
  }

  /** The exact words of each quote that is in its document right now. */
  async #findInDocuments<Claim extends { passage: PassageRecord; quote: string }>(claims: Claim[]): Promise<Map<Claim, string>> {
    const written = new Map<Claim, string>()
    await Promise.all(
      [...new Set(claims.map((claim) => claim.passage.documentId))].map(async (documentId) => {
        const own = claims.filter((claim) => claim.passage.documentId === documentId)
        try {
          const quotes = await this.#maintenance.findQuotes(documentId, own.map((claim) => claim.quote))
          own.forEach((claim, index) => {
            const quote = quotes[index]
            if (quote) written.set(claim, quote)
          })
        } catch (error) {
          // Deleted in the meantime, for example. What cannot be checked is not shown.
          log.warn('Could not check the quotes of an answer', { documentId, error })
        }
      }),
    )
    return written
  }
}

const manyComparing = () => unavailable('Many people are looking for contradictions right now, try again in a moment')

/** The documents to search. Undefined means all. */
const patternsOf = (identity: Identity) => (identity.admin ? undefined : [...identity.write, ...identity.read])
