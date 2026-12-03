/// <reference types="@webgpu/types" />
import shader from './image-shaders.wgsl?raw'
import { particleCount, particleStride, photoWidth, photoHeight, sceneScale, tileCount, type Frame, type Print } from './image-model'

export async function createGpuRenderer(canvas: HTMLCanvasElement, photos: HTMLCanvasElement[], signal: AbortSignal, lost: () => void) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'low-power' })
  signal.throwIfAborted()
  if (!adapter) throw new Error('WebGPU adapter unavailable')
  const device = await adapter.requestDevice()
  const textures: GPUTexture[] = []
  const buffers: GPUBuffer[] = []
  let colorTarget: GPUTexture | undefined
  let depthTarget: GPUTexture | undefined
  let closed = false
  const ctx = canvas.getContext('webgpu')
  function failed() { if (!closed) { destroy(); lost() } }
  function destroy() {
    if (closed) return
    closed = true
    signal.removeEventListener('abort', destroy)
    device.removeEventListener('uncapturederror', failed)
    colorTarget?.destroy()
    depthTarget?.destroy()
    textures.forEach(texture => texture.destroy())
    buffers.forEach(buffer => buffer.destroy())
    ctx?.unconfigure()
    device.destroy()
  }
  try {
    signal.throwIfAborted()
    signal.addEventListener('abort', destroy, { once: true })
    if (!ctx) throw new Error('WebGPU canvas unavailable')
    const context = ctx
    device.addEventListener('uncapturederror', failed)
    void device.lost.then(failed)
    const format = navigator.gpu.getPreferredCanvasFormat()
    context.configure({ device, format, alphaMode: 'premultiplied' })
    const module = device.createShaderModule({ label: 'steganolab photographic prints', code: shader })
    const blend: GPUBlendState = {
      color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
    }
    function pipeline(vertex: string, fragment: string, items: GPUVertexBufferLayout[] = []) {
      return device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: vertex, buffers: items },
        fragment: { module, entryPoint: fragment, targets: [{ format, blend }] },
        primitive: { topology: 'triangle-list' },
        depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less-equal' },
        multisample: { count: 4 },
      })
    }
    const [prints, dust, tiles] = await Promise.all([
      pipeline('printVertex', 'printFragment'),
      pipeline('particleVertex', 'particleFragment', [{
        arrayStride: particleStride * 4, stepMode: 'instance',
        attributes: [0, 1, 2].map(n => ({ shaderLocation: n, offset: 16 * n, format: 'float32x4' as const })),
      }]),
      pipeline('tileVertex', 'tileFragment'),
    ])
    signal.throwIfAborted()
    if (closed) throw new Error('WebGPU device was lost')
    function buffer(size: number, usage: GPUBufferUsageFlags) {
      const result = device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST })
      buffers.push(result)
      return result
    }
    const stage = buffer(32, GPUBufferUsage.UNIFORM)
    const instances = buffer(particleCount * particleStride * 4, GPUBufferUsage.VERTEX)
    const stageGroups = [prints, dust, tiles].map(p => device.createBindGroup({
      layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: stage } }],
    }))
    const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
    const layers = photos.map(photo => {
      const texture = device.createTexture({
        size: [photoWidth, photoHeight], format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
      })
      textures.push(texture)
      device.queue.copyExternalImageToTexture({ source: photo }, { texture }, [photoWidth, photoHeight])
      const pose = buffer(64, GPUBufferUsage.UNIFORM)
      const group = device.createBindGroup({
        layout: prints.getBindGroupLayout(1),
        entries: [{ binding: 0, resource: { buffer: pose } }, { binding: 1, resource: sampler }, { binding: 2, resource: texture.createView() }],
      })
      return { pose, group, view: texture.createView() }
    })
    const tileGroup = device.createBindGroup({
      layout: tiles.getBindGroupLayout(1),
      entries: [{ binding: 0, resource: { buffer: layers[0].pose } }, { binding: 1, resource: sampler },
        { binding: 2, resource: layers[0].view }, { binding: 3, resource: { buffer: layers[1].pose } },
        { binding: 4, resource: layers[1].view }],
    })
    let oldWidth = 0, oldHeight = 0
    function poseBytes(print: Print) {
      return new Float32Array([...print.center, print.opacity, ...print.right, 0, ...print.down, 0, ...print.normal, print.erosion])
    }
    function render(frame: Frame, width: number, height: number, dpr: number) {
      if (closed) return
      const w = Math.max(1, Math.round(width * dpr)), h = Math.max(1, Math.round(height * dpr))
      if (w !== oldWidth || h !== oldHeight) {
        canvas.width = oldWidth = w
        canvas.height = oldHeight = h
        colorTarget?.destroy()
        depthTarget?.destroy()
        colorTarget = device.createTexture({ size: [w,h], sampleCount: 4, format, usage: GPUTextureUsage.RENDER_ATTACHMENT })
        depthTarget = device.createTexture({ size: [w,h], sampleCount: 4, format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT })
      }
      const scale = sceneScale(width, height)
      device.queue.writeBuffer(stage, 0, new Float32Array([2 * scale / width, -2 * scale / height, 0, 0, frame.progress, frame.time, 0, 0]))
      device.queue.writeBuffer(layers[0].pose, 0, poseBytes(frame.cover))
      device.queue.writeBuffer(layers[1].pose, 0, poseBytes(frame.secret))
      device.queue.writeBuffer(instances, 0, frame.particles)
      const encoder = device.createCommandEncoder()
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: colorTarget!.createView(), resolveTarget: context.getCurrentTexture().createView(),
          loadOp: 'clear', storeOp: 'discard', clearValue: { r: 0, g: 0, b: 0, a: 0 },
        }],
        depthStencilAttachment: { view: depthTarget!.createView(), depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 1 },
      })
      pass.setPipeline(prints)
      pass.setBindGroup(0, stageGroups[0])
      for (const layer of [layers[1], layers[0]]) {
        pass.setBindGroup(1, layer.group)
        pass.draw(48)
      }
      pass.setPipeline(tiles)
      pass.setBindGroup(0, stageGroups[2])
      pass.setBindGroup(1, tileGroup)
      pass.draw(36, tileCount)
      pass.setPipeline(dust)
      pass.setBindGroup(0, stageGroups[1])
      pass.setVertexBuffer(0, instances)
      pass.draw(18, particleCount)
      pass.end()
      device.queue.submit([encoder.finish()])
    }
    return { render, destroy }
  } catch (error) {
    destroy()
    throw error
  }
}
