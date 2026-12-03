/// <reference types="@webgpu/types" />
import code from './pixel-merge.wgsl?raw'
import { pairs, scaleFor, stride, type Photo } from './pixel-merge-model'

export async function mergeGpu(
  canvas: HTMLCanvasElement,
  photos: Photo[],
  signal: AbortSignal,
  onLoss: () => void,
) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'low-power' })
  signal.throwIfAborted()
  if (!adapter) throw new Error('WebGPU unavailable')
  const device = await adapter.requestDevice()
  const context = canvas.getContext('webgpu')
  const buffers: GPUBuffer[] = [],
    textures: GPUTexture[] = []
  let depth: GPUTexture | undefined
  let closed = false
  function loss() {
    if (!closed) {
      destroy()
      onLoss()
    }
  }
  function destroy() {
    if (closed) return
    closed = true
    signal.removeEventListener('abort', destroy)
    device.removeEventListener('uncapturederror', loss)
    buffers.forEach((b) => b.destroy())
    textures.forEach((t) => t.destroy())
    depth?.destroy()
    context?.unconfigure()
    device.destroy()
  }
  try {
    signal.throwIfAborted()
    if (!context) throw new Error('WebGPU canvas unavailable')
    signal.addEventListener('abort', destroy, { once: true })
    device.addEventListener('uncapturederror', loss)
    void device.lost.then(loss)
    const format = navigator.gpu.getPreferredCanvasFormat()
    context.configure({ device, format, alphaMode: 'premultiplied' })
    const module = device.createShaderModule({ code, label: 'Image pixel absorption' })
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: {
        module,
        entryPoint: 'vertexMain',
        buffers: [
          {
            arrayStride: 4 * stride,
            stepMode: 'instance',
            attributes: [0, 1, 2, 3, 4].map((n) => ({
              shaderLocation: n,
              offset: n * 16,
              format: 'float32x4' as const,
            })),
          },
        ],
      },
      fragment: {
        module,
        entryPoint: 'fragmentMain',
        targets: [
          {
            format,
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
      depthStencil: { format: 'depth24plus', depthCompare: 'less-equal', depthWriteEnabled: true },
    })
    signal.throwIfAborted()
    if (closed) throw new Error('WebGPU device was lost')
    const stage = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
    const tiles = device.createBuffer({
      size: pairs * 2 * stride * 4,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    })
    buffers.push(stage, tiles)
    const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
    const groups = photos.map(({ canvas: photo }) => {
      const size = [photo.width, photo.height]
      const texture = device.createTexture({
        size,
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
      })
      textures.push(texture)
      device.queue.copyExternalImageToTexture({ source: photo }, { texture }, size)
      return device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: stage } },
          { binding: 1, resource: sampler },
          { binding: 2, resource: texture.createView() },
        ],
      })
    })
    const drawable = context
    function render(data: Float32Array<ArrayBuffer>, w: number, h: number, dpr: number) {
      if (closed) return
      const pw = Math.max(1, Math.round(w * dpr)),
        ph = Math.max(1, Math.round(h * dpr))
      if (!depth || canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw
        canvas.height = ph
        depth?.destroy()
        depth = device.createTexture({
          size: [pw, ph],
          format: 'depth24plus',
          usage: GPUTextureUsage.RENDER_ATTACHMENT,
        })
      }
      const scale = scaleFor(w, h)
      device.queue.writeBuffer(stage, 0, new Float32Array([(2 * scale) / w, (-2 * scale) / h, 0, 0]))
      device.queue.writeBuffer(tiles, 0, data)
      const encoder = device.createCommandEncoder()
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: drawable.getCurrentTexture().createView(),
            loadOp: 'clear',
            storeOp: 'store',
            clearValue: [0, 0, 0, 0],
          },
        ],
        depthStencilAttachment: {
          view: depth!.createView(),
          depthLoadOp: 'clear',
          depthStoreOp: 'discard',
          depthClearValue: 1,
        },
      })
      pass.setPipeline(pipeline)
      pass.setVertexBuffer(0, tiles)
      for (const [i, group] of groups.entries()) {
        pass.setBindGroup(0, group)
        pass.draw(36, pairs, 0, i * pairs)
      }
      pass.end()
      device.queue.submit([encoder.finish()])
    }
    return { render, destroy }
  } catch (error) {
    destroy()
    throw error
  }
}
