export type Vec3 = [number, number, number]
export interface Print {
  center: Vec3
  right: Vec3
  down: Vec3
  normal: Vec3
  opacity: number
  erosion: number
}
export interface Frame {
  cover: Print
  secret: Print
  particles: Float32Array<ArrayBuffer>
  progress: number
  time: number
}
export const particleCount = 216
export const particleStride = 12
export const photoWidth = 512
export const photoHeight = 352
export const focalLength = 850

const tau = Math.PI * 2
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (a: number, b: number, value: number) => {
  const f = Math.max(0, Math.min(1, (value - a) / (b - a)))
  return f * f * (3 - 2 * f)
}

function makePrint(center: Vec3, w: number, yaw: number, pitch: number, roll: number, opacity: number, erosion: number): Print {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch)
  const cr = Math.cos(roll), sr = Math.sin(roll)
  function rotate(x: number, y: number, z: number): Vec3 {
    const rx = cy * x + sy * (y * sp + z * cp), ry = y * cp - z * sp
    return [rx * cr - ry * sr, rx * sr + ry * cr, -x * sy + cy * (y * sp + z * cp)]
  }
  return {
    center, right: rotate(w / 2, 0, 0), down: rotate(0, w * photoHeight / photoWidth / 2, 0),
    normal: rotate(0, 0, 1), opacity, erosion,
  }
}

export function point(p: Print, u: number, v: number, z = 0): Vec3 {
  const x = 2 * u - 1, y = 2 * v - 1
  return [0, 1, 2].map(i => p.center[i] + p.right[i] * x + p.down[i] * y + p.normal[i] * z) as Vec3
}

export function sceneScale(width: number, height: number) {
  return Math.min(width / 626, height / 310)
}

export function project(v: Vec3, width: number, height: number, scale: number): [number, number] {
  const s = scale / (1 - v[2] / focalLength)
  return [width / 2 + v[0] * s, height / 2 + v[1] * s]
}

function seeds() {
  let state = 0x593d3ae1
  function next() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  return Array.from({ length: particleCount }, (_, index) => {
    const lane = next(), depth = next(), color = next()
    const fine = index >= 110
    return {
      phase: next(), lane, depth, jitter: next(), spin: next(), shade: next(),
      size: fine ? 0.55 + next() * 1.2 : 1.8 + next() ** 2 * 5.3,
      aspect: fine ? 0.65 : 0.5 + next() * 0.9,
      rgb: color < 0.57 ? [0.77, 0.94, 0.39] : color < 0.75 ? [0.72, 0.78, 0.67]
        : color < 0.91 ? [0.86, 0.47, 0.25] : [0.46, 0.62, 0.65],
    }
  })
}
const grains = seeds()

