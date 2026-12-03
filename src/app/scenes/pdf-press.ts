import { phraseGlyphs } from './text-phrase'
import type { OperationFrame } from './operation-scene'

type Pass = 'hide' | 'read' | 'reveal'
type Ctx = CanvasRenderingContext2D
const clamp = (v: number) => Math.max(0, Math.min(1, v))
const ease = (v: number) => {
  const t = clamp(v)
  return t * t * (3 - 2 * t)
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t

function polygon(c: Ctx, points: number[][], fill: string, edge?: string) {
  c.beginPath()
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)))
  c.closePath()
  c.fillStyle = fill
  c.fill()
  if (edge) {
    c.strokeStyle = edge
    c.lineWidth = 0.85
    c.stroke()
  }
}

function rule(c: Ctx, x: number, y: number, endX: number, endY: number, color: string, width = 1) {
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(endX, endY)
  c.lineWidth = width
  c.strokeStyle = color
  c.stroke()
}

// Measure the excerpt once in page coordinates so a word stays on its baseline
// until its individual letters lift. Very long words can wrap between graphemes.
function typeset(context: Ctx, letters: string[]) {
  const widths = letters.map((letter) => Math.min(26, context.measureText(letter || 'M').width) + 1)
  const left = 34
  const right = 212
  let x = left
  let row = 0
  return letters.map((letter, i) => {
    const space = /^\s+$/u.test(letter)
    let runWidth = widths[i]
    if (!space && i > 0 && /^\s+$/u.test(letters[i - 1])) {
      for (let j = i + 1; j < letters.length && !/^\s+$/u.test(letters[j]); j++) runWidth += widths[j]
    }
    if (/[\r\n\u2028\u2029]/u.test(letter) || (!space && x > left && x + runWidth > right)) {
      row++
      x = left
    }
    const startX = x
    if (!space || x > left) x += widths[i]
    return { startX, row }
  })
}

