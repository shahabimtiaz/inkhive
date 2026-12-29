import type { Placement } from '@floating-ui/dom'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconButton, type IconButtonProps } from './icon-button'
import { useFloating } from './use-floating'

interface PanelProps {
  anchor: HTMLElement
  placement: Placement
  label: string
  role: 'dialog' | 'menu'
  onClose: () => void
  children: ReactNode
}

const focusable = 'button:not(:disabled), [href], input, select, textarea, [tabindex="0"]'

const PopoverPanel = ({ anchor, placement, label, role, onClose, children }: PanelProps) => {
  const ref = useFloating<HTMLDivElement>(() => anchor, placement)
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    const panel = ref.current
    panel?.querySelector<HTMLElement>(focusable)?.focus({ preventScroll: true })
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (!panel?.contains(target) && !anchor.contains(target)) close.current()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [anchor, ref])

  return createPortal(
    <div
      ref={ref}
      className="floating popover"
      role={role}
      aria-label={label}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onClose()
          anchor.focus()
        }
        if (role === 'menu') moveFocus(event)
      }}
    >
      {children}
    </div>,
    document.body,
  )
}

const moveFocus = (event: React.KeyboardEvent<HTMLElement>) => {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')]
  const current = items.indexOf(document.activeElement as HTMLElement)
  const next = {
    ArrowDown: (current + 1) % items.length,
    ArrowUp: (current - 1 + items.length) % items.length,
    Home: 0,
    End: items.length - 1,
  }[event.key]
  if (next === undefined) return
  event.preventDefault()
  items[next]?.focus()
}

interface PopoverProps extends Omit<IconButtonProps, 'onClick' | 'children'> {
  placement?: Placement
  role?: 'dialog' | 'menu'
  icon: ReactNode
  children: (close: () => void) => ReactNode
}

/** A button that opens a small panel next to it. */
export const Popover = ({
  placement = 'bottom-start',
  role = 'dialog',
  icon,
  children,
  ...button
}: PopoverProps) => {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const close = () => setAnchor(null)
  return (
    <>
      <IconButton
        {...button}
        aria-haspopup={role}
        aria-expanded={anchor !== null}
        onClick={event => {
          const target = event.currentTarget
          setAnchor(current => (current ? null : target))
        }}
      >
        {icon}
      </IconButton>
      {anchor && (
        <PopoverPanel
          anchor={anchor}
          placement={placement}
          label={button.label}
          role={role}
          onClose={close}
        >
          {children(close)}
        </PopoverPanel>
      )}
    </>
  )
}

interface MenuItemProps {
  icon?: ReactNode
  children: ReactNode
  onSelect: () => void
  danger?: boolean
  checked?: boolean
  testId?: string
}

export const MenuItem = ({ icon, children, onSelect, danger, checked, testId }: MenuItemProps) => (
  <button
    type="button"
    role={checked === undefined ? 'menuitem' : 'menuitemradio'}
    aria-checked={checked}
    className="menu-item"
    data-danger={danger || undefined}
    data-testid={testId}
    onClick={onSelect}
  >
    {icon}
    <span>{children}</span>
  </button>
)