export function frameAt(progress: number, time: number, pointerX: number, pointerY: number, particles: Float32Array<ArrayBuffer>): Frame {
  const closing = smooth(0.34, 1, progress)
  const open = 1 - closing
  const hover = Math.sin(time * 0.55) * 2.7
  const cover = makePrint(
    [-136 * open + pointerX * 4, 17 * open + hover + pointerY * 3, 32],
    284 + closing * 19, -0.51 + closing * 0.29 + pointerX * 0.08,
    -0.15 + pointerY * 0.06, -0.145 + closing * 0.075, 1, 0,
  )
  const secret = makePrint(
    [159 * open + pointerX * 7, -26 * open - hover * 0.6 + pointerY * 5, -18 + closing * 28],
    229 - closing * 14, 0.46 - closing * 0.68 + pointerX * 0.08,
    -0.23 + pointerY * 0.06, -0.24 + closing * 0.17,
    1 - smooth(0.74, 0.97, progress), 0.12 * Math.sin(Math.PI * progress),
  )
  const energy = 0.18 + 0.82 * Math.sin(Math.PI * progress) ** 0.85
  const visibility = (1 - smooth(0.76, 0.99, progress)) * (0.44 + 0.56 * energy)
  for (let i = 0; i < grains.length; i++) {
    const g = grains[i]
    const t = (g.phase + time * (0.07 + 0.025 * g.depth) + progress * 0.54) % 1
    const arc = Math.sin(t * Math.PI)
    const y0 = 0.20 + 0.63 * g.lane
    const y1 = 0.25 + 0.56 * g.lane
    const a = point(secret, 0.015 + g.depth * 0.10, y0, 2)
    const b = point(cover, 0.75 + g.depth * 0.18, y1, 3)
    const twist = (g.lane < 0.5 ? 0 : Math.PI) + 5.7 * t + time * 0.22
    const band = (g.jitter - 0.5) * 19
    const o = i * particleStride
    particles[o] = mix(a[0], b[0], t) + arc * (7 * Math.cos(twist) + band) * energy
    particles[o + 1] = mix(a[1], b[1], t) * (1 - 0.5 * arc) + arc * (Math.sin(twist) * 29 + band) * energy
    particles[o + 2] = mix(a[2], b[2], t) + arc * (30 + 39 * Math.cos(twist)) * energy
    particles[o + 3] = g.size * (0.54 + 0.66 * arc) * (0.8 + 0.2 * energy)
    const angle = (g.spin * tau + time * (0.28 + g.spin * 0.7) + t * 2.8)
    particles[o + 4] = Math.cos(angle)
    particles[o + 5] = Math.sin(angle)
    particles[o + 6] = g.aspect
    particles[o + 7] = (0.7 + 0.3 * Math.cos(angle * 1.4)) * visibility
    particles[o + 8] = g.rgb[0]
    particles[o + 9] = g.rgb[1]
    particles[o + 10] = g.rgb[2]
    particles[o + 11] = 0.70 + g.shade * 0.30
  }
  return { cover, secret, particles, progress, time }
}

export const tileCount = 32
export function tileTravel(col: number, row: number, progress: number) {
  const delay = 0.012 + col * 0.098 + 0.13 * (0.5 + 0.5 * Math.sin(row * 1.17 + col * 1.82))
  return smooth(delay, delay + 0.435, progress)
}

// These four-corner poses approximate the GPU's subdivided, curling tiles
// when a browser only provides a 2D canvas.
export function tileAt(frame: Frame, col: number, row: number) {
  const t = tileTravel(col, row, frame.progress), arc = Math.sin(t * Math.PI)
  const sourceU = col * 0.078, targetU = 0.676 + col * 0.078, v = row / 8
  const a = point(frame.secret, sourceU + 0.039, v + 0.0625)
  const b = point(frame.cover, targetU + 0.039, v + 0.0625, 0.45)
  const phase = row * 1.17 + col * 1.82
  const center: Vec3 = [
    mix(a[0], b[0], t) + arc * 11 * Math.sin(phase),
    mix(a[1], b[1], t) - arc * (34 + 17 * Math.sin(phase + frame.time * 0.13)),
    mix(a[2], b[2], t) + arc * (58 + 17 * Math.cos(phase)),
  ]
  const yaw = arc * (0.70 + 0.87 * Math.sin(phase + frame.time * 0.19))
  const roll = arc * (0.59 * Math.cos(phase + t * 4.0))
  function corner(u: number, w: number): Vec3 {
    const x = (u - 0.5) * 0.156, y = (w - 0.5) * 0.25
    const delta = [0,1,2].map(k => (mix(frame.secret.right[k], frame.cover.right[k], t) * x +
      mix(frame.secret.down[k], frame.cover.down[k], t) * y) * (1 - arc * 0.18))
    const tx = delta[0]*Math.cos(yaw) + delta[2]*Math.sin(yaw)
    return [center[0]+tx*Math.cos(roll)-delta[1]*Math.sin(roll),
      center[1]+tx*Math.sin(roll)+delta[1]*Math.cos(roll),
      center[2]-delta[0]*Math.sin(yaw)+delta[2]*Math.cos(yaw)]
  }
  return { t, sourceU, targetU, v, center, corner }
}