export function pressDrawing(
  pass: Pass,
  message: string,
  filename: string,
  getProof: () => HTMLCanvasElement | undefined,
) {
  const anonymous = pass === 'read'
  const letters = anonymous ? Array.from({ length: 23 }, () => '') : phraseGlyphs(message)
  const positions = letters.map((letter, i) => {
    // Fine engraved strokes depend on the selected characters. During the
    // password check, only anonymous, document-independent marks are drawn.
    const code = letter.codePointAt(0) ?? 59 + i * 11
    return {
      letter,
      col: i % 8,
      weight: 1 + (code % 4),
      u: 0.07 + ((i * 101 + code) % 108) / 136,
      v: 0.18 + ((i * 53 + code) % 73) / 106,
    }
  })
  let layout: ReturnType<typeof typeset> | undefined
  const shortName = filename.length > 32 ? filename.slice(0, 30) + '…' : filename

  return (c: Ctx, { width, height, progress }: OperationFrame) => {
    const scale = Math.min(width / 626, height / 252)
    c.translate((width - 626 * scale) / 2, (height - 252 * scale) / 2)
    c.scale(scale, scale)
    const p = progress
    const gap =
      pass === 'hide'
        ? mix(69, 2, ease((p - 0.71) / 0.27))
        : pass === 'read'
          ? mix(2, 63, ease(p / 0.7))
          : mix(63, 42, ease((p - 0.72) / 0.28))
    const ax = 258,
      ay = 152
    const at = (u: number, v: number, dz = 0) => [ax + 222 * u + 93 * v, ay - 46 * u + 71 * v + dz]
    const quad = (dz: number) => [at(0, 0, dz), at(1, 0, dz), at(1, 1, dz), at(0, 1, dz)]
    // The front bevel and etched plate stay fixed as the paper rises.
    const floor = c.createRadialGradient(431, 216, 5, 431, 216, 155)
    floor.addColorStop(0, 'rgba(0,0,0,.60)')
    floor.addColorStop(1, 'rgba(0,0,0,0)')
    c.save()
    c.translate(0, 150)
    c.scale(1, 0.33)
    c.fillStyle = floor
    c.fillRect(219, 6, 380, 435)
    c.restore()
    for (let j = 10; j >= 2; j -= 2) {
      polygon(c, quad(j), j % 4 ? '#57505e' : '#847789', '#4d4354')
    }
    polygon(c, quad(0), '#39303e', '#bd9ac9')
    c.save()
    c.transform(222 / 230, -46 / 230, 93 / 170, 71 / 170, ax, ay)
    c.beginPath()
    c.rect(0, 0, 230, 170)
    c.clip()
    for (let j = 0; j < 32; j++) {
      c.beginPath()
      for (let x = 0; x < 234; x += 3) {
        const y = 10 + j * 4.8 + 3.3 * Math.sin(x * 0.06 + j * 0.24) + 2.5 * Math.sin(x * 0.11 - j * 0.17)
        if (!x) c.moveTo(x, y)
        else c.lineTo(x, y)
      }
      c.lineWidth = j % 4 === 0 ? 1.1 : 0.6
      c.strokeStyle = j % 4 === 0 ? '#a28aa9' : '#75667d'
      c.stroke()
    }
    c.restore()
    // Stippled registration traces connect the paper corners to the plate.
    c.setLineDash([2, 4])
    for (const [u, v] of [
      [0.015, 0.04],
      [0.98, 0.04],
      [0.98, 0.97],
    ]) {
      const [x, y] = at(u, v)
      rule(c, x, y - gap, x, y, 'rgba(200,174,215,.39)', 0.7)
    }
    c.setLineDash([])

    const land = pass === 'hide' ? ease((p - 0.16) / 0.58) : pass === 'read' ? 1 : 1 - ease(p / 0.78)
    for (const g of positions) {
      const [x, y] = at(g.u, g.v)
      for (let j = 0; j < g.weight; j++)
        rule(c, x + j * 1.8, y, x + j * 1.8 + 2.1, y + 1.6, 'rgba(247,208,255,' + land + ')', 1.65)
    }
    if (pass !== 'hide' || p < 0.85) {
      const travel = pass === 'hide' ? ease(p / 0.82) : 1 - ease(p)
      const [x1, y1] = at(travel, 0.08),
        [x2, y2] = at(travel, 0.94)
      rule(c, x1, y1, x2, y2, 'rgba(240,190,255,' + Math.sin(p * Math.PI) * 0.88 + ')', 1.5)
    }
    // Actual first-page proof is mapped onto the public sheet without altering its content.
    const top = quad(-gap)
    polygon(
      c,
      top.map(([x, y]) => [x + 1.2, y + 2.4]),
      '#9c90a5',
    )
    polygon(c, top, '#e9e2ed', '#f6eff9')
    c.save()
    c.transform(222, -46, 93, 71, ax, ay - gap)
    const proof = getProof()
    if (proof) c.drawImage(proof, 0, 0, 1, 1)
    else {
      c.scale(1 / 260, 1 / 330)
      c.fillStyle = '#5a4b62'
      c.font = 'italic 57px Georgia, serif'
      c.fillText('Aa', 21, 78)
      c.font = '14px Georgia, serif'
      c.fillText(shortName, 22, 111, 212)
      for (let i = 0; i < 17; i++)
        rule(c, 22, 136 + i * 9, 238 - (i % 5) * 8, 136 + i * 9, '#a399a9', i % 4 === 0 ? 1.7 : 1)
      c.strokeStyle = '#a694ad'
      c.lineWidth = 1.3
      c.strokeRect(12, 12, 236, 306)
    }
    c.restore()
    const edge = top[2],
      left = top[3]
    rule(c, left[0], left[1], edge[0], edge[1], '#f8edfb', 1.35)

    // The typesetter's baseline is on the left; each letter follows an arc into
    // the open leading edge of the paper, resolving into several short cuts.
    const typeAlpha = pass === 'hide' ? 1 - ease(p / 0.78) : pass === 'reveal' ? ease(p / 0.64) : 0.32
    for (let row = 0; row < 3; row++)
      rule(c, 36, 109 + row * 28, 212, 109 + row * 28, 'rgba(202,181,213,' + 0.15 * typeAlpha + ')', 0.8)
    c.font = 'italic 23px Georgia, serif'
    layout ??= typeset(c, letters)
    for (const [i, g] of positions.entries()) {
      const { startX, row } = layout[i]
      if (row >= 3 || /^\s+$/u.test(g.letter)) continue
      const startY = 103 + row * 28,
        [dockX, dockY] = at(0.02 + 0.03 * g.weight, 0.44 + 0.49 * (g.col / 7), -0.9)
      const lag = (i % 8) * 0.019 + row * 0.04
      const t =
        pass === 'hide'
          ? ease((p - 0.09 - lag) / 0.48)
          : pass === 'read'
            ? 1 - 0.46 * ease((p - 0.25 - lag) / 0.48)
            : 0.54 * (1 - ease((p - lag) / 0.64))
      const arch = Math.sin(t * Math.PI)
      const x = mix(startX, dockX, t),
        y = mix(startY, dockY, t) - arch * (28 + row * 6)
      if (t > 0.03 && t < 0.98) {
        const trail = Math.min(0.11, t)
        c.beginPath()
        for (let k = 0; k <= 5; k++) {
          const s = t - trail + (trail * k) / 5,
            xx = mix(startX, dockX, s),
            yy = mix(startY, dockY, s) - Math.sin(s * Math.PI) * (28 + row * 6)
          if (!k) c.moveTo(xx, yy)
          else c.lineTo(xx, yy)
        }
        c.strokeStyle = 'rgba(226,175,245,' + 0.52 * arch + ')'
        c.lineWidth = 1.0
        c.stroke()
      }
      const letterAlpha = anonymous ? 0 : 1 - ease((t - 0.12) / 0.46)
      if (letterAlpha > 0) {
        c.save()
        c.globalAlpha = letterAlpha
        c.fillStyle = '#f2dafa'
        c.fillText(g.letter, x, y, 26)
        c.restore()
      }
      const cuts = anonymous ? 1 : ease((t - 0.12) / 0.36)
      if (cuts > 0 && t < 0.99) {
        for (let j = 0; j < g.weight; j++)
          rule(
            c,
            x + j * 2.7,
            y - 2 + j * 0.48,
            x + 2 + j * 2.7,
            y - 6 + j * 0.48,
            'rgba(238,191,253,' + cuts + ')',
            1.3,
          )
      }
    }
    for (const [x, y] of [
      [29, 49],
      [592, 209],
    ]) {
      rule(c, x - 5, y, x + 5, y, '#83738e', 0.7)
      rule(c, x, y - 5, x, y + 5, '#83738e', 0.7)
    }
  }
}
