import { prosemirrorJSONToYDoc } from '@tiptap/y-tiptap'
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import {
  findUnsupportedTypes,
  FRAGMENT,
  hasVisibleContent,
  repairStructure,
} from '../src/collab/document-content'
import { contentSchema } from '../src/editor/extensions/content'

const element = (name: string, ...children: (Y.XmlElement | Y.XmlText)[]) => {
  const node = new Y.XmlElement(name)
  node.insert(0, children)
  return node
}

const fragmentOf = (...children: (Y.XmlElement | Y.XmlText)[]) => {
  const fragment = new Y.Doc().getXmlFragment(FRAGMENT)
  fragment.insert(0, children)
  return fragment
}

const text = (value: string, attributes?: object) => {
  const node = new Y.XmlText()
  node.insert(0, value, attributes)
  return node
}

describe('hasVisibleContent', () => {
  it('sees nothing in an empty fragment or in blank paragraphs', () => {
    expect(hasVisibleContent(fragmentOf())).toBe(false)
    expect(hasVisibleContent(fragmentOf(element('paragraph'), element('paragraph', text(''))))).toBe(
      false,
    )
  })

  it('sees text and blocks that are not paragraphs', () => {
    expect(hasVisibleContent(fragmentOf(element('paragraph', text('a'))))).toBe(true)
    expect(hasVisibleContent(fragmentOf(element('paragraph'), element('horizontalRule')))).toBe(true)
  })
})

describe('findUnsupportedTypes', () => {
  it('accepts everything the editor itself can write, overlapping comments included', () => {
    const comment = (threadId: string) => ({ type: 'comment', attrs: { threadId } })
    const ydoc = prosemirrorJSONToYDoc(
      contentSchema,
      {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'both', marks: [comment('a'), comment('b'), { type: 'bold' }] },
            ],
          },
          { type: 'codeBlock', content: [{ type: 'text', text: 'x' }] },
        ],
      },
      FRAGMENT,
    )
    const fragment = ydoc.getXmlFragment(FRAGMENT)
    expect(fragment.toString()).toContain('comment--')
    expect(findUnsupportedTypes(fragment, contentSchema)).toBeNull()
  })

  it('finds unknown nodes at any depth, without repeating them', () => {
    const fragment = fragmentOf(
      element('blockquote', element('drawing'), element('drawing')),
      element('mathBlock', element('paragraph')),
    )
    expect(findUnsupportedTypes(fragment, contentSchema)).toEqual({
      nodes: ['drawing', 'mathBlock'],
      marks: [],
    })
  })

  it('finds unknown marks, with and without the suffix for overlapping marks', () => {
    const fragment = fragmentOf(
      element(
        'paragraph',
        text('a', { bold: {}, spoiler: {} }),
        text('b', { 'suggestion--Ab3/x+9=': {} }),
      ),
    )
    expect(findUnsupportedTypes(fragment, contentSchema)).toEqual({
      nodes: [],
      marks: ['spoiler', 'suggestion'],
    })
  })

  it('reports text without a block and embedded objects, which the editor cannot show', () => {
    expect(findUnsupportedTypes(fragmentOf(text('loose')), contentSchema)?.nodes).toEqual([
      'text outside a block',
    ])
    const embed = new Y.XmlText()
    embed.insertEmbed(0, { widget: 1 })
    expect(findUnsupportedTypes(fragmentOf(element('paragraph', embed)), contentSchema)?.nodes).toEqual(
      ['embedded object'],
    )
  })
})

describe('repairStructure', () => {
  it('leaves a sound document untouched', () => {
    const fragment = fragmentOf(
      element('bulletList', element('listItem', element('paragraph', text('a')))),
    )
    const before = Y.encodeStateVector(fragment.doc!)
    expect(repairStructure(fragment, contentSchema)).toBe(true)
    expect(Y.encodeStateVector(fragment.doc!)).toEqual(before)
  })

  it('removes a list that two people emptied together', () => {
    const fragment = fragmentOf(element('bulletList'), element('paragraph', text('kept')))
    expect(repairStructure(fragment, contentSchema)).toBe(true)
    expect(fragment.toString()).toBe('<paragraph>kept</paragraph>')
  })

  it('never leaves the document without a block', () => {
    const fragment = fragmentOf(element('bulletList'))
    expect(repairStructure(fragment, contentSchema)).toBe(true)
    expect(fragment.toString()).toBe('<paragraph></paragraph>')
  })

  it('keeps misplaced text unless told to discard it', () => {
    const fragment = fragmentOf(
      element('bulletList', element('paragraph', text('misplaced'))),
      element('paragraph'),
    )
    expect(repairStructure(fragment, contentSchema)).toBe(false)
    expect(fragment.toString()).toContain('misplaced')
    expect(repairStructure(fragment, contentSchema, { discardContent: true })).toBe(true)
    expect(fragment.toString()).toBe('<paragraph></paragraph>')
  })
})
