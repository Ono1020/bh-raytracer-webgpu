import { describe, expect, it } from 'vitest';
import {
  clampAppParams,
  computeOffscreenSize,
  createDefaultAppParams,
  PARAM_LIMITS,
} from '../src/state/appState';

describe('appState', () => {
  it('パラメータを範囲内にクランプし diskInnerR <= diskOuterR - 0.5 を維持する', () => {
    const defaults = createDefaultAppParams();
    const clampedFov = clampAppParams({ ...defaults, fovDeg: 999, maxResolution: 10 });
    expect(clampedFov.fovDeg).toBe(PARAM_LIMITS.fovDeg.max);
    expect(clampedFov.maxResolution).toBe(PARAM_LIMITS.maxResolution.min);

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

  it('computeOffscreenSize はアスペクト比を維持しつつ長辺上限と最小 1px を守る', () => {
    expect(computeOffscreenSize(1920, 1080, 320)).toEqual({ width: 320, height: 180 });
    expect(computeOffscreenSize(800, 1600, 320)).toEqual({ width: 160, height: 320 });
    expect(computeOffscreenSize(200, 100, 320)).toEqual({ width: 200, height: 100 });
    expect(computeOffscreenSize(0, -10, 320)).toEqual({ width: 1, height: 1 });
  });
});
