import { describe, expect, it } from 'vitest';
import { B_CRITICAL, MAX_B_SAMPLES, RS } from '../src/physics/constants';
import {
  buildBSamples,
  computeBMax,
  isStrictlyIncreasingFloat32,
} from '../src/physics/orbitSamples';

describe('orbitSamples', () => {
  it('computeBMax は r0 > r_s で正しい上限値を返し、r0 <= r_s でエラーを投げる', () => {
    expect(computeBMax(15.0, RS)).toBeCloseTo(15.0 / Math.sqrt(1 - 1 / 15), 10);
    expect(() => computeBMax(1.0, RS)).toThrow();
    expect(() => computeBMax(0.5, RS)).toThrow();
  });

  it.each([3.5, 10.0, 15.0, 25.0])(
    'buildBSamples(r0=%s) は Float32 で狭義単調増加かつ NaN/Inf を含まない',
    (r0) => {
      const samples = buildBSamples(r0, RS);
      const bMax = computeBMax(r0, RS);

      expect(samples.length).toBeGreaterThan(500);
      expect(samples.length).toBeLessThanOrEqual(MAX_B_SAMPLES);
      expect(isStrictlyIncreasingFloat32(samples)).toBe(true);
      expect(samples[samples.length - 1]).toBe(Math.fround(bMax));

      // b_c 近傍に対数密なサンプルが含まれていることを確認
      const nearBcCount = Array.from(samples).filter(
        (b) => Math.abs(b - B_CRITICAL) < 0.01,
      ).length;
      expect(nearBcCount).toBeGreaterThan(50);
    },
  );
});
