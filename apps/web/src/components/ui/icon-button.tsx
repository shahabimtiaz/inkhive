import type { ButtonHTMLAttributes } from 'react'

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  shortcut?: string
  pressed?: boolean
  testId?: string
}

export const IconButton = ({
  label,
  shortcut,
  pressed,
  testId,
  className = '',
  ...rest
}: IconButtonProps) => (
  <button
    type="button"
    className={`icon-button ${className}`}
    aria-label={label}
    aria-pressed={pressed}
    title={shortcut ? `${label} (${shortcut})` : label}
    data-testid={testId}
    {...rest}
  />
)
