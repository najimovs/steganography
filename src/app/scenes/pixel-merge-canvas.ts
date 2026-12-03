import { Cell, lens, pairs, scaleFor, stride, type Photo, type Rect } from './pixel-merge-model'

type Point = [number, number]

export function mergeCanvas(canvas: HTMLCanvasElement, photos: Photo[], areas: Rect[]) {
  const ctx = canvas.getContext('2d')!
  const order = Array.from({ length: 2 * pairs }, (_, i) => i)
  function prepare(width: number, height: number, dpr: number) {
    const pixelWidth = Math.max(1, Math.round(width * dpr)),
      pixelHeight = Math.max(1, Math.round(height * dpr))
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.globalAlpha = 1
  }
  function still(final: boolean, width: number, height: number, dpr: number) {
    prepare(width, height, dpr)
    const scale = scaleFor(width, height)
    const indices = final ? [2] : [0, 1]
    for (const i of indices) {
      const area = areas[i]
      ctx.drawImage(
        photos[i % 2].canvas,
        width / 2 + (area.x - area.w / 2) * scale,
        height / 2 + (area.y - area.h / 2) * scale,
        area.w * scale,
        area.h * scale,
      )
    }
  }
  function render(data: Float32Array<ArrayBuffer>, width: number, height: number, dpr: number) {
    prepare(width, height, dpr)
    const scale = scaleFor(width, height)
    order.sort((first, second) => data[first * stride + Cell.CenterZ] - data[second * stride + Cell.CenterZ])
    for (const id of order) {
      const offset = id * stride,
        alpha = data[offset + Cell.Opacity]
      if (alpha < 0.014) continue
      const photo = photos[id < pairs ? 0 : 1].canvas
      const projectedScale = scale / (1 - data[offset + Cell.CenterZ] / lens),
        x = width / 2 + data[offset + Cell.CenterX] * projectedScale,
        y = height / 2 + data[offset + Cell.CenterY] * projectedScale
      const rightX = data[offset + Cell.RightX] * projectedScale,
        rightY = data[offset + Cell.RightY] * projectedScale,
        downX = data[offset + Cell.DownX] * projectedScale,
        downY = data[offset + Cell.DownY] * projectedScale
      const depth = data[offset + Cell.Thickness] * projectedScale,
        free = data[offset + Cell.FreeFlight],
        glow = data[offset + Cell.Absorption]
      const pigment = (shade: number) =>
        'rgb(' +
        [Cell.Red, Cell.Green, Cell.Blue]
          .map((j) => Math.min(255, Math.round(255 * data[offset + j] * shade)))
          .join(',') +
        ')'
      ctx.globalAlpha = alpha
      if (depth > 0.35) {
        const leftTop: Point = [x - (rightX + downX) / 2, y - (rightY + downY) / 2],
          rightTop: Point = [leftTop[0] + rightX, leftTop[1] + rightY],
          leftBottom: Point = [leftTop[0] + downX, leftTop[1] + downY]
        function side(corner: Point, color: string) {
          ctx.beginPath()
          ctx.moveTo(...leftTop)
          ctx.lineTo(...corner)
          ctx.lineTo(corner[0] - depth * 0.46, corner[1] - depth * 0.62)
          ctx.lineTo(leftTop[0] - depth * 0.46, leftTop[1] - depth * 0.62)
          ctx.closePath()
          ctx.fillStyle = color
          ctx.fill()
        }
        side(rightTop, pigment(1.11))
        side(leftBottom, pigment(0.62))
      }
      ctx.save()
      ctx.transform(rightX, rightY, downX, downY, x, y)
      if (free < 0.65) {
        ctx.drawImage(
          photo,
          data[offset + Cell.SourceU] * photo.width,
          data[offset + Cell.SourceV] * photo.height,
          data[offset + Cell.SourceWidth] * photo.width,
          data[offset + Cell.SourceHeight] * photo.height,
          -0.5,
          -0.5,
          1.01,
          1.01,
        )
      } else {
        ctx.fillStyle = pigment(0.96 + 0.17 * glow)
        ctx.fillRect(-0.5, -0.5, 1, 1)
      }
      if (free > 0.05) {
        ctx.strokeStyle = 'rgba(220,239,186,' + free * (0.24 + 0.65 * glow) + ')'
        ctx.lineWidth = Math.min(0.2, 0.7 / Math.max(1, Math.hypot(rightX, rightY)))
        ctx.strokeRect(-0.5, -0.5, 1, 1)
      }
      ctx.restore()
    }
    ctx.globalAlpha = 1
  }
  return { render, still }
}
