import {
  B_CRITICAL,
  B_LOG_EPS_MIN,
  B_MIN,
  MAX_B_SAMPLES,
  RS,
} from './constants';

const UNIFORM_SAMPLE_COUNT = 512;
const LOG_SIDE_SAMPLE_COUNT = 120; // b_c の両側で合計 240 点
const LOG_EPS_MAX = 1.5;

/**
 * カメラ位置 r_0 において、光子が局所的に到達可能な最大衝突パラメータ b_max(r_0) を返す。
 * Schwarzschild 計量での局所静止観測者に対する関係式 b = r_0 * sin(α) / sqrt(1 - r_s / r_0) において
 * sin(α) = 1 (接線方向発射) に対応する上限値。
 */
export function computeBMax(r0: number, rs: number = RS): number {
  if (!(r0 > rs)) {
    throw new RangeError(`カメラ距離 r0 (${r0}) は Schwarzschild 半径 r_s (${rs}) より大きい必要があります。`);
  }
  return r0 / Math.sqrt(1 - rs / r0);
}

/**
 * Float32Array が NaN/Infinity を含まず、厳密に狭義単調増加 (arr[i] < arr[i+1]) か検証する。
 * Fragment Shader での二分探索が無限ループやゼロ除算を起こさないための事前条件。
 */
export function isStrictlyIncreasingFloat32(samples: Float32Array): boolean {
  if (samples.length === 0) {
    return false;
  }
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i];
    if (!Number.isFinite(v)) {
      return false;
    }
    if (i > 0 && !(v > samples[i - 1])) {
      return false;
    }
  }
  return true;
}

/**
 * カメラ距離 r_0 に応じた衝突パラメータ b のサンプル列 (Float32Array) を構築する。
 *
 * - 等間隔 512 点 ([B_MIN, bMax]) で全体をカバー
 * - b_c 近傍は回転数が -ln|b - b_c| で発散するため、対数的に密な 240 点を両側に配置
 * - 必ず末尾に b_max(r_0) を含め、全要素を f32 精度に丸めた上で狭義単調増加を保証する
 */
export function buildBSamples(r0: number, rs: number = RS): Float32Array {
  const bMax = computeBMax(r0, rs);
  const candidates: number[] = [];

  // 1. 等間隔サンプル (512 点)
  for (let i = 0; i < UNIFORM_SAMPLE_COUNT; i += 1) {
    const t = i / (UNIFORM_SAMPLE_COUNT - 1);
    candidates.push(B_MIN + (bMax - B_MIN) * t);
  }

  // 2. b_c 近傍の対数密サンプル (b_c - eps と b_c + eps に各 120 点)
  const logMin = Math.log10(B_LOG_EPS_MIN);
  const logMax = Math.log10(LOG_EPS_MAX);
  for (let i = 0; i < LOG_SIDE_SAMPLE_COUNT; i += 1) {
    const t = i / (LOG_SIDE_SAMPLE_COUNT - 1);
    const offset = 10 ** (logMin + (logMax - logMin) * t);
    candidates.push(B_CRITICAL - offset);
    candidates.push(B_CRITICAL + offset);
  }

  // 3. 範囲 [B_MIN, bMax] でフィルタし、必ず bMax 自体を候補に含める
  const filtered = candidates.filter(
    (b) => Number.isFinite(b) && b >= B_MIN && b <= bMax,
  );
  filtered.push(bMax);

  // 昇順ソート
  filtered.sort((a, b) => a - b);

  // 4. WGSL へ渡す f32 値に丸めつつ重複（単調性違反）を除去
  const deduped: number[] = [];
  let prevF32 = -Infinity;
  for (const val of filtered) {
    const f32Val = Math.fround(val);
    if (f32Val > prevF32) {
      deduped.push(f32Val);
      prevF32 = f32Val;
    }
    if (deduped.length >= MAX_B_SAMPLES) {
      break;
    }
  }

  // 末尾が確実に bMax (f32) になるよう保証する（MAX_B_SAMPLES 切り詰め時も上限をカバー）
  const bMaxF32 = Math.fround(bMax);
  if (deduped.length > 0 && deduped[deduped.length - 1] < bMaxF32) {
    if (deduped.length < MAX_B_SAMPLES) {
      deduped.push(bMaxF32);
    } else {
      deduped[deduped.length - 1] = bMaxF32;
    }
  }

  const result = new Float32Array(deduped);
  if (!isStrictlyIncreasingFloat32(result)) {
    throw new Error('b サンプル列の Float32 狭義単調増加検証に失敗しました。');
  }
  return result;
}
