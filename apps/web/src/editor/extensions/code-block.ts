import { getChangedRanges } from '@tiptap/core'
import { CodeBlock as BaseCodeBlock } from '@tiptap/extension-code-block'
import type { Node } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { common, createLowlight } from 'lowlight'

const lowlight = createLowlight(common)
export const codeLanguages = lowlight.listLanguages().sort()

/** Coloring a block costs time in proportion to its length, on every edit inside it. */
const MAX_HIGHLIGHTED_LENGTH = 50_000

type Hast = ReturnType<typeof lowlight.highlight>['children'][number]

const highlight = (block: Node, pos: number): Decoration[] => {
  const { language } = block.attrs
  if (!language || !lowlight.registered(language)) return []
  if (block.content.size > MAX_HIGHLIGHTED_LENGTH) return []

  const decorations: Decoration[] = []
  let offset = pos + 1
  const visit = (nodes: Hast[], classes: string[]) => {
    for (const node of nodes) {
      if (node.type === 'text') {
        const end = offset + node.value.length
        if (classes.length) {
          decorations.push(Decoration.inline(offset, end, { class: classes.join(' ') }))
        }
        offset = end
      } else if (node.type === 'element') {
        visit(node.children, [...classes, ...((node.properties.className as string[]) ?? [])])
      }
    }
  }
  visit(lowlight.highlight(language, block.textContent).children, [])
  return decorations
}

const key = new PluginKey<DecorationSet>('codeHighlight')

/** Code block with syntax colors. An edit re-colors only the blocks it touched. */
export const CodeBlock = BaseCodeBlock.extend({
  addProseMirrorPlugins() {
    const type = this.type
    return [
      ...(this.parent?.() ?? []),
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_config, { doc }) => {
            const decorations: Decoration[] = []
            doc.descendants((node, pos) => {
              if (node.type === type) decorations.push(...highlight(node, pos))
              return !node.isTextblock
            })
            return DecorationSet.create(doc, decorations)
          },
          apply: (tr, current) => {
            if (!tr.docChanged) return current
            let next = current.map(tr.mapping, tr.doc)
            for (const { newRange } of getChangedRanges(tr)) {
              const from = Math.max(0, newRange.from)
              const to = Math.min(tr.doc.content.size, newRange.to)
              tr.doc.nodesBetween(from, to, (node, pos) => {
                if (node.type === type) {
                  next = next
                    .remove(next.find(pos, pos + node.nodeSize))
                    .add(tr.doc, highlight(node, pos))
                }
                return !node.isTextblock
              })
            }
            return next
          },
        },
        props: { decorations: state => key.getState(state) },
      }),
    ]
  },
}).configure({ enableTabIndentation: true })
