import { Image as BaseImage } from '@tiptap/extension-image'
import { isLocalImage } from '../links'

const note = (text: string) => {
  const element = document.createElement('div')
  element.className = 'image-note'
  element.textContent = text
  return element
}

/** Shows images stored on this server; for any other address it shows a note instead of loading it. */
export const Image = BaseImage.extend({
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('figure')
      dom.className = 'image'

      const render = (attrs: typeof node.attrs) => {
        const src = String(attrs.src ?? '')
        if (!isLocalImage(src, window.location.origin)) {
          dom.replaceChildren(note(`Image from another site, not loaded: ${src}`))
          return
        }
        const image = document.createElement('img')
        image.src = src
        image.alt = attrs.alt ?? ''
        if (attrs.title) image.title = attrs.title
        image.loading = 'lazy'
        image.decoding = 'async'
        image.addEventListener('error', () => {
          dom.replaceChildren(note(`This image can’t be loaded${attrs.alt ? `: ${attrs.alt}` : '.'}`))
        })
        dom.replaceChildren(image)
      }
      render(node.attrs)

      return {
        dom,
        update: next => {
          if (next.type !== node.type) return false
          if (next.attrs !== node.attrs) render(next.attrs)
          node = next
          return true
        },
      }
    }
  },
})
