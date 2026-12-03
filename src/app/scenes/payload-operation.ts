import { playOperationScene, type OperationFrame } from './operation-scene'

type Point = { x: number; y: number }
export type PayloadSource =
  { kind: 'text'; glyphs: string[] } | { kind: 'file'; extension: string } | { kind: 'sealed' }
interface Box {
  x: number
  y: number
  width: number
  height: number
}

const copper = '#eeac75'
const mix = (a: number, b: number, t: number) => a + (b - a) * t
function smooth(start: number, end: number, value: number) {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)))
  return t * t * (3 - 2 * t)
}

function line(ctx: CanvasRenderingContext2D, points: Point[]) {
  ctx.beginPath()
  ctx.moveTo(points[0].x, points[0].y)
  for (const point of points.slice(1)) ctx.lineTo(point.x, point.y)
}

function along(path: Point[], fraction: number): Point {
  const segments = path.slice(1).map((point, i) => Math.hypot(point.x - path[i].x, point.y - path[i].y))
  let distance = segments.reduce((a, b) => a + b, 0) * fraction
  for (let i = 0; i < segments.length; i++) {
    if (distance <= segments[i] && segments[i] > 0) {
      const t = distance / segments[i]
      return { x: mix(path[i].x, path[i + 1].x, t), y: mix(path[i].y, path[i + 1].y, t) }
    }
    distance -= segments[i]
  }
  return path[path.length - 1]
}

function fitImage(
  aspect: number,
  centerX: number,
  centerY: number,
  maxWidth: number,
  maxHeight: number,
): Box {
  const width = Math.min(maxWidth, maxHeight * aspect)
  const height = width / aspect
  return { x: centerX - width / 2, y: centerY - height / 2, width, height }
}

function drawCarrier(ctx: CanvasRenderingContext2D, image: HTMLImageElement, box: Box, energy: number) {
  if (energy < 0.02) {
    ctx.drawImage(image, box.x, box.y, box.width, box.height)
    return
  }
  // A photo becomes a matrix of samples at peak transfer, then closes without gaps.
  const cols = 15,
    rows = 10
  const cellWidth = box.width / cols,
    cellHeight = box.height / rows
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) {
      const phase = col * 0.86 + row * 0.62
      const ripple = Math.sin(phase) * energy
      const shift = energy * (1 - col / cols) ** 1.6
      ctx.drawImage(
        image,
        (col * image.naturalWidth) / cols,
        (row * image.naturalHeight) / rows,
        image.naturalWidth / cols,
        image.naturalHeight / rows,
        box.x + col * cellWidth + shift * (9 * ripple - 6),
        box.y + row * cellHeight + shift * 5 * Math.cos(phase),
        Math.max(0.3, cellWidth - 2.6 * energy),
        Math.max(0.3, cellHeight - 2.6 * energy),
      )
    }
}

function corners(ctx: CanvasRenderingContext2D, b: Box, opacity: number) {
  ctx.save()
  ctx.globalAlpha = opacity
  ctx.strokeStyle = copper
  ctx.lineWidth = 1.2
  for (const [u, v] of [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ]) {
    const x = b.x + u * b.width + (u ? 5 : -5),
      y = b.y + v * b.height + (v ? 5 : -5)
    line(ctx, [
      { x: x + (u ? -11 : 11), y },
      { x, y },
      { x, y: y + (v ? -11 : 11) },
    ])
    ctx.stroke()
  }
  ctx.restore()
}

