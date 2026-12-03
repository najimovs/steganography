export type Point = { x: number; y: number }
export type Plane = (u: number, v: number) => Point
export type Context = CanvasRenderingContext2D

export const point = (x: number, y: number): Point => ({ x, y })
export const mix = (a: number, b: number, t: number) => a + (b - a) * t

export function smooth(t: number) {
  t = Math.max(0, Math.min(1, t))
  return t * t * (3 - 2 * t)
}

export function curve(a: Point, b: Point, c: Point, d: Point, t: number): Point {
  const s = 1 - t
  return point(s*s*s*a.x + 3*s*s*t*b.x + 3*s*t*t*c.x + t*t*t*d.x,
    s*s*s*a.y + 3*s*s*t*b.y + 3*s*t*t*c.y + t*t*t*d.y)
}

export function randomSequence(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 0x100000000
  }
}

export function surface(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

export function line(ctx: Context, a: Point, b: Point) {
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(b.x, b.y)
  ctx.stroke()
}

export function glow(ctx: Context, x: number, y: number, rx: number, ry: number, center: string, edge: string) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(rx, ry)
  const paint = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  paint.addColorStop(0, center)
  paint.addColorStop(1, edge)
  ctx.fillStyle = paint
  ctx.fillRect(-1, -1, 2, 2)
  ctx.restore()
}

// Follow both curved side edges so the silhouette, highlights and texture use
// the same surface. The horizontal generatrices remain straight.
export function outline(ctx: Context, plane: Plane) {
  let p = plane(0, 0)
  ctx.beginPath()
  ctx.moveTo(p.x, p.y)
  for (let i = 0; i <= 16; i++) {
    p = plane(1, i / 16)
    ctx.lineTo(p.x, p.y)
  }
  for (let i = 16; i >= 0; i--) {
    p = plane(0, i / 16)
    ctx.lineTo(p.x, p.y)
  }
  ctx.closePath()
}

export function texture(ctx: Context, plane: Plane, sheet: HTMLCanvasElement, strips: number) {
  ctx.save()
  outline(ctx, plane)
  ctx.clip()
  const h = sheet.height / strips
  for (let i = 0; i < strips; i++) {
    const a = plane(0, i / strips)
    const b = plane(1, i / strips)
    const d = plane(0, (i + 1) / strips)
    ctx.save()
    ctx.transform((b.x - a.x) / sheet.width, (b.y - a.y) / sheet.width,
      (d.x - a.x) / h, (d.y - a.y) / h, a.x, a.y)
    // Half a source pixel of overlap prevents hairline seams at fractional DPR.
    ctx.drawImage(sheet, 0, i * h, sheet.width, h, 0, 0, sheet.width, h + 1)
    ctx.restore()
  }
  ctx.restore()
}

export function crosshair(ctx: Context, p: Point, radius: number) {
  line(ctx, point(p.x - radius, p.y), point(p.x + radius, p.y))
  line(ctx, point(p.x, p.y - radius), point(p.x, p.y + radius))
}
