import { type FormEvent, useEffect, useState } from 'react'
import { ApiError, errorMessage } from '../api/client'
import type { ServerConfig } from '../api/types'
import { useStore } from '../lib/store'
import { api, auth } from '../services'
import { Comb, Logo } from './ui/cells'

type Config = { state: 'loading' } | { state: 'error' } | { state: 'ready'; config: ServerConfig }

export const LoginScreen = () => {
  const { expired } = useStore(auth)
  const [config, setConfig] = useState<Config>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let isCurrent = true
    api.config().then(
      loaded => isCurrent && setConfig({ state: 'ready', config: loaded }),
      () => isCurrent && setConfig({ state: 'error' }),
    )
    return () => {
      isCurrent = false
    }
  }, [attempt])

  return (
    <main className="login">
      <div className="login-side">
        <Logo />
        <div className="login-form">
          <h1>Write together, on your own server</h1>
          {expired && (
            <p className="notice" role="status" data-testid="session-expired">
              Your session has ended. Log in again to continue where you were. Changes you made are
              still on this device.
            </p>
          )}
          {config.state === 'loading' && <p className="hint">Connecting to the server…</p>}
          {config.state === 'error' && (
            <div role="alert">
              <p className="field-error">The server can’t be reached.</p>
              <button
                type="button"
                className="button"
                onClick={() => {
                  setConfig({ state: 'loading' })
                  setAttempt(count => count + 1)
                }}
              >
                Try again
              </button>
            </div>
          )}
          {config.state === 'ready' &&
            (config.config.loginEnabled ? (
              <PasswordForm />
            ) : (
              <div className="notice" data-testid="token-needed">
                <p>This workspace has no password login. Open it from the app it belongs to.</p>
                <p>
                  Setting it up? Link here with a signed token at the end of the address:{' '}
                  <code>#token=…</code>
                </p>
              </div>
            ))}
        </div>
      </div>
      <Comb />
    </main>
  )
}

const PasswordForm = () => {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isBusy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const { token, user } = await api.login(name.trim(), password)
      auth.logIn(token, user)
    } catch (reason) {
      const isWrong = reason instanceof ApiError && reason.status === 401
      setError(isWrong ? 'That is not the workspace password.' : errorMessage(reason))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={event => void submit(event)}>
      <label className="labelled">
        Your name
        <input
          className="field"
          required
          maxLength={100}
          autoComplete="name"
          data-testid="login-name"
          value={name}
          onChange={event => setName(event.target.value)}
        />
        <small className="hint">Others see it next to your cursor and comments.</small>
      </label>
      <label className="labelled">
        Workspace password
        <input
          className="field"
          type="password"
          required
          autoComplete="current-password"
          data-testid="login-password"
          value={password}
          onChange={event => setPassword(event.target.value)}
        />
      </label>
      {error && (
        <p className="field-error" role="alert" data-testid="login-error">
          {error}
        </p>
      )}
      <button
        type="submit"
        className="button"
        data-kind="primary"
        disabled={isBusy || !name.trim()}
        data-testid="login-submit"
      >
        {isBusy ? 'Logging in…' : 'Log in'}
      </button>
    </form>
  )
}
