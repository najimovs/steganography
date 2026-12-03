import markup from './image-page.html?raw'
import './image-page.css'
import { loadIcons } from './icons'
import type { ImageInfo } from './image.worker'
import { runImageWorker } from './image-client'
import { playPixelMerge } from './scenes/pixel-merge'

type Role = 'cover' | 'secret'
type Mode = 'embed' | 'extract'
type Selection = {
  file?: File
  info?: ImageInfo
  preview?: string
  capacity?: number
  loading?: AbortController
  error?: string
}

const accepted = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp'
const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KiB'
  return (bytes / 1024 ** 2).toFixed(1) + ' MiB'
}

function metadata(info: ImageInfo) {
  return [info.type.slice(6).toUpperCase(), info.width + ' × ' + info.height, size(info.size)].join(' · ')
}

export function mountImagePage(root: HTMLElement): void {
  root.innerHTML = markup
  const el = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#image-' + id)!
  const form = el<HTMLFormElement>('form')
  const password = el<HTMLInputElement>('password')
  const download = el<HTMLAnchorElement>('download')
  const submit = el<HTMLButtonElement>('submit')
  const stage = el('merge-stage')
  const sources: Record<Role, Selection> = { cover: {}, secret: {} }
  let mode: Mode = 'embed'
  let job: AbortController | undefined
  let output: { file: File; preview: string; href: string } | undefined
  let message = ''

  function clearResult() {
    job?.abort()
    job = undefined
    stage.replaceChildren()
    if (output) {
      el<HTMLImageElement>('preview').removeAttribute('src')
      download.removeAttribute('href')
      URL.revokeObjectURL(output.preview)
      URL.revokeObjectURL(output.href)
      output = undefined
    }
    message = ''
  }

  function clearSlot(role: Role) {
    const previous = sources[role]
    previous.loading?.abort()
    if (previous.preview) URL.revokeObjectURL(previous.preview)
    sources[role] = {}
  }

  function showPassword(visible: boolean) {
    password.type = visible ? 'text' : 'password'
    el('reveal').setAttribute('aria-label', visible ? 'Hide password' : 'Show password')
    el('reveal').setAttribute('aria-pressed', String(visible))
    el('reveal').querySelector<HTMLElement>('[data-icon]')!.dataset.icon = visible ? 'eyeOff' : 'eye'
  }

  function refresh() {
    const embedding = mode === 'embed'
    const { cover, secret } = sources
    el('embed-mode').setAttribute('aria-pressed', String(embedding))
    el('extract-mode').setAttribute('aria-pressed', String(!embedding))
    el('secret-drop').hidden = !embedding
    el('inputs').classList.toggle('single', !embedding)
    el('cover-label').textContent = embedding ? 'Cover image' : 'Encoded PNG'
    el<HTMLInputElement>('cover-file').accept = embedding ? accepted : 'image/png,.png'
    for (const role of ['cover', 'secret'] as const) {
      const source = sources[role]
      const picker = el(role + '-browse')
      picker.setAttribute('aria-busy', String(!!source.loading))
      const label = role === 'secret' ? 'image B to hide' : embedding ? 'cover image A' : 'encoded PNG'
      picker.setAttribute('aria-label', source.file ? 'Replace ' + label + ', ' + source.file.name : 'Choose ' + label)
      el(role + '-name').textContent = source.file?.name || (role === 'secret' ? 'Choose image B' : embedding ? 'Choose image A' : 'Choose PNG')
      el(role + '-meta').textContent = source.loading ? 'Reading image…' : source.info ? metadata(source.info)
        : role === 'cover' && !embedding ? 'PNG' : 'PNG, JPEG or WebP'
      const thumb = el<HTMLImageElement>(role + '-thumb')
      thumb.hidden = !source.preview
      if (source.preview && thumb.getAttribute('src') !== source.preview) thumb.src = source.preview
      if (!source.preview) thumb.removeAttribute('src')
    }

    const capacity = cover.capacity
    const used = secret.file?.size ?? 0
    const excess = capacity !== undefined && used > capacity
    const spaceError = capacity === 0 ? 'This cover has too few fully opaque pixels. Choose a larger, opaque image.'
      : excess ? 'Choose a smaller image B or a larger cover. B exceeds the available space by ' + size(used - capacity!) + '.' : ''
    el('space').hidden = !embedding || capacity === undefined
    el('capacity').textContent = capacity === undefined ? '' : (secret.file ? size(used) + ' / ' : '') + size(capacity)
    el('capacity').title = capacity === undefined ? '' : capacity.toLocaleString() + ' usable bytes'
    el('usage').style.width = (excess ? 100 : capacity ? 100 * used / capacity : 0) + '%'
    el('usage').classList.toggle('over', excess)
    el('capacity-hint').textContent = spaceError
    el('capacity-hint').hidden = !spaceError
    password.placeholder = embedding ? 'Choose a password' : 'Enter the original password'
    submit.disabled = !!job || !password.value || !cover.info || !capacity || (embedding && (!secret.info || excess))
    submit.querySelector<HTMLElement>('[data-icon]')!.dataset.icon = embedding ? 'lock' : 'unlock'
    submit.querySelector('span')!.textContent = embedding ? 'Hide image' : 'Recover image'
    const error = cover.error || (embedding ? secret.error : '') || message || (!embedding && capacity === 0 ? spaceError : '')
    el('feedback').textContent = error
    el('feedback').hidden = !error
    el('feedback').dataset.kind = 'error'
    form.hidden = !!job || !!output
    el('processing').hidden = !job
    stage.hidden = !embedding
    el('results').hidden = !output
    el('open-result').hidden = !embedding
    loadIcons()
  }

  async function select(role: Role, file: File) {
    clearResult()
    clearSlot(role)
    const loading = new AbortController()
    const slot = sources[role]
    slot.loading = loading
    slot.file = file
    refresh()
    try {
      const result = await runImageWorker({ kind: 'inspect', file, carrier: role === 'cover', pngOnly: role === 'cover' && mode === 'extract' }, loading.signal)
      if (loading.signal.aborted || result.kind !== 'inspect') return
      slot.info = result.info
      slot.capacity = result.capacity
      slot.preview = URL.createObjectURL(result.thumbnail)
    } catch (error) {
      if (!loading.signal.aborted) slot.error = error instanceof Error ? error.message : 'Could not open the image.'
    } finally {
      if (!loading.signal.aborted) { slot.loading = undefined; refresh() }
    }
  }

  function changeMode(next: Mode, file?: File) {
    if (next === mode) return
    const nextFile = file ?? sources.cover.file
    clearResult()
    clearSlot('secret')
    clearSlot('cover')
    mode = next
    const embedding = next === 'embed'
    el('workspace-heading').innerHTML = embedding ? 'Hide an <em>image.</em>' : 'Recover an <em>image.</em>'
    el('description').textContent = embedding ? 'Choose two images. The cover carries the second image inside its pixels.'
      : 'Open the saved PNG with its password to recover the original image.'
    password.value = ''
    showPassword(false)
    if (nextFile) void select('cover', nextFile)
    else refresh()
  }

  for (const role of ['cover', 'secret'] as const) {
    const input = el<HTMLInputElement>(role + '-file')
    el(role + '-browse').onclick = () => input.click()
    input.onchange = () => {
      const file = input.files?.[0]
      input.value = ''
      if (file) void select(role, file)
    }
    const zone = el(role + '-drop')
    zone.ondragover = event => { event.preventDefault(); zone.classList.add('dragging') }
    zone.ondragleave = () => zone.classList.remove('dragging')
    zone.ondrop = event => {
      event.preventDefault()
      zone.classList.remove('dragging')
      const file = event.dataTransfer?.files[0]
      if (file) void select(role, file)
    }
  }
  el('embed-mode').onclick = () => changeMode('embed')
  el('extract-mode').onclick = () => changeMode('extract', output?.file)
  el('open-result').onclick = () => { changeMode('extract', output?.file); password.focus() }
  el('edit').onclick = () => { clearResult(); refresh(); el('cover-browse').focus() }
  el('cancel').onclick = () => { clearResult(); refresh(); submit.focus() }
  new MutationObserver(() => {
    if (root.hidden && job) { clearResult(); refresh() }
  }).observe(root, { attributes: true, attributeFilter: ['hidden'] })
  password.oninput = () => { message = ''; refresh() }
  el('reveal').onclick = () => { showPassword(password.type !== 'text'); loadIcons() }

  form.onsubmit = async event => {
    event.preventDefault()
    if (submit.disabled || !sources.cover.file) return
    clearResult()
    const active = new AbortController()
    job = active
    const file = sources.cover.file
    const embedding = mode === 'embed'
    const phase = el('phase')
    el('operation').textContent = embedding ? 'Merging images' : 'Recovering image'
    phase.textContent = embedding ? 'Opening both images…' : 'Checking the password…'
    refresh()
    el('operation').focus()
    try {
      const work = runImageWorker(embedding
        ? { kind: 'embed', file, secret: sources.secret.file!, password: password.value }
        : { kind: 'extract', file, password: password.value }, active.signal)
      let fileReady = false
      const animation = embedding ? playPixelMerge(stage,
        { carrier: sources.cover.preview!, secret: sources.secret.preview! }, active.signal,
        text => { if (job === active) phase.textContent = text })
        .then(() => { if (job === active && !fileReady) phase.textContent = 'Finishing PNG…' }) : undefined
      const [response] = await Promise.all([work.then(reply => { fileReady = true; return reply }), animation])
      if (active.signal.aborted || response.kind !== 'result') return
      const suffix = extension[response.info.type]
      const name = embedding ? file.name.replace(/\.[^./\\]+$/, '') + '-embedded.png' : 'recovered-image.' + suffix
      const result = new File([response.file], name, { type: response.info.type })
      output = { file: result, preview: URL.createObjectURL(response.thumbnail), href: URL.createObjectURL(result) }
      download.href = output.href
      download.download = name
      download.querySelector('span')!.textContent = 'Download ' + response.info.type.slice(6).toUpperCase()
      const image = el<HTMLImageElement>('preview')
      image.src = output.preview
      image.alt = embedding ? 'Finished cover PNG' : 'Recovered image'
      el('result-title').textContent = embedding ? 'Your PNG is ready.' : 'Image recovered.'
      el('result-name').textContent = name
      el('result-meta').textContent = metadata(response.info)
      password.value = ''
      showPassword(false)
    } catch (error) {
      if (!active.signal.aborted) message = error instanceof Error ? error.message : 'Could not process this image.'
    } finally {
      if (job === active) {
        job = undefined
        active.abort()
        stage.replaceChildren()
        refresh()
        if (!root.hidden) el(output ? 'result-title' : 'feedback').focus()
      }
    }
  }
  refresh()
}