function glyph(
  ctx: CanvasRenderingContext2D,
  content: PayloadSource,
  index: number,
  x: number,
  y: number,
  size: number,
) {
  if (content.kind === 'text') {
    ctx.fillStyle = '#ffdcac'
    ctx.font = `600 ${size}px ui-monospace, monospace`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(content.glyphs[index % content.glyphs.length] || '·', x, y, size * 1.2)
    return
  }
  const unit = size * 0.08
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(unit, unit)
  if (content.kind === 'file') {
    line(ctx, [
      { x: -5, y: -7 },
      { x: 2, y: -7 },
      { x: 5, y: -4 },
      { x: 5, y: 7 },
      { x: -5, y: 7 },
      { x: -5, y: -7 },
    ])
    ctx.fillStyle = '#382a20'
    ctx.fill()
    ctx.strokeStyle = '#efb17c'
    ctx.lineWidth = 1
    ctx.stroke()
    line(ctx, [
      { x: 2, y: -7 },
      { x: 2, y: -4 },
      { x: 5, y: -4 },
    ])
    ctx.stroke()
    ctx.fillStyle = '#ffd7a5'
    ctx.fillRect(-2.5, 0, 5, 1)
    ctx.fillRect(-2.5, 3, 3.2, 1)
  } else {
    // Sealed recovery symbols do not encode a key, a filename or plaintext.
    ctx.fillStyle = '#34261c'
    ctx.fillRect(-5, -5, 10, 10)
    ctx.strokeStyle = copper
    ctx.strokeRect(-5, -5, 10, 10)
    ctx.fillStyle = '#ffc893'
    ctx.fillRect(-1.5, -1.5, 3, 3)
  }
  ctx.restore()
}

function drawSource(
  ctx: CanvasRenderingContext2D,
  content: PayloadSource,
  opacity: number,
  progress: number,
) {
  ctx.save()
  ctx.globalAlpha = opacity
  ctx.translate(82, 151)
  for (let plate = 2; plate >= 0; plate--) {
    const inset = plate * 4
    ctx.fillStyle = plate ? '#241d18' : '#30241b'
    ctx.strokeStyle = plate ? '#694932' : '#bc8a61'
    ctx.lineWidth = 1
    ctx.fillRect(-46 - inset, -49 + inset, 92, 98)
    ctx.strokeRect(-46 - inset, -49 + inset, 92, 98)
  }
  if (content.kind === 'file') {
    glyph(ctx, content, 0, 0, -5, 38)
    if (content.extension) {
      ctx.fillStyle = '#eabb91'
      ctx.font = '10px ui-monospace, monospace'
      ctx.textAlign = 'center'
      ctx.fillText(content.extension, 0, 30, 68)
    }
  } else {
    for (let row = 0; row < 3; row++)
      for (let col = 0; col < 3; col++) {
        glyph(ctx, content, row * 3 + col, -24 + col * 24, -23 + row * 23, content.kind === 'text' ? 17 : 12)
      }
  }
  ctx.fillStyle = '#e9ab75'
  for (let lane = 0; lane < 7; lane++) {
    ctx.globalAlpha = opacity * (0.45 + 0.55 * Math.cos(lane + progress * 6) ** 2)
    ctx.fillRect(47, -33 + lane * 11, 5, 2)
  }
  ctx.restore()
}

