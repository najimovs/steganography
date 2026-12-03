import markup from './payload-page.html?raw'
import './document-desk.css'
import './payload-page.css'
import { loadIcons } from './icons'
import { runImageWorker } from './image-client'
import { attachPayloadMap } from './scenes/payload-map'
import { playPayloadOperation, type PayloadSource } from './scenes/payload-operation'
import { phraseGlyphs } from './scenes/text-phrase'
import type { ImageInfo } from './image.worker'
import { payloadContentOverhead, payloadContentSize, type PayloadContent } from '../payload/content'

type Mode = 'embed' | 'extract'
type Preview = { info: ImageInfo; url: string }
const accepted = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp'

function bytes(value: number) {
  if (value < 1024) return value + ' B'
  if (value < 1024 ** 2) return (value / 1024).toFixed(1) + ' KiB'
  return (value / 1024 ** 2).toFixed(1) + ' MiB'
}

export function mountPayloadPage(root: HTMLElement): void {
  root.innerHTML = markup
  const el = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#payload-' + id)!
  const text = el<HTMLTextAreaElement>('text')
  const key = el<HTMLInputElement>('key')
  const recovered = el<HTMLTextAreaElement>('recovered')
  const submit = el<HTMLButtonElement>('submit')
  const download = el<HTMLAnchorElement>('download')
  const image = el<HTMLImageElement>('preview')
  const thumb = el<HTMLImageElement>('cover-thumb')
  const drawer = el<HTMLDetailsElement>('preview-disclosure')
  const coverInput = el<HTMLInputElement>('cover-file')
  const form = el<HTMLFormElement>('form')
  const processing = el('processing')
  const phase = el('phase')
  const scene = el('scene')
  const still = el<HTMLImageElement>('scene-still')
  const map = el<HTMLCanvasElement>('cover-map')
  attachPayloadMap(map, el('cover-browse'))
  let mode: Mode = 'embed'
  let contentKind: PayloadContent['kind'] = 'text'
  let secretFile: File | undefined
  let contentBytes = 0
  let overhead = payloadContentOverhead()
  let cover: File | undefined
  let original: Preview | undefined
  let capacity: number | undefined
  let inspectionError = ''
  let inspecting: AbortController | undefined
  let operation: AbortController | undefined
  let output: { file: File; preview: Preview } | undefined
  let outputUrl: string | undefined
  let view: 'cover' | 'output' = 'cover'
  let notice = ''
  let failed = false

  function payload(): PayloadContent | undefined {
    if (contentKind === 'text') return { kind: 'text', text: text.value }
    if (secretFile) return { kind: 'file', file: secretFile }
  }

  function measure() {
    const selected = payload()
    overhead = payloadContentOverhead(selected?.kind === 'file' ? selected.file.name : undefined)
    contentBytes = selected ? payloadContentSize(selected) - overhead : 0
  }

  function clearResult() {
    operation?.abort()
    operation = undefined
    scene.replaceChildren()
    still.removeAttribute('src')
    if (output) URL.revokeObjectURL(output.preview.url)
    if (outputUrl) URL.revokeObjectURL(outputUrl)
    output = undefined
    outputUrl = undefined
    if (view === 'output') view = 'cover'
    notice = ''
    failed = false
    download.removeAttribute('href')
    el('download-actions').hidden = true
    recovered.value = ''
    el('recovered-field').hidden = true
  }

  function showKey(visible: boolean) {
    key.type = visible ? 'text' : 'password'
    el('reveal').setAttribute('aria-label', visible ? 'Hide key' : 'Show key')
    el('reveal').setAttribute('aria-pressed', String(visible))
    el('reveal').querySelector<HTMLElement>('[data-icon]')!.dataset.icon = visible ? 'eyeOff' : 'eye'
  }

  function refresh() {
    const embedding = mode === 'embed'
    const writing = contentKind === 'text'
    form.hidden = !!operation
    processing.hidden = !operation
    for (const tag of ['embed', 'extract', 'text', 'file'] as const) {
      el(tag + '-mode').setAttribute('aria-pressed', String(tag === mode || tag === contentKind))
    }
    el('content').hidden = !embedding
    el('title-action').textContent = embedding ? 'Hide a ' : 'Recover a '
    el('description').textContent = embedding ? 'Encrypt text or a file inside an image and save it as a PNG.'
      : 'Open an exported PNG and enter its original key to recover the text or file.'
    el('cover-label').textContent = embedding ? 'Cover image' : 'PNG with a hidden payload'
    coverInput.accept = embedding ? accepted : 'image/png,.png'
    el('cover-name').textContent = cover?.name ?? (embedding ? 'Choose an image' : 'Choose a PNG')
    el('cover-drop').setAttribute('aria-busy', String(!!inspecting))
    const info = original?.info
    el('cover-meta').textContent = inspecting ? 'Reading image…' : info
      ? [info.type.slice(6).toUpperCase(), info.width + ' × ' + info.height, bytes(info.size)].join(' · ')
      : cover ? bytes(cover.size) : (embedding ? 'PNG, JPEG or WebP · Drop an image' : 'Drop a PNG or browse')
    thumb.hidden = !original
    map.hidden = !!original
    if (original) {
      if (thumb.getAttribute('src') !== original.url) thumb.src = original.url
    } else thumb.removeAttribute('src')
    const label = el<HTMLLabelElement>('content-label')
    label.htmlFor = writing ? text.id : 'payload-file'
    label.textContent = writing ? 'Secret text' : 'Secret file'
    text.hidden = !writing
    text.readOnly = !!operation
    el('file-drop').hidden = writing
    el('filename').textContent = secretFile?.name ?? 'Choose a file'
    el('file-meta').textContent = secretFile ? bytes(secretFile.size) : 'Any file type'
    key.readOnly = !!operation
    key.placeholder = embedding ? 'Choose a key' : 'Enter the original key'

    const used = overhead + contentBytes
    const usable = capacity === undefined ? undefined : Math.max(0, capacity - overhead)
    const over = capacity !== undefined && used > capacity
    el('size-label').textContent = writing ? 'Text size / capacity' : 'File size / capacity'
    el('capacity-meter').hidden = capacity === undefined && contentBytes === 0
    el('capacity').textContent = bytes(contentBytes) + ' / ' + (usable === undefined ? '—' : bytes(usable))
    el('capacity').title = usable === undefined ? '' : contentBytes.toLocaleString() + ' of ' + usable.toLocaleString() + ' bytes'
    el('usage').style.width = (usable ? Math.min(100, contentBytes * 100 / usable) : contentBytes && capacity !== undefined ? 100 : 0) + '%'
    el('usage').classList.toggle('over', over)
    let sizeIssue = ''
    if (capacity !== undefined && capacity < payloadContentOverhead()) sizeIssue = 'This carrier has too few fully opaque pixels for a keyed payload.'
    else if (embedding && over) sizeIssue = 'The payload exceeds this carrier’s capacity by ' + bytes(used - capacity!) + '.'

    submit.disabled = !!operation || !original || !key.value || !!sizeIssue || (embedding && !writing && !secretFile)
    submit.querySelector<HTMLElement>('[data-icon]')!.dataset.icon = embedding ? 'lock' : 'unlock'
    submit.querySelector('span')!.textContent = operation ? (embedding ? 'Hiding payload…' : 'Recovering…') : (embedding ? 'Hide payload' : 'Recover payload')
    const status = inspectionError || sizeIssue || notice
    el('feedback').textContent = status
    el('feedback').dataset.kind = inspectionError || sizeIssue || failed ? 'error' : 'success'
    el('feedback').hidden = !status

    const shown = view === 'output' ? output?.preview : original
    drawer.hidden = !!operation || !shown
    image.hidden = !shown
    if (shown) {
      if (image.getAttribute('src') !== shown.url) image.src = shown.url
      image.alt = view === 'output' ? 'Exported carrier PNG' : 'Selected carrier image'
    } else image.removeAttribute('src')
    el('preview-format').textContent = shown?.info.type.slice(6).toUpperCase() ?? ''
    el('preview-size').textContent = shown ? shown.info.width + ' × ' + shown.info.height + ' px' : ''
    el('preview-options').hidden = !output
    el<HTMLButtonElement>('view-cover').disabled = !original
    el('view-cover').setAttribute('aria-pressed', String(view === 'cover'))
    el('view-output').hidden = !output
    el('view-output').setAttribute('aria-pressed', String(view === 'output'))
    loadIcons()
  }

  async function selectCover(file: File) {
    inspecting?.abort()
    clearResult()
    if (original) URL.revokeObjectURL(original.url)
    original = undefined
    capacity = undefined
    inspectionError = ''
    cover = file
    const active = new AbortController()
    inspecting = active
    refresh()
    try {
      const result = await runImageWorker({ kind: 'inspect', file, carrier: true, pngOnly: mode === 'extract', keyed: true }, active.signal)
      if (active.signal.aborted || result.kind !== 'inspect') return
      original = { info: result.info, url: URL.createObjectURL(result.thumbnail) }
      capacity = result.capacity
    } catch (error) {
      if (!active.signal.aborted) inspectionError = error instanceof Error ? error.message : 'Could not open the carrier image.'
    } finally {
      if (!active.signal.aborted) { inspecting = undefined; refresh() }
    }
  }

  function changeMode(next: Mode, result?: File) {
    if (next === mode) return
    clearResult()
    mode = next
    view = 'cover'
    key.value = ''
    showKey(false)
    const selected = result ?? cover
    if (selected) void selectCover(selected)
    else refresh()
  }

  function selectFile(file: File) {
    clearResult()
    secretFile = file
    measure()
    refresh()
  }

  for (const [input, browse, zone, select] of [
    [coverInput, el('cover-browse'), el('cover-drop'), selectCover],
    [el<HTMLInputElement>('file'), el('file-browse'), el('file-drop'), selectFile],
  ] as const) {
    browse.onclick = () => input.click()
    input.onchange = () => {
      const file = input.files?.[0]
      input.value = ''
      if (file) void select(file)
    }
    zone.ondragover = event => { event.preventDefault(); zone.classList.add('dragging') }
    zone.ondragleave = () => zone.classList.remove('dragging')
    zone.ondrop = event => {
      event.preventDefault()
      zone.classList.remove('dragging')
      const file = event.dataTransfer?.files[0]
      if (file) void select(file)
    }
  }

  el('embed-mode').onclick = () => changeMode('embed')
  el('extract-mode').onclick = () => changeMode('extract', output?.file)
  el('open-result').onclick = () => { changeMode('extract', output?.file); key.focus() }
  el('cancel').onclick = () => { clearResult(); refresh(); submit.focus() }
  new MutationObserver(() => {
    if (root.hidden && operation) { clearResult(); refresh() }
  }).observe(root, { attributes: true, attributeFilter: ['hidden'] })
  for (const kind of ['text', 'file'] as const) {
    el(kind + '-mode').onclick = () => {
      if (contentKind === kind) return
      clearResult()
      contentKind = kind
      measure()
      refresh()
    }
  }
  text.oninput = () => { clearResult(); measure(); refresh() }
  key.oninput = () => { clearResult(); refresh() }
  el('reveal').onclick = () => { showKey(key.type === 'password'); loadIcons() }
  for (const next of ['cover', 'output'] as const) {
    el('view-' + next).onclick = () => { view = next; refresh() }
  }

  function offerDownload(file: Blob, name: string, label: string) {
    outputUrl = URL.createObjectURL(file)
    download.href = outputUrl
    download.download = name
    download.querySelector('span')!.textContent = label
    el('download-actions').hidden = false
    el('open-result').hidden = !output
  }

  form.onsubmit = async event => {
    event.preventDefault()
    if (submit.disabled || !cover || !original) return
    const embedding = mode === 'embed'
    const selected = embedding ? payload() : undefined
    if (embedding && !selected) return
    clearResult()
    const active = new AbortController()
    operation = active
    const file = cover
    const sceneSource = describeSource(selected)
    const target = el('operation-title')
    target.textContent = embedding ? 'Hiding payload' : 'Recovering payload'
    phase.textContent = embedding ? 'Reading the carrier' : 'Reading the encoded carrier'
    el('scene-source').textContent = sceneSource.kind === 'sealed' ? 'Sealed packets' :
      sceneSource.kind === 'file' ? 'File payload' : 'Text payload'
    still.src = original.url
    refresh()
    target.focus()
    let focusAfter = el('feedback')
    try {
      const worker = runImageWorker(selected
        ? { kind: 'embed-payload', file, payload: selected, key: key.value }
        : { kind: 'extract-payload', file, key: key.value }, active.signal)
      let workerReady = false
      const animation = playPayloadOperation(scene, thumb, sceneSource, active.signal, label => {
        if (operation === active) phase.textContent = label
      }).then(() => {
        if (operation === active && !workerReady) phase.textContent = embedding ? 'Finishing PNG…' : 'Checking authentication…'
      })
      const [result] = await Promise.all([worker.then(reply => { workerReady = true; return reply }), animation])
      if (active.signal.aborted || operation !== active) return
      switch (result.kind) {
        case 'result': {
          const name = file.name.replace(/\.[^./\\]+$/, '') + '-keyed.png'
          const png = new File([result.file], name, { type: 'image/png' })
          output = { file: png, preview: { info: result.info, url: URL.createObjectURL(result.thumbnail) } }
          view = 'output'
          offerDownload(png, name, 'Download PNG')
          notice = 'Payload hidden. Your PNG is ready to download.'
          break
        }
        case 'payload-text':
          recovered.value = result.text
          el('recovered-field').hidden = false
          notice = 'Text recovered and authenticated.'
          break
        case 'payload-file':
          offerDownload(result.file, result.name, 'Download file')
          notice = 'File recovered and authenticated. ' + result.name + ' · ' + bytes(result.file.size)
          break
        default:
          throw new Error('The image processor returned an unexpected result.')
      }
      key.value = ''
      showKey(false)
      focusAfter = result.kind === 'payload-text' ? recovered : download
    } catch (error) {
      if (operation === active && !active.signal.aborted) {
        failed = true
        notice = error instanceof Error ? error.message : 'Unable to process the payload.'
      }
    } finally {
      if (operation === active) {
        operation = undefined
        active.abort()
        scene.replaceChildren()
        still.removeAttribute('src')
        refresh()
        if (!root.hidden) focusAfter.focus()
      }
    }
  }
  refresh()
}

function describeSource(content: PayloadContent | undefined): PayloadSource {
  if (!content) return { kind: 'sealed' }
  if (content.kind === 'text') {
    const glyphs = phraseGlyphs(content.text).filter(glyph => glyph.trim()).slice(0, 12)
    return { kind: 'text', glyphs: glyphs.length ? glyphs : ['·'] }
  }
  const extension = /\.([a-z0-9]{1,8})$/i.exec(content.file.name)?.[1] ?? ''
  return { kind: 'file', extension: extension.toUpperCase() }
}
