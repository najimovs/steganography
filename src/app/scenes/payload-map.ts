type Point = [number, number]

/** A stationary copper circuit drawing for the empty carrier picker. */
export function attachPayloadMap(canvas: HTMLCanvasElement, picker: HTMLElement) {
  let ctx: CanvasRenderingContext2D | null = null
  try {
    ctx = canvas.getContext('2d')
  } catch {
    return
  }
  if (!ctx) return
  const context = ctx
  let pointerX = 0,
    pointerY = 0
  let pending = 0

  function draw() {
    const width = canvas.clientWidth,
      height = canvas.clientHeight
    if (!width || !height || canvas.hidden) return
    const density = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(width * density)
    canvas.height = Math.round(height * density)
    context.setTransform(density, 0, 0, density, 0, 0)
    const scale = Math.min(width / 300, height / 184)
    context.translate(width * 0.5, height * 0.48)
    context.scale(scale, scale)
    const project = (u: number, v: number, lift = 0): Point => [
      93 * u + 42 * v + pointerX * lift * 0.065,
      -24 * u + 42 * v - lift + pointerY * lift * 0.048,
    ]
    function path(points: Point[], close = false) {
      context.beginPath()
      context.moveTo(...points[0])
      for (const point of points.slice(1)) context.lineTo(...point)
      if (close) context.closePath()
    }
    function chip(factor: number, lift: number, fill: string, border: string) {
      path(
        [
          [-1, -1],
          [0.83, -1],
          [1, -0.77],
          [1, 1],
          [-1, 1],
        ].map(([u, v]) => project(u * factor, v * factor, lift)),
        true,
      )
      context.fillStyle = fill
      context.fill()
      context.strokeStyle = border
      context.lineWidth = 0.9
      context.stroke()
    }
    chip(1.04, -15, '#201913', '#60412f')
    chip(1.02, -9, '#2b211b', '#936142')
    chip(1, 0, '#211b18', '#db9666')
    for (let i = 0; i < 23; i++) {
      const u = -0.92 + (i * 1.82) / 22
      path([project(u, 1, -2), project(u, 1, -5)])
      context.strokeStyle = i % 4 === 0 ? '#f4ba87' : '#895b40'
      context.stroke()
    }
    for (let row = 0; row < 16; row++) {
      for (let column = 0; column < 29; column++) {
        const [x, y] = project(-0.92 + column * 0.064, -0.87 + row * 0.115)
        context.fillStyle = (column + row) % 5 === 0 ? '#916043' : '#593f31'
        context.fillRect(x, y, 1.25, 1.25)
      }
    }
    for (let lane = 0; lane < 14; lane++) {
      const side = lane % 2 === 0 ? -1 : 1
      const v = -0.78 + lane * 0.12
      const bend = 0.47 + (lane % 3) * 0.11
      const start = project(side * 0.15, v * 0.43, 2)
      const end = project(side * (0.78 + (lane % 2) * 0.12), v, 2)
      path([start, project(side * 0.38, v * 0.43, 2), project(side * bend, v, 2), end])
      context.strokeStyle = lane % 3 === 0 ? '#e7a976' : '#97613f'
      context.lineWidth = lane % 3 === 0 ? 1.3 : 0.8
      context.stroke()
      context.fillStyle = lane % 3 === 0 ? '#ffd7a0' : '#c28554'
      context.fillRect(end[0] - 1.55, end[1] - 1.55, 3.1, 3.1)
    }
    chip(0.34, 3, '#35261c', '#ae7650')
    chip(0.29, 8, '#32251e', '#e5ac7d')
    for (let row = 0; row < 7; row++)
      for (let col = 0; col < 9; col++) {
        const [x, y] = project((col - 4) * 0.053, (row - 3) * 0.072, 9)
        context.fillStyle = ['#ae7047', '#d4996b', '#f1c097', '#805a40'][(row * 7 + col * 3) % 4]
        context.fillRect(x - 1, y - 1, 2.1, 2.1)
      }
  }
  function redraw() {
    cancelAnimationFrame(pending)
    pending = requestAnimationFrame(draw)
  }
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  picker.addEventListener('pointermove', (event) => {
    if (reduced.matches || canvas.hidden) return
    const rect = picker.getBoundingClientRect()
    pointerX = (2 * (event.clientX - rect.left)) / rect.width - 1
    pointerY = (2 * (event.clientY - rect.top)) / rect.height - 1
    redraw()
  })
  picker.addEventListener('pointerleave', () => {
    pointerX = pointerY = 0
    redraw()
  })
  new ResizeObserver(redraw).observe(canvas)
  redraw()
}
