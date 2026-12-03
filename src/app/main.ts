import '@fontsource-variable/space-grotesk/wght.css'
import '@fontsource/instrument-serif/latin-400-italic.css'
import './style.css'
import './shell.css'
import './task-desk.css'
import { loadIcons } from './icons'
import { startRouter } from './router'

const guide = document.querySelector<HTMLDialogElement>('#guide')!
document.getElementById('guide-open')!.onclick = () => guide.showModal()
document.getElementById('guide-close')!.onclick = () => guide.close()
guide.onclick = event => {
  if (event.target !== guide) return
  const bounds = guide.getBoundingClientRect()
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) guide.close()
}

loadIcons()
startRouter(page => {
  if (guide.open) guide.close()
  for (const section of guide.querySelectorAll<HTMLElement>('[data-guide]')) {
    section.hidden = section.dataset.guide !== page
  }
})
