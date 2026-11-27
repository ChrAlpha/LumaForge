import type { ColorGraphIntent, Look } from '@lumaforge/luma-color-runtime'
import {
  isSelectiveColorNeutral,
  LUT_SIZE,
  NEUTRAL_SELECTIVE_COLOR,
  normalizeSelectiveColorParams,
  resolveSelectiveColorParams,
} from '@lumaforge/luma-color-runtime'

import type { RawUploadInput } from './contract'
import type { WebGPUPrograms } from './programs'
import { padLut, uploadRgb16, validateImageUpload } from './texture-data'

function beginClearedPass(encoder: GPUCommandEncoder, view: GPUTextureView) {
  return encoder.beginRenderPass({
    colorAttachments: [
      { view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] },
    ],
  })
}

/** Textures and bind groups change only with source, LUT, or dimensions. */
export class WebGPUImages {
  input: GPUTexture | null = null
  processed: GPUTexture | null = null
  processedView: GPUTextureView | null = null
  inputGroup: GPUBindGroup | null = null
  outputGroup: GPUBindGroup | null = null
  lutGroup!: GPUBindGroup
  selectiveGroup!: GPUBindGroup
  inputUpload: RawUploadInput | null = null
  lutData: Look | null = null
  selectiveActive = false
  textureAllocations = 0
  uploadedBytes = 0
  private lut: GPUTexture | null = null
  private fallback: GPUTexture
  private selective: GPUTexture
  private selectiveSignature = ''
  private readonly selectiveData = new Float32Array(LUT_SIZE * 4)
  private readonly linear: GPUSampler
  private readonly nearest: GPUSampler

  constructor(
    private readonly device: GPUDevice,
    private readonly programs: WebGPUPrograms,
  ) {
    this.linear = device.createSampler({
      minFilter: 'linear',
      magFilter: 'linear',
    })
    this.nearest = device.createSampler()
    // A caller cannot register this owner until construction succeeds.
    // Keep partial allocations local so a failed constructor releases them.
    const allocated: GPUTexture[] = []
    try {
      this.fallback = this.createTexture([1, 1, 1], 'rgba32float', '3d')
      allocated.push(this.fallback)
      device.queue.writeTexture(
        { texture: this.fallback },
        new Float32Array([0, 0, 0, 1]),
        { bytesPerRow: 16 },
        [1, 1, 1],
      )
      this.selective = this.createTexture([LUT_SIZE, 1], 'rgba32float')
      allocated.push(this.selective)
      this.selectiveGroup = device.createBindGroup({
        layout: programs.selectiveLayout,
        entries: [{ binding: 0, resource: this.selective.createView() }],
      })
      this.rebindLut()
      this.updateSelectiveColor(NEUTRAL_SELECTIVE_COLOR)
    } catch (error) {
      for (const texture of allocated) texture.destroy()
      throw error
    }
  }

  private createTexture(
    size: [number, number] | [number, number, number],
    format: GPUTextureFormat,
    dimension: GPUTextureDimension = '2d',
  ) {
    const texture = this.device.createTexture({
      label: `raw-preview-${format}`,
      size,
      format,
      dimension,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    })
    this.textureAllocations++
    return texture
  }

  uploadImage(input: RawUploadInput) {
    validateImageUpload(input, this.device.limits.maxTextureDimension2D)
    if (
      !this.input ||
      this.input.width !== input.width ||
      this.input.height !== input.height
    ) {
      this.clearImage()
      this.input = this.createTexture([input.width, input.height], 'rgba16uint')
      this.inputGroup = this.device.createBindGroup({
        layout: this.programs.inputU16Layout,
        entries: [
          { binding: 0, resource: this.input.createView() },
          { binding: 1, resource: this.nearest },
        ],
      })
      this.processed = this.device.createTexture({
        label: 'raw-preview-processed',
        size: [input.width, input.height],
        format: 'rgba16float',
        usage:
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.RENDER_ATTACHMENT |
          GPUTextureUsage.COPY_SRC,
      })
      this.textureAllocations++
      this.processedView = this.processed.createView()
      this.outputGroup = this.outputGroupFor(this.processedView)
    }
    uploadRgb16(this.device, this.input, input)
    this.inputUpload = input
    this.uploadedBytes += input.width * input.height * 8
  }

