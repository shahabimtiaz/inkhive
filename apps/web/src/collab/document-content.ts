import type { NodeType, Schema } from '@tiptap/pm/model'
import * as Y from 'yjs'

/** The fragment name Tiptap's Collaboration extension uses by default. */
export const FRAGMENT = 'default'

/** Whether a reader would see anything: some text, or any block that is not a bare paragraph. */
export const hasVisibleContent = (fragment: Y.XmlFragment): boolean => {
  for (const child of fragment.toArray()) {
    if (child instanceof Y.XmlText) {
      if (child.length > 0) return true
    } else if (!(child instanceof Y.XmlElement) || child.nodeName !== 'paragraph') {
      return true
    } else if (hasVisibleContent(child)) {
      return true
    }
  }
  return false
}

export interface UnsupportedTypes {
  nodes: string[]
  marks: string[]
}

// y-prosemirror stores marks that may overlap themselves as `name--hash`.
const markName = (key: string) => /^(.*)--[a-zA-Z0-9+/=]{8}$/.exec(key)?.[1] ?? key

/**
 * Lists node and mark names in the shared document that this editor's schema does not have.
 * Mounting an editor on such a document would drop that content, for everybody.
 */
export const findUnsupportedTypes = (
  fragment: Y.XmlFragment,
  schema: Schema,
): UnsupportedTypes | null => {
  const nodes = new Set<string>()
  const marks = new Set<string>()

  const visitText = (text: Y.XmlText) => {
    for (const part of text.toDelta() as { insert: unknown; attributes?: object }[]) {
      if (typeof part.insert !== 'string') nodes.add('embedded object')
      for (const key in part.attributes) {
        if (!schema.marks[markName(key)]) marks.add(markName(key))
      }
    }
  }
  const visit = (parent: Y.XmlFragment) => {
    for (const child of parent.toArray()) {
      if (child instanceof Y.XmlText) {
        if (parent === fragment) nodes.add('text outside a block')
        visitText(child)
      } else if (child instanceof Y.XmlElement) {
        if (!schema.nodes[child.nodeName]) nodes.add(child.nodeName)
        visit(child)
      } else {
        nodes.add('embedded object')
      }
    }
  }
  visit(fragment)

  if (nodes.size === 0 && marks.size === 0) return null
  return { nodes: [...nodes].sort(), marks: [...marks].sort() }
}

const acceptsChildren = (type: NodeType, children: NodeType[]): boolean => {
  let match = type.contentMatch
  for (const child of children) {
    const next = match.matchType(child)
    if (!next) return false
    match = next
  }
  return match.validEnd
}

/**
 * Removes elements whose children do not fit the schema, such as a list left without items when
 * two people each deleted one of its last two items at the same time. Only elements that hold no
 * content go, unless `discardContent` is set. Returns whether the document fits afterwards.
 */
export const repairStructure = (
  fragment: Y.XmlFragment,
  schema: Schema,
  { discardContent = false } = {},
): boolean => {
  const textType = schema.nodes.text
  let complete = true

  const childTypes = (parent: Y.XmlFragment): NodeType[] => {
    const types: NodeType[] = []
    // Backwards, so that a removal does not shift the children still to visit.
    for (let index = parent.length - 1; index >= 0; index -= 1) {
      const child = parent.get(index)
      if (child instanceof Y.XmlText) {
        if (child.length > 0 && textType) types.unshift(textType)
        continue
      }
      if (!(child instanceof Y.XmlElement)) continue
      const type = schema.nodes[child.nodeName]
      if (!type) {
        complete = false
        continue
      }
      if (acceptsChildren(type, childTypes(child))) {
        types.unshift(type)
      } else if (discardContent || !hasContentInside(child, schema)) {
        parent.delete(index, 1)
      } else {
        complete = false
        types.unshift(type)
      }
    }
    return types
  }

  fragment.doc?.transact(() => {
    childTypes(fragment)
    // The document itself needs a block; the editor stays paused on a fragment emptied to nothing.
    if (fragment.length === 0) fragment.insert(0, [new Y.XmlElement('paragraph')])
  })
  return complete
}

const hasContentInside = (element: Y.XmlFragment, schema: Schema): boolean =>
  element.toArray().some(child => {
    if (child instanceof Y.XmlText) return child.length > 0
    if (!(child instanceof Y.XmlElement)) return true
    return schema.nodes[child.nodeName]?.isLeaf || hasContentInside(child, schema)
  })
