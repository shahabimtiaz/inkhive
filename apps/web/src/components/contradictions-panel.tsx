import { ArrowLeft } from 'lucide-react'
import type { Contradiction } from '../api/types'
import { useStore } from '../lib/store'
import { contradictions } from '../services'
import { QuotationText } from './quotation-text'
import { Cell } from './ui/cells'
import { IconButton } from './ui/icon-button'

/** Shows where documents contradict each other. Everything a model wrote is shown as plain text. */
export const ContradictionsPanel = () => {
  const { status, done, total, found, upToDate, isComplete, error } = useStore(contradictions)
  const pairs = (count: number) => `${count} ${count === 1 ? 'pair' : 'pairs'} of related passages`

  return (
    <section
      className="ask contradictions"
      aria-label="Contradictions"
      data-testid="contradictions-panel"
    >
      <div className="ask-head">
        <IconButton label="Back to questions" testId="contradictions-close" onClick={contradictions.close}>
          <ArrowLeft />
        </IconButton>
        <h2>Contradictions</h2>
        {status === 'loading' ? (
          <button
            key="cancel"
            type="button"
            className="button"
            data-testid="contradictions-cancel"
            onClick={contradictions.cancel}
          >
            Stop
          </button>
        ) : (
          <button
            key="again"
            type="button"
            className="button"
            data-testid="contradictions-again"
            onClick={() => void contradictions.start()}
          >
            Check again
          </button>
        )}
      </div>

      <div className="ask-result" aria-busy={status === 'loading'} data-status={status}>
        {status === 'loading' && (
          <div className="contradictions-progress" data-testid="contradictions-progress">
            <p className="ask-loading">
              <Cell fill="half" />
              {total === null ? 'Looking for related passages' : `Compared ${done} of ${pairs(total)}`}
            </p>
            {total !== null && <progress value={done} max={total} aria-label="Progress" />}
          </div>
        )}
        {status === 'stopped' && (
          <div className="notice" data-testid="contradictions-stopped">
            <p>{total === null ? 'Stopped.' : `Stopped after ${done} of ${pairs(total)}.`}</p>
            <div>
              <button type="button" className="button" onClick={() => void contradictions.resume()}>
                Continue
              </button>
            </div>
          </div>
        )}
        {status === 'error' && (
          <div className="notice" role="alert" data-testid="contradictions-error">
            <p>
              {total === null ? 'The check didn’t start.' : `Only ${done} of ${pairs(total)} were compared.`}{' '}
              {error?.replace(/\.?$/, '.')}
            </p>
            <div>
              <button type="button" className="button" onClick={() => void contradictions.resume()}>
                Try again
              </button>
            </div>
          </div>
        )}
        <p className="contradictions-summary" aria-live="polite" data-testid="contradictions-summary">
          {status === 'ready' &&
            (total === 0
              ? 'There are no related passages to compare yet.'
              : `${found.length === 0 ? 'No contradictions found' : `${found.length} possible ${found.length === 1 ? 'contradiction' : 'contradictions'}`} in ${pairs(total ?? 0)}.`)}
        </p>
        {status === 'ready' && total !== 0 && (
          <p className="hint">
            An AI model compared the passages that are most alike. It can miss something or be wrong, so
            read both sides.
          </p>
        )}
        {!isComplete && (
          <p className="notice" data-testid="contradictions-partial">
            There is a lot of text here, so only the newest passages were considered.
          </p>
        )}
        {!upToDate && (
          <p className="notice" data-testid="contradictions-indexing">
            Some text changed a moment ago and may be missing. Check again in a minute.
          </p>
        )}
        {found.length > 0 && (
          <ol className="contradiction-list">
            {found.map((contradiction, index) => (
              <ContradictionCard key={index} contradiction={contradiction} />
            ))}
          </ol>
        )}
      </div>
    </section>
  )
}

const ContradictionCard = ({ contradiction: { text, quotes } }: { contradiction: Contradiction }) => (
  <li data-testid="contradiction">
    <p className="contradiction-text">{text}</p>
    <div className="contradiction-sides">
      {quotes.map((quotation, index) => (
        <div key={index} className="source" data-testid="contradiction-side">
          <p className="source-title">
            <strong>{quotation.title}</strong>
          </p>
          <QuotationText {...quotation} />
        </div>
      ))}
    </div>
  </li>
)
