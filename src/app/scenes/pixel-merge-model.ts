export const columns = 28
export const rows = 18
export const pairs = columns * rows
// GPU instance layout: five contiguous vec4 attributes. The canvas renderer
// reads the same record so a device loss preserves the current cell poses.
export enum Cell {
  CenterX,
  CenterY,
  CenterZ,
  Opacity,
  RightX,
  RightY,
  RightZ,
  Absorption,
  DownX,
  DownY,
  DownZ,
  Thickness,
  SourceU,
  SourceV,
  SourceWidth,
  SourceHeight,
  Red,
  Green,
  Blue,
  FreeFlight,
}
export const stride = Cell.FreeFlight + 1
export const lens = 650

export interface Photo {
  canvas: HTMLCanvasElement
  colors: Uint8ClampedArray
  aspect: number
}
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export function rect(aspect: number, x: number, w: number, h: number): Rect {
  const width = Math.min(w, h * aspect)
  return { x, y: 0, w: width, h: width / aspect }
}

export const scaleFor = (w: number, h: number) => Math.min(w / 605, h / 308)
const tau = Math.PI * 2
const mix = (a: number, b: number, t: number) => a + (b - a) * t
function eased(a: number, b: number, t: number) {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)))
  return u * u * (3 - 2 * u)
}

// Each secret tile owns one unique carrier partner. Reproducible seeds keep
// paths continuous across frames and independent of the display frame rate.
function makeSeeds() {
  let state = 872351
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  return Array.from({ length: pairs }, (_, i) => {
    const longitude = next() * tau,
      latitude = next() * 2 - 1,
      radius = Math.cbrt(next())
    const horizon = Math.sqrt(1 - latitude * latitude) * radius
    const b = (i * 97 + 53) % pairs
    return {
      carrierColumn: i % columns,
      carrierRow: Math.floor(i / columns),
      secretColumn: b % columns,
      secretRow: Math.floor(b / columns),
      x: Math.cos(longitude) * horizon,
      y: latitude * radius,
      z: Math.sin(longitude) * horizon,
      age: next(),
      phase: next() * tau,
      speed: next(),
      size: next(),
      twist: next() * 2 - 1,
    }
  })
}
const seeds = makeSeeds()

export function getRects(photos: Photo[]) {
  return [
    rect(photos[0].aspect, -150, 254, 212),
    rect(photos[1].aspect, 150, 254, 212),
    rect(photos[0].aspect, 0, 416, 258),
  ]
}

