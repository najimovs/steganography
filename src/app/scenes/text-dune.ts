import { crosshair, curve, glow, line, mix, outline, point, randomSequence, smooth, surface, texture, type Context, type Plane, type Point } from './text-geometry'

function dunePrint() {
  const image = surface(720, 460)
  const c = image.getContext('2d')!
  const sky = c.createLinearGradient(0, 0, 40, 460)
  sky.addColorStop(0, '#e6c1a0')
  sky.addColorStop(.54, '#f0c98d')
  sky.addColorStop(1, '#9d583a')
  c.fillStyle = sky
  c.fillRect(0, 0, 720, 460)
  // A local dune study fills the plate while the photographic texture loads.
  const ridges = [
    { from: 248, control: [130, 151, 330, 229, 520, 190], end: 183, light: '#c99566', dark: '#9b674f' },
    { from: 321, control: [187, 347, 459, 109, 628, 114], end: 128, light: '#edbd7d', dark: '#aa704b' },
    { from: 379, control: [266, 378, 466, 138, 638, 119], end: 128, light: '#b37751', dark: '#704336' },
    { from: 234, control: [149, 204, 330, 454, 565, 363], end: 320, light: '#f2cb94', dark: '#ac704d' },
  ]
  for (const r of ridges) {
    const path = new Path2D()
    path.moveTo(0, r.from)
    const [cx1, cy1, cx2, cy2, x, y] = r.control
    path.bezierCurveTo(cx1, cy1, cx2, cy2, x, y)
    path.lineTo(720, r.end)
    path.lineTo(720, 460)
    path.lineTo(0, 460)
    path.closePath()
    const color = c.createLinearGradient(215, 127, 348, 440)
    color.addColorStop(0, r.light)
    color.addColorStop(1, r.dark)
    c.fillStyle = color
    c.fill(path)
  }
  const noise = randomSequence(77245)
  c.globalAlpha = .11
  c.fillStyle = '#855539'
  for (let i = 0; i < 18000; i++) c.fillRect(noise()*720, noise()*460, 1, .85)
  c.globalAlpha = 1
  return image
}

function duneGlyphs() {
  const random = randomSequence(843921)
  const rows = [Array.from('amber'), Array.from('at dusk')]
  return rows.flatMap((word, row) => word.flatMap((letter, col) => /^\s+$/u.test(letter) ? [] : [{
    letter, row, col, phase: random() * Math.PI * 2, branch: Math.floor(random() * 3),
    u: .19 + random() * .74, v: .11 + random() * .78, lag: random() * .27,
  }]))
}

function cell(ctx: Context, plane: Plane, u: number, v: number, size: number, fill: string) {
  const w = size / 320 / 2, h = size / 195 / 2
  const a = plane(u - w, v - h), b = plane(u + w, v - h)
  const c = plane(u + w, v + h), d = plane(u - w, v + h)
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(b.x, b.y)
  ctx.lineTo(c.x, c.y)
  ctx.lineTo(d.x, d.y)
  ctx.closePath()
  ctx.fillStyle = fill
  ctx.fill()
}

function trace(ctx: Context, path: (t: number) => Point, start: number, end: number, steps: number) {
  ctx.beginPath()
  for (let i = 0; i <= steps; i++) {
    const p = path(mix(start, end, i / steps))
    if (!i) ctx.moveTo(p.x, p.y)
    else ctx.lineTo(p.x, p.y)
  }
  ctx.stroke()
}

