import template from './pdf-page.html?raw'
import './document-desk.css'
import './pdf-press.css'
import { loadIcons } from './icons'
import { playOperationScene } from './scenes/operation-scene'
import { pressDrawing } from './scenes/pdf-press'
import type { Request, Reply } from './operations.worker'
import { MAX_PDF_BYTES } from '../pdf/limits'

export function mountPdfPage(root: HTMLElement) {
  root.innerHTML = template
  const element = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#' + id)!
  const form = element<HTMLFormElement>('form')
  const fileInput = element<HTMLInputElement>('file')
  const message = element<HTMLTextAreaElement>('message')
  const password = element<HTMLInputElement>('password')
  const submit = element<HTMLButtonElement>('submit')
  const recovered = element<HTMLTextAreaElement>('recovered')
  const download = element<HTMLAnchorElement>('download')
  const byteEncoder = new TextEncoder()
  let messageBytes = 0
  const drawer = element<HTMLDetailsElement>('pdf-preview-disclosure')
  let preview: ReturnType<typeof import('./preview').createPreview> | undefined
  let previewBytes: Uint8Array | undefined
  let previewRevision = 0
  let source: Uint8Array | undefined
  let filename = ''
  let mode: 'embed' | 'extract' = 'embed'
  let capacity: number | undefined
  let issue = ''
  let busy = false
  let operation: AbortController | undefined
  let proofRequest: AbortController | undefined
  let proofPage: HTMLCanvasElement | undefined
  let fileMeta = ''
  let selection = 0
  let cancel: (() => void) | undefined
  let output: Uint8Array | undefined
  let downloadUrl: string | undefined

  function resetProof() {
    proofRequest?.abort()
    proofRequest = undefined
    proofPage = undefined
    element('pdf-proof-img').replaceChildren()
    element('pdf-specimen').hidden = false
    element('pdf-paper-stock').classList.remove('has-page')
    element('pdf-paper-stock').style.removeProperty('aspect-ratio')
    element('pdf-paper-stock').style.removeProperty('width')
  }

  async function loadProof(bytes: Uint8Array, id: number) {
    const active = new AbortController()
    proofRequest = active
    try {
      const { firstPageProof } = await import('./pdf-proof')
      if (active.signal.aborted) return
      const proof = await firstPageProof(bytes, active.signal)
      if (active.signal.aborted || id !== selection) return
      proofPage = proof.canvas
      element('pdf-proof-img').replaceChildren(proofPage)
      element('pdf-specimen').hidden = true
      const paper = element('pdf-paper-stock')
      paper.classList.add('has-page')
      const ratio = proofPage.width / proofPage.height
      paper.style.aspectRatio = String(ratio)
      paper.style.width = 'min(70%, ' + Math.min(140, ratio * 111) + 'px)'
      element('file-meta').textContent = fileMeta + ' · ' + proof.pages + (proof.pages === 1 ? ' page' : ' pages')
    } catch {
      // A thumbnail failure leaves the inspected document usable in the form.
    } finally {
      if (proofRequest === active) proofRequest = undefined
    }
  }

  function stopOperation() {
    if (!operation) return
    operation.abort()
    operation = undefined
    cancel?.()
    busy = false
    element('pdf-processing').hidden = true
    element('pdf-scene').replaceChildren()
  }

  async function updatePreview() {
    const revision = ++previewRevision
    const bytes = output ?? source
    drawer.hidden = !bytes
    element('pdf-preview-name').textContent = output ? download.download : filename
    if (!bytes || !drawer.open) {
      if (previewBytes) void preview?.()
      previewBytes = undefined
      return
    }
    if (previewBytes === bytes) return
    try {
      if (!preview) {
        const { createPreview } = await import('./preview')
        if (revision !== previewRevision) return
        preview = createPreview()
      }
      previewBytes = bytes
      await preview(bytes)
    } catch {
      if (revision === previewRevision) {
        element('preview-status').textContent = 'Unable to open the document preview.'
        element('preview-status').hidden = false
      }
    }
  }
  drawer.ontoggle = () => { void updatePreview() }

  function formatSize(bytes: number) {
    if (bytes < 1024) return bytes + ' B'
    if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KiB'
    return (bytes / (1024 ** 2)).toFixed(1) + ' MiB'
  }

  function report(text = '', kind = 'info') {
    const messageBox = element('feedback')
    messageBox.textContent = text
    messageBox.dataset.kind = kind
    messageBox.hidden = !text
  }

  function clearResult() {
    const wasPreviewingOutput = !!output
    if (downloadUrl) URL.revokeObjectURL(downloadUrl)
    downloadUrl = undefined
    output = undefined
    download.removeAttribute('href')
    element('download-actions').hidden = true
    element('recovered-field').hidden = true
    recovered.value = ''
    if (wasPreviewingOutput) void updatePreview()
  }

  function sync() {
    const embedding = mode === 'embed'
    element('embed-mode').setAttribute('aria-pressed', String(embedding))
    element('extract-mode').setAttribute('aria-pressed', String(!embedding))
    element('pdf-title-action').textContent = embedding ? 'Hide text in a ' : 'Recover text from a '
    element('pdf-description').textContent = embedding
      ? 'Encrypt a message inside a PDF while keeping its pages visually unchanged.'
      : 'Open a PDF and enter its original password to read the hidden message.'
    element('pdf-carrier-label').textContent = embedding ? 'Cover PDF' : 'PDF with a hidden message'
    element('pdf-sample').hidden = !embedding
    element('pdf-carrier-field').hidden = busy
    element('message-field').hidden = !embedding || busy
    element('pdf-action-row').hidden = busy
    element('pdf-processing').hidden = !busy
    message.required = embedding
    message.disabled = !embedding
    message.readOnly = busy
    password.readOnly = busy
    password.placeholder = embedding ? 'Choose a password' : 'Enter the original password'
    const used = messageBytes
    const over = capacity !== undefined && used > capacity
    message.setCustomValidity(embedding && over ? 'The message exceeds the available capacity.' : '')
    element('byte-count').textContent = used ? formatSize(used) : ''
    element('byte-count').title = used.toLocaleString() + ' UTF-8 bytes'
    element('usage').style.width = Math.min(100, capacity ? used / capacity * 100 : used ? 100 : 0) + '%'
    element('usage').classList.toggle('over', over)
    element('pdf-capacity-meter').hidden = capacity === undefined
    element('capacity').textContent = capacity === undefined ? '' : over ? formatSize(used - capacity) + ' over limit' : formatSize(capacity - used)
    element('capacity').title = capacity === undefined ? '' : Math.max(0, capacity - used).toLocaleString() + ' UTF-8 bytes remaining'
    submit.disabled = !source || !!issue || busy || capacity === undefined || !password.value || (embedding && (!used || over))
    submit.querySelector('span')!.textContent = busy ? (embedding ? 'Hiding message…' : 'Recovering…') : (embedding ? 'Hide message' : 'Recover message')
    submit.querySelector<HTMLElement>('[data-icon]')!.dataset.icon = embedding ? 'lock' : 'unlock'
    loadIcons()
  }

  function run(request: Request): Promise<Exclude<Reply, {kind: 'error'}>> {
    const worker = new Worker(new URL('./operations.worker.ts', import.meta.url), { type: 'module' })
    return new Promise((resolve, reject) => {
      function finish() {
        worker.onmessage = null
        worker.onerror = null
        worker.terminate()
        if (cancel === abort) cancel = undefined
      }
      function abort() { finish(); reject(new DOMException('Operation cancelled.', 'AbortError')) }
      cancel = abort
      worker.onmessage = (event: MessageEvent<Reply>) => {
        finish()
        if (event.data.kind === 'error') reject(new Error(event.data.message))
        else resolve(event.data)
      }
      worker.onerror = event => { finish(); reject(new Error(event.message || 'Local processing could not start.')) }
      try { worker.postMessage(request) } catch (error) { finish(); reject(error) }
    })
  }

  function hidePassword() {
    password.type = 'password'
    element('reveal').setAttribute('aria-pressed', 'false')
    element('reveal').setAttribute('aria-label', 'Show password')
    element('reveal').querySelector<HTMLElement>('[data-icon]')!.dataset.icon = 'eye'
  }

  async function selectFile(name: string, getBytes: () => Promise<Uint8Array>, label: string) {
    const id = ++selection
    stopOperation()
    cancel?.()
    resetProof()
    clearResult()
    busy = false
    issue = ''
    capacity = undefined
    source = undefined
    filename = name
    password.value = ''
    hidePassword()
    report()
    element('filename').textContent = name
    element('file-meta').textContent = 'Opening PDF…'
    element('drop-zone').setAttribute('aria-busy', 'true')
    void updatePreview()
    sync()
    try {
      const bytes = await getBytes()
      if (id !== selection) return
      if (bytes.length > MAX_PDF_BYTES) throw new Error('This PDF exceeds the 64 MiB file size limit.')
      source = bytes
      element('file-meta').textContent = formatSize(bytes.length) + ' · Checking capacity…'
      void updatePreview()
      const result = await run({ kind: 'inspect', bytes })
      if (id !== selection || result.kind !== 'inspect') return
      capacity = result.capacityBytes
      void loadProof(bytes, id)
      if (capacity === 0 && mode === 'embed') report('This document has insufficient capacity for a new message.')
    } catch (error) {
      if (id !== selection) return
      issue = error instanceof Error ? error.message : 'Could not load this file.'
      report(issue, 'error')
    } finally {
      if (id === selection) {
        element('drop-zone').setAttribute('aria-busy', 'false')
        fileMeta = source ? label + ' · ' + formatSize(source.length) : label
        element('file-meta').textContent = fileMeta
        sync()
      }
    }
  }

  function chooseFile(file: File) {
    void selectFile(file.name, async () => {
      if (file.size > MAX_PDF_BYTES) throw new Error('This PDF exceeds the 64 MiB file size limit.')
      return new Uint8Array(await file.arrayBuffer())
    }, 'Local document')
  }

  function setMode(next: typeof mode) {
    if (mode === next) return
    stopOperation()
    mode = next
    clearResult()
    password.value = ''
    hidePassword()
    report(issue || (capacity === 0 && next === 'embed' ? 'This document has insufficient capacity for a new message.' : ''), issue ? 'error' : 'info')
    sync()
  }

  element('embed-mode').onclick = () => setMode('embed')
  function openExtraction() {
    const bytes = output
    const name = download.download
    setMode('extract')
    if (bytes) void selectFile(name, async () => bytes, 'Embedded document')
  }
  element('extract-mode').onclick = openExtraction
  element('browse').onclick = () => fileInput.click()
  fileInput.onchange = () => {
    const file = fileInput.files?.[0]
    if (file) chooseFile(file)
    fileInput.value = ''
  }
  const drop = element('drop-zone')
  drop.ondragover = event => { event.preventDefault(); drop.classList.add('dragging') }
  drop.ondragleave = () => drop.classList.remove('dragging')
  drop.ondrop = event => {
    event.preventDefault()
    drop.classList.remove('dragging')
    const file = event.dataTransfer?.files[0]
    if (file) chooseFile(file)
  }
  element('reveal').onclick = () => {
    const show = password.type === 'password'
    password.type = show ? 'text' : 'password'
    element('reveal').setAttribute('aria-pressed', String(show))
    element('reveal').setAttribute('aria-label', show ? 'Hide password' : 'Show password')
    element('reveal').querySelector<HTMLElement>('[data-icon]')!.dataset.icon = show ? 'eyeOff' : 'eye'
    loadIcons()
  }
  function clearOnEdit() {
    stopOperation()
    if (output || !element('recovered-field').hidden) clearResult()
    if (!issue && capacity !== 0) report()
  }
  message.oninput = () => { messageBytes = byteEncoder.encode(message.value).length; clearOnEdit(); sync() }
  password.oninput = () => { clearOnEdit(); sync() }
  element('open-result').onclick = openExtraction
  element('pdf-cancel').onclick = () => {
    stopOperation()
    report('Operation cancelled.')
    sync()
    submit.focus()
  }
  new MutationObserver(() => {
    if (root.hidden && operation) {
      stopOperation()
      report()
      sync()
    }
  }).observe(root, { attributes: true, attributeFilter: ['hidden'] })
  form.onsubmit = async event => {
    event.preventDefault()
    if (submit.disabled || !source) return
    clearResult()
    report()
    busy = true
    const active = new AbortController()
    operation = active
    const host = element('pdf-scene')
    element('pdf-press-name').textContent = filename
    element('pdf-phase').textContent = mode === 'embed' ? 'Setting the message' : 'Reading the engraved marks'
    sync()
    element('pdf-press-name').focus({ preventScroll: true })
    element('pdf-processing').scrollIntoView({ block: 'nearest', behavior: 'instant' })
    const id = selection
    const action = mode
    function play(pass: 'hide' | 'read' | 'reveal', text = '') {
      const phases = pass === 'hide' ? [
        { at: 0, label: 'Setting the message' }, { at: .28, label: 'Engraving the encrypted marks' }, { at: .76, label: 'Closing the public page' },
      ] : pass === 'read' ? [
        { at: 0, label: 'Opening the page layers' }, { at: .39, label: 'Reading the encrypted marks' }, { at: .82, label: 'Checking the password' },
      ] : [{ at: 0, label: 'Revealing authenticated text' }, { at: .81, label: 'Setting the recovered message' }]
      return playOperationScene(host, {
        duration: pass === 'hide' ? 3200 : pass === 'read' ? 1650 : 1450,
        phases, draw: pressDrawing(pass, text, filename, () => proofPage),
        onPhase: label => { if (operation === active) element('pdf-phase').textContent = label },
      }, active.signal)
    }
    try {
      let workerReady = false
      const worker = run(action === 'embed'
        ? { kind: 'embed', bytes: source, secret: message.value, password: password.value }
        : { kind: 'extract', bytes: source, password: password.value }).then(reply => {
        workerReady = true
        return reply
      })
      const animation = action === 'embed' ? play('hide', message.value) : play('read')
      const [result] = await Promise.all([worker, animation.then(() => {
        if (operation === active && !workerReady && action === 'embed') element('pdf-phase').textContent = 'Finishing the PDF…'
      })])
      if (operation !== active || root.hidden) return
      if (result.kind === 'extract') await play('reveal', result.secret)
      if (operation !== active || root.hidden) return
      password.value = ''
      hidePassword()
      if (result.kind === 'embed') {
        message.value = ''
        messageBytes = 0
        output = result.output
        downloadUrl = URL.createObjectURL(new Blob([Uint8Array.from(output)], { type: 'application/pdf' }))
        download.href = downloadUrl
        download.download = filename.replace(/\.pdf$/i, '') + '-embedded.pdf'
        element('download-actions').hidden = false
        report('Message hidden. Your PDF is ready to download.', 'success')
        void updatePreview()
        if (!root.hidden) download.focus()
      } else if (result.kind === 'extract') {
        recovered.value = result.secret
        element('recovered-field').hidden = false
        report('Message recovered and authenticated.', 'success')
        if (!root.hidden) recovered.focus()
      }
    } catch (error) {
      if (operation === active && id === selection && action === mode && !(error instanceof DOMException && error.name === 'AbortError')) {
        active.abort()
        cancel?.()
        report(error instanceof Error ? error.message : 'Unable to complete the operation.', 'error')
      }
    } finally {
      if (operation === active) {
        stopOperation()
        sync()
        if (!root.hidden && element('feedback').dataset.kind === 'error') password.focus()
      }
    }
  }
  async function loadSample() {
    const response = await fetch(import.meta.env.BASE_URL + 'sample/terrain-study.pdf')
    if (!response.ok) throw new Error('Could not load the sample. Browse for a PDF to begin.')
    return new Uint8Array(await response.arrayBuffer())
  }
  element('pdf-sample').onclick = () => { void selectFile('terrain-study.pdf', loadSample, 'Sample document') }
  sync()
}
