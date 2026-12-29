import { Youtube as BaseYoutube } from '@tiptap/extension-youtube'
import { youtubeVideoId } from '../links'

/** Always embeds through youtube-nocookie.com, whatever address the document holds. */
export const Youtube = BaseYoutube.extend({
  renderMarkdown: node => String(node.attrs?.src ?? ''),

  renderHTML({ HTMLAttributes }) {
    const id = youtubeVideoId(HTMLAttributes.src)
    if (!id) return ['div', { 'data-youtube-video': '', class: 'image-note' }, 'Unknown video']
    const start = Number(HTMLAttributes.start) || 0
    return [
      'div',
      { 'data-youtube-video': '' },
      [
        'iframe',
        {
          src: `https://www.youtube-nocookie.com/embed/${id}${start ? `?start=${start}` : ''}`,
          title: 'YouTube video',
          loading: 'lazy',
          allowfullscreen: 'true',
          referrerpolicy: 'strict-origin-when-cross-origin',
        },
      ],
    ]
  },
}).configure({ addPasteHandler: false })
