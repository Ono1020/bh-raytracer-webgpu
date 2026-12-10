/**
 * WebGPU 3 パスレンダラ:
 *   Pass 1 (Compute): orbitTable.wgsl で軌道表 u(φ) を GPU 並列生成 (r_0 変化時のみ実行)
 *   Pass 2 (Render):  raytrace.wgsl でオフスクリーンテクスチャへ表引き描画
 *   Pass 3 (Render):  blit.wgsl で Nearest / Linear 拡大表示
 */

import type { CameraBasis } from '../camera/orbitCamera';
import {
  MAX_B_SAMPLES,
  MAX_RK4_STEPS,
  NUM_PHI_SAMPLES,
  PHI_MAX,
  RS,
  WORLD_RADIUS,
} from '../physics/constants';
import { buildBSamples, computeBMax } from '../physics/orbitSamples';
import orbitTableShaderCode from '../shaders/orbitTable.wgsl?raw';
import raytraceShaderCode from '../shaders/raytrace.wgsl?raw';
import blitShaderCode from '../shaders/blit.wgsl?raw';
import {
  computeOffscreenSize,
  type AppParams,
  type OffscreenSize,
} from '../state/appState';
import {
  BLIT_PARAMS_BYTE_SIZE,
  ORBIT_HEADER_BYTE_SIZE,
  RENDER_PARAMS_BYTE_SIZE,
  TABLE_PARAMS_BYTE_SIZE,
  writeBlitUniforms,
  writeRenderUniforms,
  writeTableUniforms,
} from './uniformLayout';

export class WebGPUInitError extends Error {
  public readonly reason: 'no-api' | 'no-adapter' | 'no-device' | 'no-context';

  constructor(
    reason: 'no-api' | 'no-adapter' | 'no-device' | 'no-context',
    message: string,
  ) {
    super(message);
    this.name = 'WebGPUInitError';
    this.reason = reason;
  }
}

export interface RenderTelemetry {
  offscreenWidth: number;
  offscreenHeight: number;
  rebuiltOrbitTable: boolean;
}

export class WebGPURenderer {
  private readonly device: GPUDevice;
  private readonly context: GPUCanvasContext;

  private readonly computePipeline: GPUComputePipeline;
  private readonly raytracePipeline: GPURenderPipeline;
  private readonly blitPipeline: GPURenderPipeline;

  private readonly tableUniformBuffer: GPUBuffer;
  private readonly renderUniformBuffer: GPUBuffer;
  private readonly blitUniformBuffer: GPUBuffer;
  private readonly bSamplesBuffer: GPUBuffer;
  private readonly orbitHeadersBuffer: GPUBuffer;
  private readonly uSamplesBuffer: GPUBuffer;

  private readonly computeBindGroup: GPUBindGroup;
  private readonly raytraceBindGroup: GPUBindGroup;

  private readonly nearestSampler: GPUSampler;
  private readonly linearSampler: GPUSampler;

  private offscreenTexture: GPUTexture | null = null;
  private offscreenView: GPUTextureView | null = null;
  private blitBindGroupNearest: GPUBindGroup | null = null;
  private blitBindGroupLinear: GPUBindGroup | null = null;
  private offscreenSize: OffscreenSize = { width: 0, height: 0 };

  private readonly tableUniformStaging = new ArrayBuffer(TABLE_PARAMS_BYTE_SIZE);
  private readonly renderUniformStaging = new ArrayBuffer(RENDER_PARAMS_BYTE_SIZE);
  private readonly blitUniformStaging = new ArrayBuffer(BLIT_PARAMS_BYTE_SIZE);

  private orbitTableDirty = true;
  private lastR0 = -1;
  private currentNumBSamples = 0;
  private currentBMax = 0;

