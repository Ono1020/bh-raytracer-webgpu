import { describe, expect, it } from 'vitest';
import {
  B_CRITICAL,
  OUTCOME_CAPTURED,
  OUTCOME_ESCAPED,
  OUTCOME_INVALID,
  RS,
} from '../src/physics/constants';
import {
  checkPlanetPlaneIntersectionCPU,
  computeEquatorialCrossings,
  computeRayImpactParams,
  integrateSingleOrbitCPU,
  reconstructEscapeDirection,
} from '../src/physics/orbitReference';
import { computeBMax } from '../src/physics/orbitSamples';

describe('orbitReference physics', () => {
  it('b -> 0 ガードは正面/背面レイで安全に isRadialGuard=true を返す', () => {
    const camPos = [15, 0, 0] as const;
    const inward = computeRayImpactParams(camPos, [-1, 0, 0], RS);
    expect(inward.isRadialGuard).toBe(true);
    expect(inward.branch).toBe(1);

    const outward = computeRayImpactParams(camPos, [1, 0, 0], RS);
    expect(outward.isRadialGuard).toBe(true);
    expect(outward.branch).toBe(-1);
  });

  it('赤道面平行レイガードは z 成分がともに 0 のとき空配列を返し atan2(0,0) を回避する', () => {
    const crossings = computeEquatorialCrossings([1, 0, 0], [0, 1, 0], Math.PI * 2);
    expect(crossings).toEqual([]);
  });

  it('軌道面が傾いている場合は赤道面交差角が [0, π) + kπ として正しく求まる', () => {
    // e_r = (0, 0, 1), e_phi = (1, 0, 0) なら z=0 交差は cos(φ)=0 → φ = π/2, 3π/2
    const crossings = computeEquatorialCrossings([0, 0, 1], [1, 0, 0], Math.PI * 2);
    expect(crossings.length).toBe(2);
    expect(crossings[0]).toBeCloseTo(Math.PI / 2, 6);
    expect(crossings[1]).toBeCloseTo((3 * Math.PI) / 2, 6);
  });

  it('integrateSingleOrbitCPU は b < b_c で CAPTURED、b > b_c で ESCAPED、b > b_max で INVALID を返す', () => {
    const r0 = 15.0;
    const bMax = computeBMax(r0, RS);

    const captured = integrateSingleOrbitCPU(B_CRITICAL - 0.3, 1, r0, RS);
    expect(captured.outcome).toBe(OUTCOME_CAPTURED);
    expect(captured.uEnd).toBeCloseTo(1 / RS, 6);

    const escaped = integrateSingleOrbitCPU(B_CRITICAL + 1.0, 1, r0, RS);
    expect(escaped.outcome).toBe(OUTCOME_ESCAPED);

    const invalid = integrateSingleOrbitCPU(bMax + 0.1, 1, r0, RS);
    expect(invalid.outcome).toBe(OUTCOME_INVALID);
  });

  it('遠方弱重力場 (大きな b) では脱出方向が単位ベクトルで入射方向にほぼ一致する', () => {
    const r0 = 20.0;
    const camPos = [r0, 0, 0] as const;
    // ほぼ接線方向より少しだけ遠方へ向くレイ (b ≈ 18 >> b_c)
    const rayDir = [-0.2, 0.98, 0] as const;
    const impact = computeRayImpactParams(camPos, rayDir, RS);
    expect(impact.isRadialGuard).toBe(false);

    const orbit = integrateSingleOrbitCPU(impact.b, impact.branch, r0, RS);
    expect(orbit.outcome).toBe(OUTCOME_ESCAPED);

    const vEsc = reconstructEscapeDirection(
      impact.eR,
      impact.ePhi,
      orbit.phiEnd,
      orbit.uEnd,
      orbit.dudPhiEnd,
    );
    const norm = Math.hypot(vEsc[0], vEsc[1], vEsc[2]);
    expect(norm).toBeCloseTo(1.0, 6);

    // b ≈ 18 での偏向角 ~ 2 r_s / b ≈ 0.11 rad のため内積は 0.98 以上になる
    const rawLen = Math.hypot(rayDir[0], rayDir[1], rayDir[2]);
    const dot =
      (vEsc[0] * rayDir[0] + vEsc[1] * rayDir[1] + vEsc[2] * rayDir[2]) / rawLen;
    expect(dot).toBeGreaterThan(0.98);
  });

  it('checkPlanetPlaneIntersectionCPU は軌道面外の球を棄却し、面内の球でスライス半径を返す', () => {
    const eR = [1, 0, 0] as const;
    const ePhi = [0, 1, 0] as const; // 軌道面は z = 0

    const miss = checkPlanetPlaneIntersectionCPU(eR, ePhi, [10, 0, 3], 1.2);
    expect(miss.intersectsPlane).toBe(false);

    const hit = checkPlanetPlaneIntersectionCPU(eR, ePhi, [-10, 2, 0.6], 1.0);
    expect(hit.intersectsPlane).toBe(true);
    expect(hit.sliceRadius).toBeCloseTo(0.8, 6);
    expect(hit.centerR).toBeCloseTo(-10, 6);
    expect(hit.centerPhi).toBeCloseTo(2, 6);
  });
});
