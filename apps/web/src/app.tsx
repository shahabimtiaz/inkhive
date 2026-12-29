import { lazy, Suspense, useEffect } from 'react'
import { LoginScreen } from './components/login-screen'
import { StatusScreen } from './components/status-screen'
import { ConfirmHost } from './components/ui/confirm'
import { Toasts } from './components/ui/toasts'
import { useStore } from './lib/store'
import { api, auth } from './services'

// The editor is most of the code, and the login does not need it.
const Workspace = lazy(() => import('./components/workspace'))

export const App = () => {
  const { token, user } = useStore(auth)

  useEffect(() => {
    // Fills in the name for tokens that do not carry one. A refused token leads to the login.
    if (token) api.me().then(({ user: me }) => auth.setUser(me), () => undefined)
  }, [token])

  return (
    <>
      {token && user ? (
        <Suspense
          fallback={
            <StatusScreen title="Opening Inkhive" testId="app-loading" isLoading>
              Loading the editor…
            </StatusScreen>
          }
        >
          <Workspace key={user.id} user={user} />
        </Suspense>
      ) : (
        <LoginScreen />
      )}
      <Toasts />
      <ConfirmHost />
    </>
  )
}