export function cellsAt(out: Float32Array<ArrayBuffer>, progress: number, photos: Photo[], areas: Rect[]) {
  const [carrierRect, secretRect, assembledRect] = areas
  const flight = eased(0.115, 0.36, progress)
  const gathering = eased(0.31, 0.73, progress)
  for (let i = 0; i < pairs; i++) {
    const seed = seeds[i]
    // The two fields rotate around distinct axes, then converge. Sibling B
    // tiles curl around their moving A partner before shrinking to nothing.
    const peel = eased(0.105 + 0.063 * seed.age, 0.326 + 0.035 * seed.age, progress)
    const catchStart = 0.34 + 0.17 * seed.age
    const catchUp = eased(catchStart, catchStart + 0.215, progress)
    const settle = eased(0.66 + 0.052 * seed.speed, 0.885 + 0.028 * seed.speed, progress)
    const spin = seed.phase + progress * 4.5
    const rotatedX = seed.x * Math.cos(gathering * 1.1) - seed.z * Math.sin(gathering * 1.1)
    const rotatedZ = seed.x * Math.sin(gathering * 1.1) + seed.z * Math.cos(gathering * 1.1)
    const carrierU = (seed.carrierColumn + 0.5) / columns,
      carrierV = (seed.carrierRow + 0.5) / rows
    const secretU = (seed.secretColumn + 0.5) / columns,
      secretV = (seed.secretRow + 0.5) / rows
    const carrierStartX = carrierRect.x + (carrierU - 0.5) * carrierRect.w,
      carrierStartY = (carrierV - 0.5) * carrierRect.h
    const secretStartX = secretRect.x + (secretU - 0.5) * secretRect.w,
      secretStartY = (secretV - 0.5) * secretRect.h
    const carrierCloudX = mix(-115, -3, gathering) + rotatedX * 117
    const carrierCloudY = seed.y * 99 + (1 - gathering) * Math.sin(seed.phase) * 12
    const carrierCloudZ = rotatedZ * 109 + 18
    const curve = Math.sin(peel * Math.PI)
    let carrierX = mix(carrierStartX, carrierCloudX, peel) - curve * (8 + 10 * seed.speed)
    let carrierY = mix(carrierStartY, carrierCloudY, peel) - curve * 21
    let carrierZ = peel * carrierCloudZ + curve * 29
    const secretCloudX = mix(116, 44, gathering) + (seed.z * 0.84 - seed.x * 0.54) * 113
    const secretCloudY = (seed.y * 0.66 + seed.x * 0.52) * 103
    const secretCloudZ = (-seed.x * 0.84 - seed.z * 0.54) * 95 + 12
    const orbit = Math.sin(Math.PI * catchUp)
    const orbitAngle = spin + catchUp * 5.7
    const secretX =
      mix(mix(secretStartX, secretCloudX, peel) + curve * 15, carrierX, catchUp) +
      orbit * (13 + 17 * seed.size) * Math.cos(orbitAngle)
    const secretY =
      mix(mix(secretStartY, secretCloudY, peel) - curve * 20, carrierY, catchUp) +
      orbit * (14 + 19 * seed.speed) * Math.sin(orbitAngle)
    const secretZ = mix(peel * secretCloudZ + curve * 26, carrierZ, catchUp) + orbit * (24 + 17 * seed.speed)
    carrierX = mix(carrierX, (carrierU - 0.5) * assembledRect.w, settle)
    carrierY = mix(carrierY, (carrierV - 0.5) * assembledRect.h, settle) - Math.sin(settle * Math.PI) * 14
    carrierZ = (carrierZ + Math.sin(settle * Math.PI) * 31) * (1 - settle)
    const inhale = Math.sin(Math.PI * eased(0.4, 1.0, catchUp))
    for (let layer = 0; layer < 2; layer++) {
      const carrier = layer === 0,
        offset = (i + layer * pairs) * stride
      const freeFlight = carrier ? peel * (1 - settle) : peel
      const shrink = carrier ? 1 : 1 - eased(0.37, 1, catchUp)
      const extent = (4.4 + 5.5 * seed.size) * (carrier ? 1 + 0.72 * inhale : 1) * shrink
      const flatWidth = carrier
        ? mix(carrierRect.w, assembledRect.w, settle) / columns
        : secretRect.w / columns
      const flatHeight = carrier ? mix(carrierRect.h, assembledRect.h, settle) / rows : secretRect.h / rows
      const cellWidth = mix(flatWidth + 0.06, extent, freeFlight),
        cellHeight = mix(flatHeight + 0.06, extent * 0.94, freeFlight)
      const yaw = freeFlight * (seed.twist * 1.2 + Math.sin(spin) * 0.95 + (carrier ? 0 : catchUp * 2.8))
      const roll = freeFlight * (seed.twist * 0.8 + Math.cos(spin * 0.8) * 0.7)
      const pitch = freeFlight * (Math.sin(spin + seed.phase) * 0.8)
      const cosYaw = Math.cos(yaw),
        sinYaw = Math.sin(yaw),
        cosRoll = Math.cos(roll),
        sinRoll = Math.sin(roll),
        cosPitch = Math.cos(pitch),
        sinPitch = Math.sin(pitch)
      out[offset + Cell.CenterX] = carrier ? carrierX : secretX
      out[offset + Cell.CenterY] = carrier ? carrierY : secretY
      out[offset + Cell.CenterZ] = carrier ? carrierZ : secretZ
      out[offset + Cell.Opacity] = carrier ? 1 : shrink
      out[offset + Cell.RightX] = cellWidth * cosYaw * cosRoll
      out[offset + Cell.RightY] = cellWidth * cosYaw * sinRoll
      out[offset + Cell.RightZ] = -cellWidth * sinYaw
      out[offset + Cell.Absorption] = carrier ? inhale : orbit * 0.4
      out[offset + Cell.DownX] = cellHeight * (sinYaw * sinPitch * cosRoll - cosPitch * sinRoll)
      out[offset + Cell.DownY] = cellHeight * (sinYaw * sinPitch * sinRoll + cosPitch * cosRoll)
      out[offset + Cell.DownZ] = cellHeight * cosYaw * sinPitch
      out[offset + Cell.Thickness] = extent * 0.6 * freeFlight
      const col = carrier ? seed.carrierColumn : seed.secretColumn,
        row = carrier ? seed.carrierRow : seed.secretRow
      out[offset + Cell.SourceU] = col / columns
      out[offset + Cell.SourceV] = row / rows
      out[offset + Cell.SourceWidth] = 1 / columns
      out[offset + Cell.SourceHeight] = 1 / rows
      const colorOffset = (row * columns + col) * 4
      out[offset + Cell.Red] = photos[layer].colors[colorOffset] / 255
      out[offset + Cell.Green] = photos[layer].colors[colorOffset + 1] / 255
      out[offset + Cell.Blue] = photos[layer].colors[colorOffset + 2] / 255
      out[offset + Cell.FreeFlight] = freeFlight * flight
    }
  }
}
