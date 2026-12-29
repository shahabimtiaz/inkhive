import assert from 'node:assert/strict'
import { test } from 'node:test'
import { prosemirrorJSONToYDoc, yDocToProsemirrorJSON } from '@tiptap/y-tiptap'
import { Schema } from 'prosemirror-model'
import * as Y from 'yjs'
import { appendContent, InvalidContentError, type NodeJson, parseDocument, readContent, replaceContent, toPlainText } from '../src/content/prosemirror.ts'
import { doc, paragraph } from './helpers.ts'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*', attrs: { textAlign: { default: null } } },
    heading: { group: 'block', content: 'inline*', attrs: { level: { default: 1 } } },
    image: { group: 'block', attrs: { src: { default: null }, width: { default: null } } },
    list: { group: 'block', content: 'paragraph+' },
    text: { group: 'inline' },
    hardBreak: { group: 'inline', inline: true },
  },
  marks: { bold: {}, link: { attrs: { href: {} } }, comment: { attrs: { threadId: {} }, excludes: '' } },
})

const rich: NodeJson = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Título 🎉' }] },
    {
      type: 'paragraph',
      attrs: { textAlign: 'center' },
      content: [
        { type: 'text', text: 'plain ' },
        { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
        { type: 'hardBreak' },
        { type: 'text', text: 'link', marks: [{ type: 'link', attrs: { href: 'https://example.test' } }] },
        {
          type: 'text',
          text: 'overlap',
          marks: [
            { type: 'comment', attrs: { threadId: 'a' } },
            { type: 'comment', attrs: { threadId: 'b' } },
          ],
        },
      ],
    },
    { type: 'list', content: [paragraph('one'), paragraph('two')] },
    { type: 'image', attrs: { src: '/a.png', width: 300 } },
  ],
}

const write = (content: NodeJson) => {
  const document = new Y.Doc()
  replaceContent(document, parseDocument(content))
  return document
}

test('content survives writing and reading', () => {
  assert.deepEqual(readContent(write(rich)), rich)
})

test('Tiptap reads what we write, and we read what Tiptap writes', () => {
  const normalize = (json: unknown) => schema.nodeFromJSON(json).toJSON()
  const fromUs = normalize(yDocToProsemirrorJSON(write(rich), 'default'))
  const fromTiptap = readContent(prosemirrorJSONToYDoc(schema, rich, 'default'))
  assert.deepEqual(fromUs, normalize(rich))
  assert.deepEqual(normalize(fromTiptap), normalize(rich))
})

test('replacing keeps the blocks that did not change', () => {
  const document = write(doc('a', 'b', 'c', 'd'))
  const before = document.getXmlFragment('default').toArray()
  replaceContent(document, parseDocument(doc('a', 'changed', 'new', 'd')))
  const after = document.getXmlFragment('default').toArray()
  assert.equal(after.length, 4)
  assert.equal(after[0], before[0])
  assert.equal(after[3], before[3])
  assert.equal(toPlainText(readContent(document)), 'a\nchanged\nnew\nd')
})

test('replacing handles repeated blocks, growing, shrinking and emptying', () => {
  const document = write(doc('x', 'x'))
  for (const texts of [['x'], ['x', 'x', 'x'], ['y', 'x'], [], ['z']]) {
    replaceContent(document, parseDocument(doc(...texts)))
    assert.equal(toPlainText(readContent(document)), texts.join('\n'))
  }
})

test('replacing with equal content changes nothing', () => {
  const document = write(rich)
  let updates = 0
  document.on('update', () => updates++)
  replaceContent(document, parseDocument(rich))
  assert.equal(updates, 0)
})

test('appending adds to the end', () => {
  const document = write(doc('a'))
  appendContent(document, parseDocument(doc('b')))
  assert.equal(toPlainText(readContent(document)), 'a\nb')
})

test('malformed content is refused', () => {
  let deep: object = { type: 'x' }
  for (let i = 0; i < 200; i++) deep = { type: 'x', content: [deep] }
  const bad = [
    null,
    [],
    'text',
    {},
    { type: 'paragraph' },
    { type: 'doc', content: 'x' },
    { type: 'doc', content: [{ type: 'text', text: '' }] },
    { type: 'doc', content: [{ type: 'text', text: 'a', marks: [{}] }] },
    { type: 'doc', content: [{ type: 'p', attrs: [] }] },
    { type: 'doc', content: [deep] },
  ]
  for (const value of bad) assert.throws(() => parseDocument(value), InvalidContentError)
})