  clearImage() {
    this.input?.destroy()
    this.processed?.destroy()
    this.input = this.processed = null
    this.processedView = null
    this.inputGroup = this.outputGroup = null
    this.inputUpload = null
  }

  outputGroupFor(view: GPUTextureView) {
    return this.device.createBindGroup({
      layout: this.programs.outputLayout,
      entries: [
        { binding: 0, resource: view },
        { binding: 1, resource: this.linear },
      ],
    })
  }

  uploadLUT(look: Look) {
    const lut = look.operator
    try {
      if (
        !Number.isSafeInteger(lut.size) ||
        lut.size < 2 ||
        lut.size > this.device.limits.maxTextureDimension3D ||
        lut.data.length !== lut.size ** 3 * 3
      ) {
        throw new Error('GPU_LUT_LAYOUT_INVALID')
      }
      if (
        this.lutData?.operator.data === lut.data &&
        this.lutData.operator.size === lut.size
      ) {
        this.lutData = look
        return
      }
      if (!this.lut || this.lut.width !== lut.size) {
        this.lut?.destroy()
        this.lut = null
        this.lut = this.createTexture(
          [lut.size, lut.size, lut.size],
          'rgba32float',
          '3d',
        )
        this.rebindLut()
      }
      this.device.queue.writeTexture(
        { texture: this.lut },
        padLut(lut.data),
        { bytesPerRow: lut.size * 16, rowsPerImage: lut.size },
        [lut.size, lut.size, lut.size],
      )
      this.uploadedBytes += lut.size ** 3 * 16
      this.lutData = look
    } catch (error) {
      // Callers degrade to an unstyled preview after a failed replacement.
      // Release both a previous LUT and any partially created replacement.
      this.clearLUT()
      throw error
    }
  }

  clearLUT() {
    this.lut?.destroy()
    this.lut = null
    this.lutData = null
    this.rebindLut()
  }

  private rebindLut() {
    this.lutGroup = this.device.createBindGroup({
      layout: this.programs.lutLayout,
      entries: [
        {
          binding: 0,
          resource: (this.lut ?? this.fallback).createView({ dimension: '3d' }),
        },
        {
          binding: 1,
          resource: this.device.features.has('float32-filterable')
            ? this.linear
            : this.nearest,
        },
      ],
    })
  }

  updateSelectiveColor(bands: ColorGraphIntent['selectiveColor']) {
    const normalized = normalizeSelectiveColorParams({ selectiveColor: bands })
    const signature = JSON.stringify(normalized)
    if (signature === this.selectiveSignature) return
    resolveSelectiveColorParams({ selectiveColor: bands }, this.selectiveData)
    this.selectiveActive = !isSelectiveColorNeutral(normalized)
    this.device.queue.writeTexture(
      { texture: this.selective },
      this.selectiveData,
      { bytesPerRow: LUT_SIZE * 16 },
      [LUT_SIZE, 1],
    )
    this.uploadedBytes += this.selectiveData.byteLength
    this.selectiveSignature = signature
  }

  get estimatedBytes() {
    const input = this.inputUpload
    return (
      (input ? input.width * input.height * 16 : 0) +
      (this.lutData?.operator.size ?? 0) ** 3 * 16 +
      LUT_SIZE * 16 +
      16
    )
  }

  /** Draws the processed target from the source, LUT and HSL bands. */
  encodeProcess(
    encoder: GPUCommandEncoder,
    pipeline: GPURenderPipeline,
    uniforms: GPUBindGroup,
  ) {
    const pass = beginClearedPass(encoder, this.processedView!)
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, uniforms)
    pass.setBindGroup(1, this.inputGroup!)
    pass.setBindGroup(2, this.lutGroup)
    pass.setBindGroup(3, this.selectiveGroup)
    pass.draw(3)
    pass.end()
  }

  /** Draws the processed target into an output view. */
  encodeOutput(
    encoder: GPUCommandEncoder,
    pipeline: GPURenderPipeline,
    target: GPUTextureView,
  ) {
    const pass = beginClearedPass(encoder, target)
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, this.outputGroup!)
    pass.draw(3)
    pass.end()
  }

  dispose() {
    this.clearImage()
    this.lut?.destroy()
    this.lut = null
    this.lutData = null
    this.fallback.destroy()
    this.selective.destroy()
  }
}