export function createDune(invalidate: () => void) {
  const glyphs = duneGlyphs()
  const print = dunePrint()
  const photo = new Image()
  photo.onload = () => {
    if (!photo.naturalWidth || !photo.naturalHeight) return
    const c = print.getContext('2d')!
    const scale = Math.max(print.width / photo.naturalWidth, print.height / photo.naturalHeight)
    const w = photo.naturalWidth * scale, h = photo.naturalHeight * scale
    c.drawImage(photo, (print.width - w) / 2, (print.height - h) / 2, w, h)
    invalidate()
  }
  photo.src = import.meta.env.BASE_URL + 'art/secret.webp'

  function draw(ctx: Context, progress: number, time: number, px: number, py: number) {
    const shift = -53 * smooth(progress)
    const drift = Math.sin(time * .57) * 2.5
    const plane: Plane = (u, v) => point(
      185 + shift + px * 4 + u * (319 + px * 6) + v * (65 - px * 7),
      91 + drift + py * 4 + u * (-50 + py * 7) + v * (192 + py * 7),
    )
    glow(ctx, 400 + shift + px * 3, 278, 192, 32, 'rgba(0,0,0,.52)', 'rgba(0,0,0,0)')
    glow(ctx, 359 + shift, 167, 215, 131, 'rgba(193,110,59,.21)', 'rgba(193,110,59,0)')
    const backing: Plane = (u, v) => {
      const p = plane(u, v)
      return point(p.x + 1.8, p.y + 5.3)
    }
    ctx.lineJoin = 'round'
    outline(ctx, backing)
    const rim = ctx.createLinearGradient(198, 99, 540, 250)
    rim.addColorStop(0, '#73533e')
    rim.addColorStop(.28, '#c88f61')
    rim.addColorStop(.7, '#564239')
    rim.addColorStop(1, '#aa7858')
    ctx.fillStyle = rim
    ctx.fill()
    outline(ctx, plane)
    ctx.fillStyle = '#49362a'
    ctx.fill()
    ctx.strokeStyle = '#d4a37d'
    ctx.lineWidth = 1
    ctx.stroke()
    const inset: Plane = (u, v) => plane(.011 + u * .978, .018 + v * .964)
    texture(ctx, inset, print, 1)
    const glaze = ctx.createLinearGradient(260, 53, 469, 273)
    glaze.addColorStop(0, 'rgba(255,222,177,.13)')
    glaze.addColorStop(.56, 'rgba(151,67,36,.03)')
    glaze.addColorStop(1, 'rgba(79,37,20,.19)')
    outline(ctx, inset)
    ctx.fillStyle = glaze
    ctx.fill()

    const starts = [point(91, 141), point(82, 156), point(95, 170)]
    const hubs = [.25, .53, .76].map(v => plane(.074, v))
    // Each group shares its incoming conduit, then fans into separate pixels.
    for (let k = 0; k < hubs.length; k++) {
      const a = starts[k], h = hubs[k]
      ctx.lineWidth = .85
      ctx.strokeStyle = 'rgba(238,168,107,' + (.13 + .19 * Math.sin(Math.PI * progress)) + ')'
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.bezierCurveTo(a.x + 61, a.y + 35, h.x - 37, h.y - 10, h.x, h.y)
      ctx.stroke()
      ctx.strokeStyle = 'rgba(255,218,165,.58)'
      ctx.strokeRect(h.x - 2, h.y - 2, 4, 4)
    }

    const split = smooth((progress - .015) / .32)
    for (const [i, g] of glyphs.entries()) {
      const start = point(53 + g.col * 16.5 + px * 8, 119 + g.row * 35 + py * 5 + Math.sin(time * .6 + g.phase) * 1.8)
      const hub = hubs[g.branch]
      const end = plane(g.u, g.v)
      const channel = (t: number) => {
        if (t < .45) {
          return curve(start, point(start.x + 31, start.y + 7), point(hub.x - 58, hub.y + 11), hub, t / .45)
        }
        return curve(hub, plane(.22, [.25, .53, .76][g.branch]), plane(g.u - .12, g.v + .04), end, (t - .45) / .55)
      }
      const t = smooth((progress - g.lag) / .72)
      ctx.strokeStyle = 'rgba(255,218,165,' + (.11 + .18 * Math.sin(t * Math.PI)) + ')'
      ctx.lineWidth = .65
      trace(ctx, channel, .45, 1, 12)
      if (t > 0 && t < 1) {
        ctx.shadowBlur = 4
        ctx.shadowColor = '#ffa464'
        ctx.strokeStyle = 'rgba(255,216,152,' + (.83 * Math.sin(t * Math.PI)) + ')'
        ctx.lineWidth = 1.6
        trace(ctx, channel, Math.max(0, t - .14), t, 12)
        ctx.shadowBlur = 0
      }
      // A letter resolves into several smaller light packets before its
      // remaining stroke disappears. The packets fan out on the final approach.
      const energy = Math.sin(Math.PI * t)
      if (energy > .02) {
        for (let j = 1; j <= 3; j++) {
          const f = Math.min(1, t + (j * .12) * energy)
          const bit = channel(f)
          const divergence = Math.sin(f * Math.PI) * (j - 2) * energy
          const edge = 1.2 + energy * (j === 2 ? 1.4 : .65)
          ctx.fillStyle = j === 2 ? 'rgba(255,231,183,' + energy * .95 + ')' : 'rgba(239,160,103,' + energy * .85 + ')'
          ctx.fillRect(bit.x - edge / 2 + divergence * 2, bit.y - edge / 2 + divergence * 4, edge, edge)
        }
        cell(ctx, plane, g.u, g.v, 5.6, 'rgba(255,222,170,' + .28 * energy + ')')
      }
      const position = channel(t)
      const glyphAlpha = 1 - smooth((t - .55) / .39)
      if (glyphAlpha > 0) {
        ctx.save()
        ctx.translate(position.x, position.y)
        ctx.rotate((Math.sin(g.phase) * .38 - .2) * split * (1 - t))
        ctx.globalAlpha = glyphAlpha * .96
        ctx.font = 'italic ' + mix(28, 9, t) + 'px Georgia, serif'
        ctx.fillStyle = '#ffe3bf'
        ctx.shadowColor = '#dc8a48'
        ctx.shadowBlur = 5
        ctx.fillText(g.letter, -6, 0, 21)
        ctx.restore()
      }
      const on = smooth((t - .70) / .29)
      if (on > 0) {
        const strength = on * (.60 + .13 * Math.sin(time * .9 + g.phase))
        cell(ctx, plane, g.u, g.v, 4.5 + (i % 3), 'rgba(255,226,181,' + strength + ')')
        cell(ctx, plane, g.u + .015, g.v + .019, 3.8, 'rgba(99,50,25,' + on * .44 + ')')
        if (i % 3 === 0) cell(ctx, plane, g.u - .017, g.v + .019, 3, 'rgba(255,194,111,' + strength + ')')
      }
    }

    ctx.strokeStyle = 'rgba(222,179,135,.49)'
    ctx.lineWidth = .7
    crosshair(ctx, plane(1.036, -.04), 4)
    crosshair(ctx, plane(-.04, 1.04), 4)
    line(ctx, plane(.69, 1.075), plane(.97, 1.075))
    line(ctx, plane(.69, 1.062), plane(.69, 1.088))
    line(ctx, plane(.97, 1.062), plane(.97, 1.088))
    ctx.globalAlpha = 1
  }
  return {
    draw,
    destroy() { photo.onload = null; photo.removeAttribute('src'); print.width = 1 },
  }
}