  private constructor(
    device: GPUDevice,
    context: GPUCanvasContext,
    computePipeline: GPUComputePipeline,
    raytracePipeline: GPURenderPipeline,
    blitPipeline: GPURenderPipeline,
  ) {
    this.device = device;
    this.context = context;
    this.computePipeline = computePipeline;
    this.raytracePipeline = raytracePipeline;
    this.blitPipeline = blitPipeline;

    this.tableUniformBuffer = device.createBuffer({
      label: 'TableParamsUniform',
      size: TABLE_PARAMS_BYTE_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.renderUniformBuffer = device.createBuffer({
      label: 'RenderParamsUniform',
      size: RENDER_PARAMS_BYTE_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.blitUniformBuffer = device.createBuffer({
      label: 'BlitParamsUniform',
      size: BLIT_PARAMS_BYTE_SIZE,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    // 2 branch × MAX_B_SAMPLES 本分を事前確保し、r_0 変化時のバッファ再生成を不要にする
    const totalEntries = 2 * MAX_B_SAMPLES;
    this.bSamplesBuffer = device.createBuffer({
      label: 'BSamplesStorage',
      size: MAX_B_SAMPLES * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.orbitHeadersBuffer = device.createBuffer({
      label: 'OrbitHeadersStorage',
      size: totalEntries * ORBIT_HEADER_BYTE_SIZE,
      usage: GPUBufferUsage.STORAGE,
    });
    this.uSamplesBuffer = device.createBuffer({
      label: 'USamplesStorage',
      size: totalEntries * NUM_PHI_SAMPLES * 4,
      usage: GPUBufferUsage.STORAGE,
    });

    this.computeBindGroup = device.createBindGroup({
      label: 'ComputeBindGroup',
      layout: this.computePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.tableUniformBuffer } },
        { binding: 1, resource: { buffer: this.bSamplesBuffer } },
        { binding: 2, resource: { buffer: this.orbitHeadersBuffer } },
        { binding: 3, resource: { buffer: this.uSamplesBuffer } },
      ],
    });

    this.raytraceBindGroup = device.createBindGroup({
      label: 'RaytraceBindGroup',
      layout: this.raytracePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.renderUniformBuffer } },
        { binding: 1, resource: { buffer: this.bSamplesBuffer } },
        { binding: 2, resource: { buffer: this.orbitHeadersBuffer } },
        { binding: 3, resource: { buffer: this.uSamplesBuffer } },
      ],
    });

    this.nearestSampler = device.createSampler({
      label: 'NearestSampler',
      magFilter: 'nearest',
      minFilter: 'nearest',
    });

    this.linearSampler = device.createSampler({
      label: 'LinearSampler',
      magFilter: 'linear',
      minFilter: 'linear',
    });
  }

  public static async create(
    canvas: HTMLCanvasElement,
    onDeviceLost: (message: string) => void,
  ): Promise<WebGPURenderer> {
    if (!('gpu' in navigator) || !navigator.gpu) {
      throw new WebGPUInitError(
        'no-api',
        'このブラウザは WebGPU (navigator.gpu) に対応していません。',
      );
    }

    const adapter = await navigator.gpu.requestAdapter({
      powerPreference: 'high-performance',
    });
    if (!adapter) {
      throw new WebGPUInitError(
        'no-adapter',
        '利用可能な WebGPU GPU アダプタが見つかりませんでした。',
      );
    }

    let device: GPUDevice;
    try {
      device = await adapter.requestDevice();
    } catch (err) {
      throw new WebGPUInitError(
        'no-device',
        `WebGPU デバイスの初期化に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    void device.lost.then((info) => {
      if (info.reason !== 'destroyed') {
        onDeviceLost(info.message || 'GPU デバイスがロストしました。');
      }
    });

    device.addEventListener('uncapturederror', (ev) => {
      console.error('[WebGPU uncapturederror]', ev.error);
    });

    const context = canvas.getContext('webgpu');
    if (!context) {
      throw new WebGPUInitError(
        'no-context',
        'Canvas から WebGPU コンテキストを取得できませんでした。',
      );
    }

    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({
      device,
      format,
      alphaMode: 'opaque',
    });

    const tableModule = device.createShaderModule({
      label: 'orbitTable.wgsl',
      code: orbitTableShaderCode,
    });
    const raytraceModule = device.createShaderModule({
      label: 'raytrace.wgsl',
      code: raytraceShaderCode,
    });
    const blitModule = device.createShaderModule({
      label: 'blit.wgsl',
      code: blitShaderCode,
    });

    // メインスレッドのUIフリーズを防ぐため非同期パイプライン作成を使用する
    const [computePipeline, raytracePipeline, blitPipeline] = await Promise.all([
      device.createComputePipelineAsync({
        label: 'OrbitTableComputePipeline',
        layout: 'auto',
        compute: {
          module: tableModule,
          entryPoint: 'main',
        },
      }),
      device.createRenderPipelineAsync({
        label: 'RaytraceOffscreenPipeline',
        layout: 'auto',
        vertex: {
          module: raytraceModule,
          entryPoint: 'vsMain',
        },
        fragment: {
          module: raytraceModule,
          entryPoint: 'fsMain',
          targets: [{ format: 'rgba8unorm' }],
        },
        primitive: { topology: 'triangle-list' },
      }),
      device.createRenderPipelineAsync({
        label: 'BlitPresentPipeline',
        layout: 'auto',
        vertex: {
          module: blitModule,
          entryPoint: 'vsMain',
        },
        fragment: {
          module: blitModule,
          entryPoint: 'fsMain',
          targets: [{ format }],
        },
        primitive: { topology: 'triangle-list' },
      }),
    ]);

    return new WebGPURenderer(
      device,
      context,
      computePipeline,
      raytracePipeline,
      blitPipeline,
    );
  }

  public markOrbitTableDirty(): void {
    this.orbitTableDirty = true;
  }

  private ensureOffscreenTarget(
    viewportWidth: number,
    viewportHeight: number,
    maxResolution: number,
  ): OffscreenSize {
    const nextSize = computeOffscreenSize(viewportWidth, viewportHeight, maxResolution);
    if (
      this.offscreenTexture &&
      nextSize.width === this.offscreenSize.width &&
      nextSize.height === this.offscreenSize.height
    ) {
      return this.offscreenSize;
    }

    // 解像度・リサイズ変更時は古いテクスチャを明示的に破棄する
    if (this.offscreenTexture) {
      this.offscreenTexture.destroy();
    }

    this.offscreenTexture = this.device.createTexture({
      label: 'OffscreenRaytraceTexture',
      size: [nextSize.width, nextSize.height, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.offscreenView = this.offscreenTexture.createView();

    const layout = this.blitPipeline.getBindGroupLayout(0);
    this.blitBindGroupNearest = this.device.createBindGroup({
      label: 'BlitBindGroupNearest',
      layout,
      entries: [
        { binding: 0, resource: this.nearestSampler },
        { binding: 1, resource: this.offscreenView },
        { binding: 2, resource: { buffer: this.blitUniformBuffer } },
      ],
    });
    this.blitBindGroupLinear = this.device.createBindGroup({
      label: 'BlitBindGroupLinear',
      layout,
      entries: [
        { binding: 0, resource: this.linearSampler },
        { binding: 1, resource: this.offscreenView },
        { binding: 2, resource: { buffer: this.blitUniformBuffer } },
      ],
    });

    this.offscreenSize = nextSize;
    return nextSize;
  }

  public render(
    canvas: HTMLCanvasElement,
    camera: CameraBasis,
    params: AppParams,
  ): RenderTelemetry {
    const targetSize = this.ensureOffscreenTarget(
      canvas.width,
      canvas.height,
      params.maxResolution,
    );

    const encoder = this.device.createCommandEncoder({ label: 'FrameCommandEncoder' });
    let rebuiltOrbitTable = false;

    // カメラ距離 r_0 が変化したときのみ軌道表を再構築する
    if (this.orbitTableDirty || Math.abs(camera.radius - this.lastR0) > 1e-6) {
      const bSamples = buildBSamples(camera.radius, RS);
      const bMax = computeBMax(camera.radius, RS);
      this.currentNumBSamples = bSamples.length;
      this.currentBMax = bMax;

      this.device.queue.writeBuffer(this.bSamplesBuffer, 0, bSamples.buffer);
      writeTableUniforms(this.tableUniformStaging, {
        r0: camera.radius,
        rs: RS,
        worldRadius: WORLD_RADIUS,
        bMax,
        phiMax: PHI_MAX,
        numBSamples: this.currentNumBSamples,
        numPhiSamples: NUM_PHI_SAMPLES,
        maxSteps: MAX_RK4_STEPS,
      });
      this.device.queue.writeBuffer(this.tableUniformBuffer, 0, this.tableUniformStaging);

      const computePass = encoder.beginComputePass({ label: 'OrbitTableComputePass' });
      computePass.setPipeline(this.computePipeline);
      computePass.setBindGroup(0, this.computeBindGroup);
      const totalEntries = 2 * this.currentNumBSamples;
      computePass.dispatchWorkgroups(Math.ceil(totalEntries / 64));
      computePass.end();

      this.lastR0 = camera.radius;
      this.orbitTableDirty = false;
      rebuiltOrbitTable = true;
    }

    const aspect = targetSize.width / Math.max(1, targetSize.height);
    writeRenderUniforms(this.renderUniformStaging, {
      camera,
      params,
      aspect,
      offscreenWidth: targetSize.width,
      offscreenHeight: targetSize.height,
      rs: RS,
      bMax: this.currentBMax,
      phiMax: PHI_MAX,
      numBSamples: this.currentNumBSamples,
      numPhiSamples: NUM_PHI_SAMPLES,
    });
    this.device.queue.writeBuffer(this.renderUniformBuffer, 0, this.renderUniformStaging);

    const enableFxaa = params.aaMode === 'fxaa';
    writeBlitUniforms(
      this.blitUniformStaging,
      targetSize.width,
      targetSize.height,
      enableFxaa,
    );
    this.device.queue.writeBuffer(this.blitUniformBuffer, 0, this.blitUniformStaging);

    // Pass 2: オフスクリーンレイトレーシング描画
    if (this.offscreenView) {
      const rtPass = encoder.beginRenderPass({
        label: 'OffscreenRaytracePass',
        colorAttachments: [
          {
            view: this.offscreenView,
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });
      rtPass.setPipeline(this.raytracePipeline);
      rtPass.setBindGroup(0, this.raytraceBindGroup);
      rtPass.draw(3);
      rtPass.end();
    }

    // Pass 3: スワップチェーンへ拡大 Blit（FXAA 時は必ず Linear サンプラーを使用）
    const swapView = this.context.getCurrentTexture().createView();
    const useNearest = !enableFxaa && params.filterMode === 'nearest';
    const blitGroup = useNearest
      ? this.blitBindGroupNearest
      : this.blitBindGroupLinear;

    if (blitGroup) {
      const blitPass = encoder.beginRenderPass({
        label: 'BlitPresentPass',
        colorAttachments: [
          {
            view: swapView,
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });
      blitPass.setPipeline(this.blitPipeline);
      blitPass.setBindGroup(0, blitGroup);
      blitPass.draw(3);
      blitPass.end();
    }

    this.device.queue.submit([encoder.finish()]);

    return {
      offscreenWidth: targetSize.width,
      offscreenHeight: targetSize.height,
      rebuiltOrbitTable,
    };
  }

  public destroy(): void {
    if (this.offscreenTexture) {
      this.offscreenTexture.destroy();
      this.offscreenTexture = null;
    }
    this.tableUniformBuffer.destroy();
    this.renderUniformBuffer.destroy();
    this.blitUniformBuffer.destroy();
    this.bSamplesBuffer.destroy();
    this.orbitHeadersBuffer.destroy();
    this.uSamplesBuffer.destroy();
    this.device.destroy();
  }
}
