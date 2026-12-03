import { crosshair, curve, glow, line, mix, outline, point, randomSequence, smooth, surface, texture, type Context, type Plane } from './text-geometry'

function printedPage() {
  const page = surface(600, 750)
  const c = page.getContext('2d')!
  const paper = c.createLinearGradient(0, 0, 580, 740)
  paper.addColorStop(0, '#eeeaf9')
  paper.addColorStop(.52, '#e2dced')
  paper.addColorStop(.82, '#f5f1f7')
  paper.addColorStop(1, '#cfc8df')
  c.fillStyle = paper
  c.fillRect(0, 0, 600, 750)
  const noise = randomSequence(472)
  c.fillStyle = '#5f5878'
  for (let i = 0; i < 10800; i++) {
    c.globalAlpha = noise() * .12
    c.fillRect(noise() * 600, noise() * 750, .7 + noise(), .6)
  }
  c.globalAlpha = 1
  c.fillStyle = '#413b50'
  c.font = '14px monospace'
  c.fillText('FIELD OBSERVATIONS', 44, 47)
  c.textAlign = 'right'
  c.fillText('SERIES 04', 556, 47)
  c.textAlign = 'left'
  c.strokeStyle = '#716b83'
  c.lineWidth = 1.6
  line(c, point(44, 61), point(556, 61))
  c.fillStyle = '#332f40'
  c.font = '66px Georgia, serif'
  c.fillText('Signal studies', 40, 155)
  c.font = 'italic 24px Georgia, serif'
  c.fillText('Notes on transmission', 44, 194)
  // The engraved wave field belongs to the public sheet at every stage.
  c.fillStyle = '#d0c8df'
  c.fillRect(44, 239, 512, 274)
  c.strokeStyle = '#afa6bb'
  c.lineWidth = .7
  for (let x = 65; x < 553; x += 32) line(c, point(x, 240), point(x, 512))
  for (let y = 259; y < 511; y += 32) line(c, point(45, y), point(555, y))
  for (let row = 0; row < 39; row++) {
    const depth = row / 39
    c.beginPath()
    for (let col = 0; col <= 140; col++) {
      const u = col / 140
      const y = 328 + row * 4.3
        - 83 * Math.exp(-Math.pow((u - .48 - depth * .22) / .155, 2)) * (.6 + .4 * Math.cos(depth * 5.5))
        - 25 * Math.sin(u * 17 + depth * 7) * Math.pow(Math.sin(Math.PI * u), 2)
      if (col === 0) c.moveTo(50, y)
      else c.lineTo(50 + 500 * u, y)
    }
    c.strokeStyle = row % 6 === 0 ? '#63556e' : '#83768f'
    c.lineWidth = row % 6 === 0 ? 2 : 1.2
    c.stroke()
  }
  c.font = '13px monospace'
  c.fillText('FIG. 1     PHASE / AMPLITUDE', 44, 540)
  c.lineWidth = 1
  line(c, point(44, 557), point(556, 557))
  const columns = [
    ['The pattern of a passing signal', 'can be followed in the intervals', 'between successive wave fronts.', 'Its outline persists as the phase', 'moves through the field.'],
    ['The traces record small shifts', 'in the observed amplitude over', 'time. Each pass leaves a different', 'impression of the same form.'],
  ]
  c.fillStyle = '#514a60'
  c.font = '17px Georgia, serif'
  columns.forEach((lines, j) => lines.forEach((s, i) => c.fillText(s, 44 + j * 260, 590 + i * 20, 239)))
  line(c, point(44, 704), point(556, 704))
  c.font = '12px monospace'
  c.fillText('FIELD NOTES', 44, 725)
  c.fillText('04', 539, 725)
  return page
}

function paperGlyphs() {
  const letters = [...'aquietsecondsignal']
  const random = randomSequence(911)
  return letters.flatMap((letter, i) => /^\s+$/u.test(letter) ? [] : [{
    letter,
    t: letters.length > 1 ? i / (letters.length - 1) : .5,
    phase: random() * 6.28,
    lag: (i / letters.length) * .27,
    u: .18 + random() * .67,
    v: .70 + random() * .17,
  }])
}

