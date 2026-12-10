/**
 * WGSL 構造体 (TableParams / RenderParams / BlitParams) と厳密に一致する Uniform Buffer パッキング。
 * すべてのフィールドを 16-byte アライメント境界に合わせて配置する。
 */

import type { CameraBasis } from '../camera/orbitCamera';
import {
  computePlanetCenter,
  type AAMode,
  type AppParams,
  type GridMode,
} from '../state/appState';

/** orbitTable.wgsl の TableParams (32 bytes = 8 * 4 bytes) */
export const TABLE_PARAMS_BYTE_SIZE = 32;

/** raytrace.wgsl の RenderParams (256 bytes = 16 * vec4) */
export const RENDER_PARAMS_BYTE_SIZE = 256;

/** blit.wgsl の BlitParams (16 bytes = vec2<f32> + 2 * u32) */
export const BLIT_PARAMS_BYTE_SIZE = 16;

/** OrbitHeader (16 bytes = u32 + 3 * f32) */
export const ORBIT_HEADER_BYTE_SIZE = 16;

export interface TableUniformInput {
  r0: number;
  rs: number;
  worldRadius: number;
  bMax: number;
  phiMax: number;
  numBSamples: number;
  numPhiSamples: number;
  maxSteps: number;
}

export function writeTableUniforms(
  buffer: ArrayBuffer,
  input: TableUniformInput,
): void {
  const f32 = new Float32Array(buffer);
  const u32 = new Uint32Array(buffer);

  f32[0] = input.r0;
  f32[1] = input.rs;
  f32[2] = input.worldRadius;
  f32[3] = input.bMax;
  f32[4] = input.phiMax;
  u32[5] = input.numBSamples >>> 0;
  u32[6] = input.numPhiSamples >>> 0;
  u32[7] = input.maxSteps >>> 0;
}

export interface RenderUniformInput {
  camera: CameraBasis;
  params: AppParams;
  aspect: number;
  offscreenWidth: number;
  offscreenHeight: number;
  rs: number;
  bMax: number;
  phiMax: number;
  numBSamples: number;
  numPhiSamples: number;
}

function encodeGridMode(mode: GridMode): number {
  switch (mode) {
    case 'off':
      return 0;
    case 'cage':
      return 1;
    case 'cubemap':
      return 2;
  }
}

function encodeAASampleCount(mode: AAMode): number {
  switch (mode) {
    case 'ssaa2x':
      return 2;
    case 'ssaa4x':
      return 4;
    case 'off':
    case 'fxaa':
      return 1;
  }
}

export function writeRenderUniforms(
  buffer: ArrayBuffer,
  input: RenderUniformInput,
): void {
  const f32 = new Float32Array(buffer);
  const u32 = new Uint32Array(buffer);
  const { camera, params } = input;
  const tanHalfFov = Math.tan(((params.fovDeg * Math.PI) / 180) * 0.5);

  // [0..3] camPosR0: vec4<f32>
  f32[0] = camera.position[0];
  f32[1] = camera.position[1];
  f32[2] = camera.position[2];
  f32[3] = camera.radius;

  // [4..7] camForwardFov: vec4<f32>
  f32[4] = camera.forward[0];
  f32[5] = camera.forward[1];
  f32[6] = camera.forward[2];
  f32[7] = tanHalfFov;

  // [8..11] camRightAspect: vec4<f32>
  f32[8] = camera.right[0];
  f32[9] = camera.right[1];
  f32[10] = camera.right[2];
  f32[11] = input.aspect;

  // [12..15] camUpRs: vec4<f32>
  f32[12] = camera.up[0];
  f32[13] = camera.up[1];
  f32[14] = camera.up[2];
  f32[15] = input.rs;

  // [16..19] diskAndBounds: vec4<f32>
  f32[16] = params.diskInnerR;
  f32[17] = params.diskOuterR;
  f32[18] = input.bMax;
  f32[19] = input.phiMax;

  // [20..23] tableAndFlags: vec4<u32>
  u32[20] = input.numBSamples >>> 0;
  u32[21] = input.numPhiSamples >>> 0;
  u32[22] = encodeGridMode(params.gridMode);
  u32[23] = encodeAASampleCount(params.aaMode);

  // [24..27] resolutionAndInv: vec4<f32> (オフスクリーン解像度とその逆数)
  const w = Math.max(1, input.offscreenWidth);
  const h = Math.max(1, input.offscreenHeight);
  f32[24] = w;
  f32[25] = h;
  f32[26] = 1 / w;
  f32[27] = 1 / h;

  // [28..31] sceneFlags: vec4<u32>
  const planetCount = params.planetVisible ? 1 : 0;
  u32[28] = params.showStars ? 1 : 0;
  u32[29] = planetCount;
  u32[30] = 0;
  u32[31] = 0;

  // [32..47] planets: array<vec4<f32>, 4> (xyz: center, w: radius)
  // [48..63] planetColors: array<vec4<f32>, 4> (rgb: baseColor, a: 1.0)
  f32.fill(0, 32, 64);
  if (planetCount > 0) {
    const center = computePlanetCenter(params);
    f32[32] = center[0];
    f32[33] = center[1];
    f32[34] = center[2];
    f32[35] = params.planetRadius;

    // アニメ調で降着円盤(アンバー)と対比が映えるターコイズ・シアン系惑星色
    f32[48] = 0.30;
    f32[49] = 0.72;
    f32[50] = 0.94;
    f32[51] = 1.0;
  }
}

export function writeBlitUniforms(
  buffer: ArrayBuffer,
  offscreenWidth: number,
  offscreenHeight: number,
  enableFxaa: boolean,
): void {
  const f32 = new Float32Array(buffer);
  const u32 = new Uint32Array(buffer);
  const w = Math.max(1, offscreenWidth);
  const h = Math.max(1, offscreenHeight);

  f32[0] = 1 / w;
  f32[1] = 1 / h;
  u32[2] = enableFxaa ? 1 : 0;
  u32[3] = 0;
}
