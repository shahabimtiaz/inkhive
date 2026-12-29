import { ArrowLeft, GitCompare } from 'lucide-react'
import { type FormEvent, useRef } from 'react'
import type { Answer, Source } from '../api/types'
import { useStore } from '../lib/store'
import { ask, contradictions } from '../services'
import { QuotationText } from './quotation-text'
import { Cell } from './ui/cells'
import { IconButton } from './ui/icon-button'

/** Answers a question from the documents. Everything a model wrote is shown as plain text. */
export const AskPanel = () => {
  const { draft, asked, status, answer, error } = useStore(ask)
  const isLoading = status === 'loading'

  const submit = (event?: FormEvent) => {
    event?.preventDefault()
    if (!isLoading) void ask.ask(draft)
  }

  return (
    <section className="ask" aria-label="Ask your documents" data-testid="ask-panel">
      <div className="ask-head">
        <IconButton label="Back to the document list" testId="ask-close" onClick={ask.close}>
          <ArrowLeft />
        </IconButton>
        <h2>Ask your documents</h2>
      </div>
      <form className="ask-form" onSubmit={submit}>
        <textarea
          className="field"
          rows={2}
          maxLength={1_000}
          aria-label="Your question"
          placeholder="What would you like to know?"
          autoFocus
          data-testid="ask-input"
          value={draft}
          onChange={event => ask.write(event.target.value)}
          onKeyDown={event => {
            // Enter also confirms a word while writing Japanese or Chinese.
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            submit()
          }}
        />
        {isLoading ? (
          // With a key each, or React turns this button into the other one during the click, which then
          // sends the form.
          <button
            key="cancel"
            type="button"
            className="button"
            data-testid="ask-cancel"
            onClick={ask.cancel}
          >
            Cancel
          </button>
        ) : (
          <button
            key="ask"
            type="submit"
            className="button"
            data-kind="primary"
            disabled={!draft.trim()}
            data-testid="ask-submit"
          >
            Ask
          </button>
        )}
      </form>
      <button
        type="button"
        className="button"
        data-testid="contradictions-open"
        onClick={contradictions.open}
      >
        <GitCompare /> Check for contradictions
      </button>

      <div className="ask-result" aria-live="polite" aria-busy={isLoading} data-status={status}>
        {status === 'idle' && (
          <p className="panel-empty">
            The answer shows the exact passages it comes from. Only documents you can open are used.
          </p>
        )}
        {status !== 'idle' && (
          <h3 className="ask-question" data-testid="ask-question">
            {asked}
          </h3>
        )}
        {isLoading && (
          <p className="ask-loading" data-testid="ask-loading">
            <Cell fill="half" /> Reading your documents. This can take a minute.
          </p>
        )}
        {status === 'error' && (
          <div className="panel-empty" data-testid="ask-error">
            <p>There is no answer this time. {error?.replace(/\.?$/, '.')}</p>
            <button type="button" className="button" onClick={() => void ask.ask(asked)}>
              Try again
            </button>
          </div>
        )}
        {answer && <AnswerView answer={answer} />}
      </div>
    </section>
  )
}

const AnswerView = ({ answer: { statements, sources, upToDate } }: { answer: Answer }) => {
  const list = useRef<HTMLOListElement>(null)

  const showSource = (number: number) => {
    const link = list.current?.querySelector<HTMLElement>(`[data-source="${number}"] a`)
    link?.focus({ preventScroll: true })
    link?.closest('li')?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <>
      {statements.length === 0 ? (
        <p className="panel-empty" data-testid="ask-not-found">
          Your documents don’t answer this question. Other words may help.
        </p>
      ) : (
        <div className="ask-answer" data-testid="ask-answer">
          {statements.map(({ text, sources: numbers }, index) => (
            <p key={index}>
              {text}{' '}
              {numbers.map(number => (
                <button
                  key={number}
                  type="button"
                  className="source-number"
                  aria-label={`Source ${number}`}
                  data-testid="ask-source-number"
                  onClick={() => showSource(number)}
                >
                  {number}
                </button>
              ))}
            </p>
          ))}
        </div>
      )}
      {!upToDate && (
        <p className="notice" data-testid="ask-indexing">
          Recent changes are still being indexed, so they may be missing from this answer.
        </p>
      )}
      {sources.length > 0 && (
        <>
          <h4>Sources</h4>
          <ol className="sources" ref={list}>
            {sources.map(source => (
              <SourceCard key={source.number} source={source} />
            ))}
          </ol>
        </>
      )}
    </>
  )
}

const SourceCard = ({ source }: { source: Source }) => {
  const { number, title } = source
  return (
    <li className="source" data-source={number} data-testid="ask-source">
      <p className="source-title">
        <span className="source-number" aria-hidden="true">
          {number}
        </span>
        <strong>{title}</strong>
      </p>
      <QuotationText {...source} />
    </li>
  )
}
