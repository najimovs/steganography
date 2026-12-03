import arrowUpRight from 'lucide-static/icons/arrow-up-right.svg?raw'
import picture from 'lucide-static/icons/image.svg?raw'
import book from 'lucide-static/icons/book-open.svg?raw'
import layers from 'lucide-static/icons/layers-2.svg?raw'
import scan from 'lucide-static/icons/scan-line.svg?raw'
import file from 'lucide-static/icons/file-text.svg?raw'
import folder from 'lucide-static/icons/folder-open.svg?raw'
import storage from 'lucide-static/icons/hard-drive.svg?raw'
import key from 'lucide-static/icons/key-round.svg?raw'
import eye from 'lucide-static/icons/eye.svg?raw'
import eyeOff from 'lucide-static/icons/eye-off.svg?raw'
import lock from 'lucide-static/icons/lock-keyhole.svg?raw'
import unlock from 'lucide-static/icons/lock-keyhole-open.svg?raw'
import download from 'lucide-static/icons/download.svg?raw'
import preview from 'lucide-static/icons/scan-eye.svg?raw'
import expand from 'lucide-static/icons/expand.svg?raw'
import left from 'lucide-static/icons/chevron-left.svg?raw'
import right from 'lucide-static/icons/chevron-right.svg?raw'
import minus from 'lucide-static/icons/minus.svg?raw'
import plus from 'lucide-static/icons/plus.svg?raw'
import shield from 'lucide-static/icons/shield-check.svg?raw'
import github from 'lucide-static/icons/github.svg?raw'
import close from 'lucide-static/icons/x.svg?raw'

const icons: Record<string, string> = {
  arrowUpRight, picture, book, layers, scan, file, folder, storage, key, eye, eyeOff, lock, unlock, download, preview, expand, left, right, minus, plus, shield, github, close,
}

export function loadIcons() {
  for (const element of document.querySelectorAll<HTMLElement>('[data-icon]')) {
    const name = element.dataset.icon!
    if (element.dataset.rendered === name) continue
    element.innerHTML = icons[name]
    element.dataset.rendered = name
    element.setAttribute('aria-hidden', 'true')
  }
}
