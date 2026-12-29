import { eraseLocalCopies, unsyncedJournal } from './collab/local-copy'
import { confirm } from './components/ui/confirm'
import { navigate } from './lib/router'
import { auth, documentList } from './services'

/** Logs out and removes every document kept on this device. */
export const logOut = async () => {
  const count = unsyncedJournal.count()
  if (count > 0) {
    const yes = await confirm({
      title: 'Log out and lose changes?',
      body: `${count === 1 ? 'One document has' : `${count} documents have`} changes that never reached the server. Logging out removes them from this device.`,
      action: 'Log out anyway',
      danger: true,
    })
    if (!yes) return
  }
  // First closes the open document, which would otherwise keep its database busy.
  auth.logOut()
  documentList.reset()
  navigate('/')
  await eraseLocalCopies()
}
