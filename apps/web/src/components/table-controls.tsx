import type { Editor } from '@tiptap/core'
import {
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  FoldHorizontal,
  PanelTop,
  Rows3,
  Columns3,
  Trash2,
} from 'lucide-react'
import { IconButton } from './ui/icon-button'

const ACTIONS = [
  ['addRowBefore', 'Add row above', BetweenHorizontalEnd],
  ['addRowAfter', 'Add row below', BetweenHorizontalStart],
  ['deleteRow', 'Delete row', Rows3],
  ['addColumnBefore', 'Add column before', BetweenVerticalEnd],
  ['addColumnAfter', 'Add column after', BetweenVerticalStart],
  ['deleteColumn', 'Delete column', Columns3],
  ['mergeOrSplit', 'Merge or split cells', FoldHorizontal],
  ['toggleHeaderRow', 'Header row', PanelTop],
  ['deleteTable', 'Delete table', Trash2],
] as const

const DELETES = new Set<string>(['deleteRow', 'deleteColumn'])

export const TableControls = ({ editor }: { editor: Editor }) => (
  <>
    {ACTIONS.map(([command, label, Icon]) => (
      <IconButton
        key={command}
        label={label}
        testId={`table-${command}`}
        className={DELETES.has(command) ? 'struck' : ''}
        onClick={() => editor.chain().focus()[command]().run()}
      >
        <Icon />
      </IconButton>
    ))}
  </>
)