// Positions illustrate packet flow. Neither the secret key nor real placement
// addresses enter this renderer.
function drawPayload(
  ctx: CanvasRenderingContext2D,
  frame: OperationFrame,
  image: HTMLImageElement,
  content: PayloadSource,
) {
  if (!image.complete || !image.naturalWidth) return
  const { width, height, progress } = frame
  const scale = Math.min(width / 640, height / 290)
  ctx.fillStyle = '#19140f'
  ctx.fillRect(0, 0, width, height)
  ctx.translate((width - 640 * scale) / 2, (height - 290 * scale) / 2)
  ctx.scale(scale, scale)
  for (let y = 8; y < 290; y += 12)
    for (let x = 4; x < 640; x += 12) {
      ctx.fillStyle = x % 36 === 4 ? '#70503b' : '#493528'
      ctx.fillRect(x, y, 0.9, 0.9)
    }

  const resolved = smooth(0.77, 0.98, progress)
  const active = Math.sin(Math.PI * smooth(0.08, 0.93, progress))
  const box = fitImage(
    image.naturalWidth / image.naturalHeight,
    mix(438, 320, resolved),
    145,
    mix(298, 410, resolved),
    mix(189, 229, resolved),
  )
  drawCarrier(ctx, image, box, active)
  corners(ctx, box, 0.85 - 0.4 * resolved)
  if (resolved > 0.999) return

  const recover = content.kind === 'sealed'
  const opacity = 1 - resolved
  drawSource(ctx, content, opacity, progress)
  for (let lane = 0; lane < 23; lane++) {
    const yo = 117 + (lane % 7) * 11
    const source = { x: 135, y: yo }
    const target = {
      x: box.x + ((((lane * 7 + 1) % 15) + 0.5) * box.width) / 15,
      y: box.y + ((((lane * 3 + 1) % 10) + 0.5) * box.height) / 10,
    }
    const elbow = 157 + (lane % 6) * 10
    const offset = (lane % 2 === 0 ? 1 : -1) * (9 + (lane % 4) * 6)
    const path = [
      source,
      { x: elbow, y: yo },
      { x: elbow + 26, y: yo + offset },
      { x: Math.max(elbow + 30, target.x - 35), y: yo + offset },
      target,
    ]
    ctx.save()
    ctx.globalAlpha = opacity * (0.07 + 0.22 * active)
    ctx.strokeStyle = lane % 4 === 0 ? '#ffe0aa' : '#ba7749'
    ctx.lineWidth = 0.8
    line(ctx, path)
    ctx.stroke()
    const sequence = progress * 1.86 - ((lane * 0.071) % 0.64) - 0.12
    if (sequence >= 0 && sequence < 1.2 && active > 0.04) {
      const phase = Math.min(1, sequence)
      const t = recover ? 1 - phase : phase
      const pulse = along(path, t)
      const tail = along(path, Math.max(0, Math.min(1, t + (recover ? 0.065 : -0.065))))
      ctx.globalAlpha = opacity * active
      const flow = ctx.createLinearGradient(tail.x, tail.y, pulse.x + 0.01, pulse.y + 0.01)
      flow.addColorStop(0, '#d8874900')
      flow.addColorStop(1, '#ffdc9d')
      ctx.strokeStyle = flow
      ctx.lineWidth = 2.4
      line(ctx, [tail, pulse])
      ctx.stroke()
      if (!recover && content.kind === 'text' && phase < 0.48) glyph(ctx, content, lane, pulse.x, pulse.y, 12)
      else if (content.kind === 'file' && phase < 0.62) glyph(ctx, content, lane, pulse.x, pulse.y, 11)
      else {
        ctx.fillStyle = '#ffe0a8'
        ctx.fillRect(pulse.x - 2, pulse.y - 2, 4, 4)
        ctx.strokeStyle = '#ec9a5d'
        ctx.strokeRect(pulse.x - 4, pulse.y - 4, 8, 8)
      }
      if (phase > 0.76 || (recover && phase < 0.26)) {
        ctx.strokeStyle = '#edaa70'
        const radius = 4 + 8 * (1 - phase)
        ctx.strokeRect(target.x - radius, target.y - radius, radius * 2, radius * 2)
      }
    }
    ctx.restore()
  }
}

export function playPayloadOperation(
  host: HTMLElement,
  image: HTMLImageElement,
  source: PayloadSource,
  signal: AbortSignal,
  onPhase: (label: string) => void,
) {
  const recovering = source.kind === 'sealed'
  return playOperationScene(
    host,
    {
      duration: recovering ? 3300 : 3600,
      phases: recovering
        ? [
            { at: 0, label: 'Reading the encoded carrier' },
            { at: 0.22, label: 'Tracing sealed packets' },
            { at: 0.6, label: 'Checking authentication' },
            { at: 0.9, label: 'Resolving the carrier' },
          ]
        : [
            { at: 0, label: 'Reading the carrier' },
            { at: 0.19, label: source.kind === 'text' ? 'Encrypting text' : 'Encrypting file packets' },
            { at: 0.42, label: 'Routing packets to carrier pixels' },
            { at: 0.88, label: 'Resolving the carrier' },
          ],
      draw: (ctx, frame) => drawPayload(ctx, frame, image, source),
      onPhase,
    },
    signal,
  )
}
