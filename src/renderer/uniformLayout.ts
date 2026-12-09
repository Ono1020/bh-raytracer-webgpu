/**
 * WGSL 構造体 (TableParams / RenderParams) と厳密に一致する Uniform Buffer パッキング。
 * すべてのフィールドを 16-byte アライメント境界に合わせて配置する。
 */

import type { CameraBasis } from '../camera/orbitCamera';
import type { AppParams } from '../state/appState';

/** orbitTable.wgsl の TableParams (32 bytes = 8 * 4 bytes) */
export const TABLE_PARAMS_BYTE_SIZE = 32;

/** raytrace.wgsl の RenderParams (96 bytes = 6 * vec4) */
export const RENDER_PARAMS_BYTE_SIZE = 96;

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
  rs: number;
  bMax: number;
  phiMax: number;
  numBSamples: number;
  numPhiSamples: number;
}

export function writeRenderUniforms(
  buffer: ArrayBuffer,
  input: RenderUniformInput,
): void {
  const f32 = new Float32Array(buffer);
  const u32 = new Uint32Array(buffer);
  const { camera, params } = input;
  const tanHalfFov = Math.tan(((params.fovDeg * Math.PI) / 180) * 0.5);

  // camPosR0: vec4<f32>
  f32[0] = camera.position[0];
  f32[1] = camera.position[1];
  f32[2] = camera.position[2];
  f32[3] = camera.radius;

  // camForwardFov: vec4<f32>
  f32[4] = camera.forward[0];
  f32[5] = camera.forward[1];
  f32[6] = camera.forward[2];
  f32[7] = tanHalfFov;

  // camRightAspect: vec4<f32>
  f32[8] = camera.right[0];
  f32[9] = camera.right[1];
  f32[10] = camera.right[2];
  f32[11] = input.aspect;

  // camUpRs: vec4<f32>
  f32[12] = camera.up[0];
  f32[13] = camera.up[1];
  f32[14] = camera.up[2];
  f32[15] = input.rs;

  // diskAndBounds: vec4<f32>
  f32[16] = params.diskInnerR;
  f32[17] = params.diskOuterR;
  f32[18] = input.bMax;
  f32[19] = input.phiMax;

  // tableAndFlags: vec4<u32>
  u32[20] = input.numBSamples >>> 0;
  u32[21] = input.numPhiSamples >>> 0;
  u32[22] = params.showGrid ? 1 : 0;
  u32[23] = 0;
}
