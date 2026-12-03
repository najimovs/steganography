import markup from './home-page.html?raw'
import './home.css'
import { loadIcons } from './icons'
import { mountBannerScene } from './scenes/player'

const modules = [
  {
    id: 'image', icon: 'layers', type: 'Image steganography',
    lines: ['An image', 'within an image.'], link: 'Open image workspace',
    description: 'Watch a secret image dissolve into the pixels of a cover image. One PNG carries both.',
    legend: ['Cover image', 'Secret image'], colors: ['#a7b4a1', '#d98b56'],
    alt: 'A mountain photograph and a desert photograph separate into rotating tiles, then merge into one image.',
  },
  {
    id: 'pdf', icon: 'file', type: 'Document steganography',
    lines: ['A message', 'beneath the page.'], link: 'Open PDF workspace',
    description: 'Follow a private message into a compressed PDF stream. The public page keeps its original appearance.',
    legend: ['Public page', 'Secret text'], colors: ['#b6b5c0', '#c9a2ef'],
    alt: 'Letters travel in an arc into the layers of a typeset document while its visible page stays intact.',
  },
  {
    id: 'payload', icon: 'key', type: 'Keyed steganography',
    lines: ['A secret', 'among the pixels.'], link: 'Open payload workspace',
    description: 'Follow encrypted text into scattered pixels. The same key finds those positions and recovers the payload.',
    legend: ['Carrier pixels', 'Keyed path'], colors: ['#b99576', '#ffb66c'],
    alt: 'Glowing letters branch into separate paths and settle into individual pixels on a desert photograph.',
  },
] as const

export function mountHomePage(root: HTMLElement) {
  root.innerHTML = markup
  const stack = root.querySelector<HTMLElement>('.exhibit-stack')!
  const template = root.querySelector<HTMLTemplateElement>('#exhibit-template')!
  for (const item of modules) {
    const exhibit = template.content.firstElementChild!.cloneNode(true) as HTMLElement
    const el = <T extends HTMLElement>(selector: string) => exhibit.querySelector<T>(selector)!
    exhibit.dataset.demo = item.id
    const heading = el('h2')
    heading.id = 'demo-' + item.id + '-title'
    exhibit.setAttribute('aria-labelledby', heading.id)
    el('h2 span').textContent = item.lines[0]
    el('h2 em').textContent = item.lines[1]
    el('.exhibit-type span').textContent = item.type
    el('.exhibit-type [data-icon]').dataset.icon = item.icon
    el('.exhibit-description').textContent = item.description
    const link = el<HTMLAnchorElement>('[data-open]')
    link.href = '#/' + item.id
    el('[data-open] span').textContent = item.link
    const stage = el('[data-stage]')
    stage.setAttribute('aria-label', item.alt)
    for (let i = 0; i < item.legend.length; i++) {
      const swatch = document.createElement('span')
      swatch.style.setProperty('--swatch', item.colors[i])
      swatch.textContent = item.legend[i]
      el('.scene-legend').append(swatch)
    }
    stack.append(exhibit)
    mountBannerScene(stage, item.id)
  }
  loadIcons()
}
