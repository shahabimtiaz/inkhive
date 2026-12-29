import type { ReactNode } from 'react'
import { Cell } from './ui/cells'

interface StatusScreenProps {
  title: string
  children: ReactNode
  actions?: ReactNode
  testId: string
  isLoading?: boolean
}

export const StatusScreen = ({ title, children, actions, testId, isLoading }: StatusScreenProps) => (
  <div
    className="status-screen"
    role={isLoading ? 'status' : 'alert'}
    data-testid={testId}
    data-loading={isLoading || undefined}
  >
    <Cell fill={isLoading ? 'half' : 'none'} />
    <h1>{title}</h1>
    <div className="status-text">{children}</div>
    {actions && <div className="status-actions">{actions}</div>}
  </div>
)
