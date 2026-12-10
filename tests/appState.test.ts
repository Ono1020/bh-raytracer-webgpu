import { describe, expect, it } from 'vitest';
import {
  clampAppParams,
  computeOffscreenSize,
  computePlanetCenter,
  createDefaultAppParams,
  PARAM_LIMITS,
} from '../src/state/appState';

describe('appState', () => {
  it('パラメータを範囲内にクランプし diskInnerR <= diskOuterR - 0.5 を維持する', () => {
    const defaults = createDefaultAppParams();
    expect(defaults.gridMode).toBe('cage');
    expect(defaults.aaMode).toBe('fxaa');
    expect(defaults.showStars).toBe(true);
    expect(defaults.planetVisible).toBe(true);

    const clamped = clampAppParams({
      ...defaults,
      fovDeg: 999,
      maxResolution: 10,
      planetAngleDeg: 500,
      planetDistance: 100,
      planetRadius: 0.05,
    });
    expect(clamped.fovDeg).toBe(PARAM_LIMITS.fovDeg.max);
    expect(clamped.maxResolution).toBe(PARAM_LIMITS.maxResolution.min);
    expect(clamped.planetAngleDeg).toBe(PARAM_LIMITS.planetAngleDeg.max);
    expect(clamped.planetDistance).toBe(PARAM_LIMITS.planetDistance.max);
    expect(clamped.planetRadius).toBe(PARAM_LIMITS.planetRadius.min);

    const innerPush = clampAppParams(
      { ...defaults, diskInnerR: 8.5, diskOuterR: 8.0 },
      'diskInnerR',
    );
    expect(innerPush.diskInnerR).toBeLessThanOrEqual(
      innerPush.diskOuterR - PARAM_LIMITS.diskMinGap,
    );

    const outerPush = clampAppParams(
      { ...defaults, diskInnerR: 5.0, diskOuterR: 4.5 },
      'diskOuterR',
    );
    expect(outerPush.diskInnerR).toBeLessThanOrEqual(
      outerPush.diskOuterR - PARAM_LIMITS.diskMinGap,
    );
  });

  it('computePlanetCenter は公転角・距離から Z-up 座標を返す', () => {
    const params = {
      ...createDefaultAppParams(),
      planetAngleDeg: 0,
      planetDistance: 10,
    };
    const center = computePlanetCenter(params);
    expect(center[0]).toBeCloseTo(10, 6);
    expect(center[1]).toBeCloseTo(0, 6);
    expect(center[2]).toBeCloseTo(1.4, 6);
  });

  it('computeOffscreenSize はアスペクト比を維持しつつ長辺上限と最小 1px を守る', () => {
    expect(computeOffscreenSize(1920, 1080, 320)).toEqual({ width: 320, height: 180 });
    expect(computeOffscreenSize(800, 1600, 320)).toEqual({ width: 160, height: 320 });
    expect(computeOffscreenSize(200, 100, 320)).toEqual({ width: 200, height: 100 });
    expect(computeOffscreenSize(0, -10, 320)).toEqual({ width: 1, height: 1 });
  });
});
