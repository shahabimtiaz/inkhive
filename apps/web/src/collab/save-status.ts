export type ConnectionState = 'connecting' | 'connected' | 'offline'
export type SaveStatus = 'connecting' | 'saved' | 'saving' | 'delayed' | 'offline'

export interface SaveState {
  connection: ConnectionState
  /** Edits made here that the server has not confirmed. */
  unsynced: boolean
  /** Edits the server confirmed but has not reported as stored. */
  unstored: boolean
  /** The server could not store them yet. It keeps them and tries again. */
  delayed: boolean
}

export const saveStatus = ({ connection, unsynced, unstored, delayed }: SaveState): SaveStatus => {
  if (connection !== 'connected') return connection
  if (delayed) return 'delayed'
  return unsynced || unstored ? 'saving' : 'saved'
}
