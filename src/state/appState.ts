/**
 * アプリケーションの描画パラメータ状態・範囲制限・オフスクリーン解像度計算。
 * UI 層 (panel.ts) から独立させ、テスト容易性と将来のデザイン差し替え性を確保する。
 */

export type FilterMode = 'nearest' | 'linear';
export type GridMode = 'off' | 'cage' | 'cubemap';
export type AAMode = 'off' | 'fxaa' | 'ssaa2x' | 'ssaa4x';

export interface AppParams {
  fovDeg: number;
  diskInnerR: number;
  diskOuterR: number;
  maxResolution: number;
  filterMode: FilterMode;
  gridMode: GridMode;
  showStars: boolean;
  aaMode: AAMode;
  planetVisible: boolean;
  planetAngleDeg: number;
  planetDistance: number;
  planetRadius: number;
  panelVisible: boolean;
}

export interface OffscreenSize {
  width: number;
  height: number;
}

export const PARAM_LIMITS = {
  fovDeg: { min: 20, max: 100, default: 50 },
  diskInnerR: { min: 1.5, max: 10.0, default: 3.0 },
  diskOuterR: { min: 4.0, max: 20.0, default: 8.0 },
  diskMinGap: 0.5,
  maxResolution: { min: 128, max: 1024, default: 320 },
  planetAngleDeg: { min: -180, max: 180, default: 155 },
  planetDistance: { min: 4.0, max: 20.0, default: 10.5 },
  planetRadius: { min: 0.4, max: 2.5, default: 1.1 },
} as const;

export function createDefaultAppParams(): AppParams {
  return {
    fovDeg: PARAM_LIMITS.fovDeg.default,
    diskInnerR: PARAM_LIMITS.diskInnerR.default,
    diskOuterR: PARAM_LIMITS.diskOuterR.default,
    maxResolution: PARAM_LIMITS.maxResolution.default,
    filterMode: 'nearest',
    gridMode: 'cage',
    showStars: true,
    aaMode: 'fxaa',
    planetVisible: true,
    planetAngleDeg: PARAM_LIMITS.planetAngleDeg.default,
    planetDistance: PARAM_LIMITS.planetDistance.default,
    planetRadius: PARAM_LIMITS.planetRadius.default,
    panelVisible: true,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * パラメータを安全な範囲にクランプし、降着円盤の内外径が逆転・密着しないよう
 * diskInnerR <= diskOuterR - 0.5 の整合性を保つ。
 */
export function clampAppParams(
  raw: AppParams,
  changedField?: 'diskInnerR' | 'diskOuterR',
): AppParams {
  const fovDeg = clamp(raw.fovDeg, PARAM_LIMITS.fovDeg.min, PARAM_LIMITS.fovDeg.max);
  const maxResolution = Math.round(
    clamp(raw.maxResolution, PARAM_LIMITS.maxResolution.min, PARAM_LIMITS.maxResolution.max),
  );

  let diskInnerR = clamp(
    raw.diskInnerR,
    PARAM_LIMITS.diskInnerR.min,
    PARAM_LIMITS.diskInnerR.max,
  );
  let diskOuterR = clamp(
    raw.diskOuterR,
    PARAM_LIMITS.diskOuterR.min,
    PARAM_LIMITS.diskOuterR.max,
  );

  const minGap = PARAM_LIMITS.diskMinGap;
  if (diskInnerR > diskOuterR - minGap) {
    if (changedField === 'diskInnerR') {
      diskOuterR = clamp(
        diskInnerR + minGap,
        PARAM_LIMITS.diskOuterR.min,
        PARAM_LIMITS.diskOuterR.max,
      );
      diskInnerR = Math.min(diskInnerR, diskOuterR - minGap);
    } else {
      diskInnerR = clamp(
        diskOuterR - minGap,
        PARAM_LIMITS.diskInnerR.min,
        PARAM_LIMITS.diskInnerR.max,
      );
      diskOuterR = Math.max(diskOuterR, diskInnerR + minGap);
    }
  }

  const planetAngleDeg = clamp(
    raw.planetAngleDeg,
    PARAM_LIMITS.planetAngleDeg.min,
    PARAM_LIMITS.planetAngleDeg.max,
  );
  const planetDistance = clamp(
    raw.planetDistance,
    PARAM_LIMITS.planetDistance.min,
    PARAM_LIMITS.planetDistance.max,
  );
  const planetRadius = clamp(
    raw.planetRadius,
    PARAM_LIMITS.planetRadius.min,
    PARAM_LIMITS.planetRadius.max,
  );

  return {
    ...raw,
    fovDeg,
    diskInnerR,
    diskOuterR,
    maxResolution,
    planetAngleDeg,
    planetDistance,
    planetRadius,
  };
}

/**
 * Z-up 右手座標系における簡易惑星の 3D 中心座標を算出する。
 * 赤道面 (z = 0) の降着円盤に埋もれないよう、距離に応じたわずかな z オフセットを持たせる。
 */
export function computePlanetCenter(params: AppParams): [number, number, number] {
  const rad = (params.planetAngleDeg * Math.PI) / 180;
  const d = params.planetDistance;
  return [d * Math.cos(rad), d * Math.sin(rad), d * 0.14];
}

/**
 * ビューポートサイズと長辺上限 maxResolution から、アスペクト比を保ったオフスクリーンテクスチャ解像度を算出する。
 * WebGPU テクスチャ作成エラーを防ぐため、最小サイズ 1x1 を保証する。
 */
export function computeOffscreenSize(
  viewportWidth: number,
  viewportHeight: number,
  maxResolution: number,
): OffscreenSize {
  const safeW = Math.max(1, Math.floor(viewportWidth));
  const safeH = Math.max(1, Math.floor(viewportHeight));
  const clampedMax = Math.round(
    clamp(maxResolution, PARAM_LIMITS.maxResolution.min, PARAM_LIMITS.maxResolution.max),
  );

  const longest = Math.max(safeW, safeH);
  if (longest <= clampedMax) {
    return { width: safeW, height: safeH };
  }

  const scale = clampedMax / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}