export function createPaper() {
  const sheet = printedPage()
  const glyphs = paperGlyphs()
  function draw(ctx: Context, progress: number, time: number, px: number, py: number) {
    const settle = smooth(progress)
    const drift = Math.sin(time * .64) * 2.6
    const spread = mix(13.4, 3.9, settle)
    function layer(depth: number): Plane {
      const fan = depth * (2.7 - 1.5 * settle)
      return (u, v) => {
        const curl = Math.sin(Math.PI * v) * (10 + 2 * Math.sin(time * .72)) + 3 * Math.sin(v * Math.PI * 2)
        return point(111 + px * 5 - fan + u * (256 + px * 7) + v * (136 + px * 8 + fan * .65),
          100 + drift + py * 5 + depth * spread + u * (-48 + py * 7 + fan * .5) + v * (140 + py * 6) - curl)
      }
    }
    const top = layer(0)
    glow(ctx, 317 + px * 3, 286, 217, 34, 'rgba(0,0,0,.56)', 'rgba(0,0,0,0)')
    glow(ctx, 316, 177, 195, 130, 'rgba(158,127,229,.19)', 'rgba(158,127,229,0)')

    ctx.lineJoin = 'round'
    for (let depth = 4; depth >= 0; depth--) {
      const plane = layer(depth)
      const edge: Plane = (u, v) => {
        const p = plane(u, v)
        return point(p.x, p.y + 2.1)
      }
      outline(ctx, edge)
      ctx.fillStyle = '#696278'
      ctx.fill()
      outline(ctx, plane)
      const tone = ctx.createLinearGradient(140, 110 + depth * spread, 500, 236 + depth * spread)
      tone.addColorStop(0, '#d5cfe3')
      tone.addColorStop(.44, '#91899f')
      tone.addColorStop(1, '#d7d0df')
      ctx.fillStyle = tone
      ctx.fill()
      if (depth === 0) texture(ctx, plane, sheet, 13)
      else {
        // The exposed lower page margins carry the same printed baseline.
        ctx.strokeStyle = 'rgba(79,68,92,.35)'
        ctx.lineWidth = .65
        line(ctx, plane(.08, .92), plane(.91, .92))
        line(ctx, plane(.94, .11), plane(.94, .87))
      }
      outline(ctx, plane)
      ctx.lineWidth = depth === 0 ? 1.3 : .85
      ctx.strokeStyle = depth === 0 ? '#ebe6f6' : 'rgba(221,211,241,.8)'
      ctx.stroke()
    }

    const center = point(321 + px * 7, 151 + py * 5)
    function orbit(t: number) {
      const a = -Math.PI + t * Math.PI * 1.16 + Math.sin(time * .2) * .025
      return point(center.x + 244 * Math.cos(a), center.y + 118 * Math.sin(a))
    }

    ctx.globalAlpha = (1 - settle) * .52
    ctx.strokeStyle = '#8d83ab'
    ctx.lineWidth = .65
    ctx.setLineDash([1.3, 5.5])
    ctx.beginPath()
    for (let i = 0; i <= 100; i++) {
      const p = orbit(i / 100)
      if (i === 0) ctx.moveTo(p.x, p.y)
      else ctx.lineTo(p.x, p.y)
    }
    ctx.stroke()
    ctx.setLineDash([])
    ctx.globalAlpha = 1

    for (const [i, g] of glyphs.entries()) {
      const source = orbit(g.t)
      source.y += Math.sin(time * .72 + g.phase) * 3 - 4
      const dest = top(g.u, g.v)
      const outside = g.t < .5 ? -1 : 1
      const b = point(source.x + outside * 30, source.y - 22)
      const c = point(dest.x + outside * (32 + 32 * g.t), dest.y - 47)
      const t = smooth((progress - g.lag) / .72)
      const p = curve(source, b, c, dest, t)
      const alpha = 1 - smooth((t - .78) / .22)
      if (t > 0 && t < 1) {
        ctx.strokeStyle = 'rgba(206,180,255,' + (.32 * Math.sin(Math.PI * t)) + ')'
        ctx.lineWidth = 1
        ctx.beginPath()
        for (let n = 0; n <= 7; n++) {
          const trail = curve(source, b, c, dest, Math.max(0, t - (1 - n / 7) * .13))
          if (!n) ctx.moveTo(trail.x, trail.y)
          else ctx.lineTo(trail.x, trail.y)
        }
        ctx.stroke()
      }
      if (alpha > 0) {
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate((g.t - .5) * .66 * (1 - t) - t * .24)
        ctx.globalAlpha = alpha * (.77 + .23 * Math.cos(g.phase))
        ctx.font = 'italic ' + (mix(17 + Math.sin(g.t * Math.PI * 2 + .7) * 4, 6, t)) + 'px Georgia, serif'
        ctx.fillStyle = t > .43 ? '#715a91' : i % 4 === 0 ? '#ffffff' : '#e0d6f8'
        ctx.textAlign = 'center'
        ctx.shadowColor = '#bc99fa'
        ctx.shadowBlur = 5 * alpha
        if (t > .24 && t < .65) {
          ctx.lineWidth = .75
          ctx.strokeStyle = 'rgba(75,55,101,.56)'
          ctx.strokeText(g.letter, 0, 0, 32)
        }
        ctx.fillText(g.letter, 0, 0, 32)
        ctx.restore()
      }
      if (t > .77 && t < 1) {
        ctx.fillStyle = 'rgba(91,64,139,' + Math.sin(Math.PI * (t - .77) / .23) * .8 + ')'
        ctx.fillRect(dest.x - 1, dest.y - 1, 2, 2)
      }
    }
    ctx.strokeStyle = 'rgba(199,187,218,.38)'
    ctx.lineWidth = .65
    crosshair(ctx, point(82 + px * 4, 264 + py * 2), 4)
    crosshair(ctx, point(537 + px * 2, 63 + py * 4), 4)
  }
  return {
    draw,
    destroy() { sheet.width = 1 },
  }
}
