import { particleCount, particleStride, point, project, sceneScale, tileAt, tileCount, tileTravel, type Frame, type Print, type Vec3 } from './image-model'

type Point = [number, number]
export function createCanvasRenderer(canvas: HTMLCanvasElement, photos: HTMLCanvasElement[]) {
  const ctx = canvas.getContext('2d')!
  function polygon(vertices: Point[], color: string) {
    ctx.beginPath()
    ctx.moveTo(...vertices[0])
    for (let i = 1; i < vertices.length; i++) ctx.lineTo(...vertices[i])
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
  }
  function render(frame: Frame, width: number, height: number, dpr: number) {
    const w = Math.max(1, Math.round(width * dpr)), h = Math.max(1, Math.round(height * dpr))
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    const scale = sceneScale(width, height)
    const screen = (v: Vec3) => project(v, width, height, scale)
    function print(p: Print, photo: HTMLCanvasElement) {
      if (p.opacity < 0.008) return
      ctx.save()
      ctx.globalAlpha = p.opacity
      const at = (u: number, v: number, z = 0) => screen(point(p, u, v, z))
      const front = [at(0,0), at(1,0), at(1,1), at(0,1)]
      const back = [at(0,0,-4.3), at(1,0,-4.3), at(1,1,-4.3), at(0,1,-4.3)]
      for (const z of [-34, -19]) {
        ctx.beginPath()
        ctx.moveTo(...at(0,0,z))
        for (const [u,v] of [[1,0],[1,1],[0,1]]) ctx.lineTo(...at(u,v,z))
        ctx.closePath()
        ctx.strokeStyle = z === -34 ? 'rgba(170,191,153,.22)' : 'rgba(170,191,153,.40)'
        ctx.lineWidth = 0.8 * scale
        ctx.stroke()
      }
      if (p === frame.secret && p.erosion > 0.00001) {
        const mask = new Path2D()
        mask.rect(0,0,width,height)
        for (let i = 0; i < tileCount; i++) {
          const col = i % 4, row = Math.floor(i / 4)
          if (tileTravel(col,row,frame.progress) <= 0.008) continue
          const u = col*0.078, v = row/8
          mask.moveTo(...at(u,v))
          mask.lineTo(...at(u+0.078,v))
          mask.lineTo(...at(u+0.078,v+0.125))
          mask.lineTo(...at(u,v+0.125))
          mask.closePath()
        }
        ctx.clip(mask,'evenodd')
      }
      polygon(back, '#333b36')
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4
        polygon([back[i], back[j], front[j], front[i]], i < 2 ? '#68726a' : '#424b43')
      }
      ctx.beginPath()
      ctx.moveTo(...front[0])
      for (let i = 1; i < 4; i++) ctx.lineTo(...front[i])
      ctx.closePath()
      ctx.clip()
      ctx.save()
      ctx.transform((front[1][0]-front[0][0])/photo.width, (front[1][1]-front[0][1])/photo.width,
        (front[3][0]-front[0][0])/photo.height, (front[3][1]-front[0][1])/photo.height, front[0][0], front[0][1])
      ctx.drawImage(photo,0,0)
      ctx.restore()
      // Project small texture patches onto the same plane as the GPU vertices.
      const cols = 8, rows = 5, sw = photo.width / cols, sh = photo.height / rows
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const a = at(x / cols, y / rows), b = at((x + 1) / cols, y / rows), c = at(x / cols, (y + 1) / rows)
          ctx.save()
          ctx.transform((b[0]-a[0])/sw, (b[1]-a[1])/sw, (c[0]-a[0])/sh, (c[1]-a[1])/sh, a[0], a[1])
          ctx.drawImage(photo, x*sw, y*sh, sw, sh, 0, 0, sw+1, sh+1)
          ctx.restore()
        }
      }
      ctx.beginPath()
      ctx.moveTo(...front[0])
      for (let i = 1; i < 4; i++) ctx.lineTo(...front[i])
      ctx.closePath()
      ctx.strokeStyle = 'rgba(220,227,199,0.72)'
      ctx.lineWidth = 1.55 * scale
      ctx.stroke()
      ctx.restore()
    }
    const tiles = Array.from({length:tileCount}, (_,i) => tileAt(frame,i%4,Math.floor(i/4)))
      .filter(tile => tile.t > 0.008 && tile.t < 0.998).sort((a,b) => a.center[2]-b.center[2])
    function drawTiles(front: boolean) {
      const p = frame.cover
      for (const tile of tiles) {
        const plane = tile.center.reduce((sum,n,i) => sum+(n-p.center[i])*p.normal[i],0)
        if ((plane >= 0) !== front) continue
        const corners = [screen(tile.corner(0,0)),screen(tile.corner(1,0)),screen(tile.corner(1,1)),screen(tile.corner(0,1))]
        const [a,b,,d] = corners
        const fade = Math.min(1,(0.998-tile.t)/0.108)
        ctx.save()
        ctx.beginPath()
        ctx.moveTo(...a)
        for (let i=1;i<4;i++) ctx.lineTo(...corners[i])
        ctx.closePath()
        ctx.save()
        ctx.clip()
        ctx.transform(b[0]-a[0],b[1]-a[1],d[0]-a[0],d[1]-a[1],a[0],a[1])
        function patch(photo: HTMLCanvasElement, u: number, opacity: number) {
          ctx.globalAlpha = opacity * fade
          ctx.drawImage(photo,u*photo.width,tile.v*photo.height,0.078*photo.width,0.125*photo.height,0,0,1.01,1.01)
        }
        patch(photos[1],tile.sourceU,1)
        patch(photos[0],tile.targetU,Math.max(0,Math.min(1,(tile.t-0.38)/0.55)))
        ctx.restore()
        ctx.strokeStyle = tile.t < 0.45 ? 'rgba(239,166,92,0.74)' : 'rgba(201,240,128,0.78)'
        ctx.globalAlpha = Math.sin(Math.PI*tile.t)*fade
        ctx.lineWidth = Math.max(0.45,scale*0.85)
        ctx.stroke()
        ctx.restore()
      }
    }
    function particles(inFront: boolean) {
      const data = frame.particles, cover = frame.cover
      for (let i = 0; i < particleCount; i++) {
        const o = i * particleStride
        const x = data[o], y = data[o+1], z = data[o+2]
        const plane = (x-cover.center[0])*cover.normal[0] + (y-cover.center[1])*cover.normal[1] + (z-cover.center[2])*cover.normal[2]
        if ((plane >= 0) !== inFront || data[o+7] < 0.008) continue
        const [cx, cy] = screen([x,y,z])
        const s = data[o+3] * scale / (1-z/850)
        const a = data[o+4], b = data[o+5], aspect = data[o+6]
        const shade = (k: number) => 'rgb(' + [8,9,10].map(c => Math.min(255, Math.round(255 * data[o+c] * data[o+11] * k))).join(',') + ')'
        ctx.globalAlpha = data[o+7]
        if (s < 1.45) {
          ctx.fillStyle = shade(1)
          ctx.fillRect(cx-s/2, cy-s/2, s, s)
          continue
        }
        const dx = s*a/2, dy = s*b/2, ex = -s*b*aspect/2, ey = s*a*aspect/2
        const topLeft: Point = [cx-dx-ex,cy-dy-ey], topRight: Point = [cx+dx-ex,cy+dy-ey]
        const lowerLeft: Point = [cx-dx+ex,cy-dy+ey], lowerRight: Point = [cx+dx+ex,cy+dy+ey]
        const back = ([px,py]: Point): Point => [px-s*0.17, py-s*0.28]
        polygon([back(topLeft),back(topRight),topRight,topLeft], shade(1.23))
        polygon([back(topLeft),topLeft,lowerLeft,back(lowerLeft)], shade(0.59))
        polygon([topLeft,topRight,lowerRight,lowerLeft], shade(1))
      }
      ctx.globalAlpha = 1
    }
    print(frame.secret, photos[1])
    drawTiles(false)
    particles(false)
    print(frame.cover, photos[0])
    drawTiles(true)
    particles(true)
  }
  return { render }
}
