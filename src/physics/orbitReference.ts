/**
 * 物理計算のリファレンス実装（CPU 側）。
 * WGSL (orbitTable.wgsl / raytrace.wgsl) と同一のアルゴリズム・ガード条件を実装し、
 * ユニットテストでの物理検算および境界ケースの検証に使用する。
 */

import {
  MAX_CROSSINGS,
  MAX_RK4_STEPS,
  OUTCOME_CAPTURED,
  OUTCOME_ESCAPED,
  OUTCOME_INVALID,
  OUTCOME_TRUNCATED,
  PHI_MAX,
  RS,
  WORLD_RADIUS,
  type OrbitOutcome,
} from './constants';
import { computeBMax } from './orbitSamples';

export type Vec3 = readonly [number, number, number];

export interface RayImpactParams {
  eR: Vec3;
  ePhi: Vec3;
  b: number;
  branch: 1 | -1;
  cosAlpha: number;
  sinAlpha: number;
  isRadialGuard: boolean;
}

export interface CpuOrbitResult {
  outcome: OrbitOutcome;
  phiEnd: number;
  uEnd: number;
  dudPhiEnd: number;
  steps: number;
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function length(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function normalize(v: Vec3): Vec3 {
  const len = length(v);
  if (len <= 0) {
    return [0, 0, 0];
  }
  return [v[0] / len, v[1] / len, v[2] / len];
}

/**
 * カメラ位置とレイ方向から、軌道面の正規直交基底 (e_r, e_phi)、衝突パラメータ b、
 * および初期動径符号 branch (+1: 内向き, -1: 外向き) を算出する。
 */
export function computeRayImpactParams(
  camPos: Vec3,
  rayDir: Vec3,
  rs: number = RS,
): RayImpactParams {
  const r0 = length(camPos);
  const d = normalize(rayDir);
  const eR: Vec3 = [camPos[0] / r0, camPos[1] / r0, camPos[2] / r0];

  const cosAlpha = Math.max(-1, Math.min(1, dot(eR, d)));
  const tangent: Vec3 = [
    d[0] - cosAlpha * eR[0],
    d[1] - cosAlpha * eR[1],
    d[2] - cosAlpha * eR[2],
  ];
  const sinAlpha = length(tangent);

  // b -> 0 (ブラックホール正面または真後ろを向くレイ) では軌道面が一意に定まらないためガードする
  if (sinAlpha < 1e-5) {
    return {
      eR,
      ePhi: [0, 0, 0],
      b: 0,
      branch: cosAlpha < 0 ? 1 : -1,
      cosAlpha,
      sinAlpha,
      isRadialGuard: true,
    };
  }

  const ePhi: Vec3 = [
    tangent[0] / sinAlpha,
    tangent[1] / sinAlpha,
    tangent[2] / sinAlpha,
  ];
  const bMax = computeBMax(r0, rs);
  const b = Math.min(bMax, (r0 * sinAlpha) / Math.sqrt(1 - rs / r0));
  const branch: 1 | -1 = cosAlpha < 0 ? 1 : -1;

  return {
    eR,
    ePhi,
    b,
    branch,
    cosAlpha,
    sinAlpha,
    isRadialGuard: false,
  };
}

/**
 * 軌道平面基底 (eR, ePhi) が赤道面 z = 0 と交差する掃引角 φ_k の列を返す。
 * 軌道点の位置方向は r_hat(φ) = cos(φ) e_r + sin(φ) e_phi なので、
 * z 成分 = 0 の条件は cos(φ) e_{r,z} + sin(φ) e_{phi,z} = 0 となる。
 */
export function computeEquatorialCrossings(
  eR: Vec3,
  ePhi: Vec3,
  phiEnd: number,
  maxCrossings: number = MAX_CROSSINGS,
): number[] {
  // 赤道面平行レイガード: カメラが赤道面上にありレイも赤道面内のとき atan2(0, 0) を回避し、
  // 薄円盤のエッジオンとして交差判定をスキップする。
  if (Math.abs(eR[2]) < 1e-6 && Math.abs(ePhi[2]) < 1e-6) {
    return [];
  }

  let phi0 = Math.atan2(-eR[2], ePhi[2]);
  if (phi0 < 0) {
    phi0 += Math.PI;
  }
  if (phi0 >= Math.PI) {
    phi0 -= Math.PI;
  }

  const crossings: number[] = [];
  for (let k = 0; k < maxCrossings; k += 1) {
    const phiK = phi0 + k * Math.PI;
    if (phiK > 1e-4 && phiK < phiEnd) {
      crossings.push(phiK);
    }
  }
  return crossings;
}

/**
 * 脱出時の終端状態 (phiEnd, uEnd, dudPhiEnd) から遠方の光線進行方向ベクトルを復元する。
 *
 * x(φ) = r(φ) e_r(φ) を φ で微分すると、
 * dx/dφ = (dr/dφ) e_r(φ) + r e_φ(φ) = r^2 (-(du/dφ) e_r(φ) + u e_φ(φ))
 * よって r^2 > 0 を除いた -(du/dφ) e_r(φ) + u e_φ(φ) を正規化すれば脱出方向が得られる。
 */
export function reconstructEscapeDirection(
  eR: Vec3,
  ePhi: Vec3,
  phiEnd: number,
  uEnd: number,
  dudPhiEnd: number,
): Vec3 {
  const c = Math.cos(phiEnd);
  const s = Math.sin(phiEnd);
  const eREnd: Vec3 = [
    c * eR[0] + s * ePhi[0],
    c * eR[1] + s * ePhi[1],
    c * eR[2] + s * ePhi[2],
  ];
  const ePhiEnd: Vec3 = [
    -s * eR[0] + c * ePhi[0],
    -s * eR[1] + c * ePhi[1],
    -s * eR[2] + c * ePhi[2],
  ];
  const raw: Vec3 = [
    -dudPhiEnd * eREnd[0] + uEnd * ePhiEnd[0],
    -dudPhiEnd * eREnd[1] + uEnd * ePhiEnd[1],
    -dudPhiEnd * eREnd[2] + uEnd * ePhiEnd[2],
  ];
  return normalize(raw);
}

/**
 * Compute Shader (orbitTable.wgsl) と同一の適応 RK4 で単一軌道を積分する CPU リファレンス。
 */
export function integrateSingleOrbitCPU(
  b: number,
  branch: 1 | -1,
  r0: number,
  rs: number = RS,
  worldRadius: number = WORLD_RADIUS,
  phiMax: number = PHI_MAX,
): CpuOrbitResult {
  const bMax = computeBMax(r0, rs);
  if (b <= 0 || b > bMax || !Number.isFinite(b)) {
    return {
      outcome: OUTCOME_INVALID,
      phiEnd: 0,
      uEnd: 0,
      dudPhiEnd: 0,
      steps: 0,
    };
  }

  const uHorizon = 1 / rs;
  const uEscape = 1 / worldRadius;

  let phi = 0;
  let u = 1 / r0;
  const radicand = Math.max(0, 1 / (b * b) - u * u * (1 - rs * u));
  let dudPhi = branch * Math.sqrt(radicand);

  const accel = (uVal: number): number => -uVal + 1.5 * rs * uVal * uVal;

  let steps = 0;
  for (; steps < MAX_RK4_STEPS; steps += 1) {
    if (phi >= phiMax) {
      return {
        outcome: OUTCOME_TRUNCATED,
        phiEnd: phi,
        uEnd: u,
        dudPhiEnd: dudPhi,
        steps,
      };
    }

    const rawStep = Math.max(1e-4, Math.min(0.02, 0.02 / (1 + Math.abs(dudPhi) * 2 + u * 2)));
    const h = Math.min(rawStep, phiMax - phi);

    const k1u = dudPhi;
    const k1v = accel(u);

    const k2u = dudPhi + 0.5 * h * k1v;
    const k2v = accel(u + 0.5 * h * k1u);

    const k3u = dudPhi + 0.5 * h * k2v;
    const k3v = accel(u + 0.5 * h * k2u);

    const k4u = dudPhi + h * k3v;
    const k4v = accel(u + h * k3u);

    const uNext = u + (h / 6) * (k1u + 2 * k2u + 2 * k3u + k4u);
    const vNext = dudPhi + (h / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
    const phiNext = phi + h;

    if (uNext >= uHorizon) {
      const denom = uNext - u;
      const t = Math.abs(denom) > 1e-12 ? Math.max(0, Math.min(1, (uHorizon - u) / denom)) : 1;
      return {
        outcome: OUTCOME_CAPTURED,
        phiEnd: phi + t * h,
        uEnd: uHorizon,
        dudPhiEnd: dudPhi + t * (vNext - dudPhi),
        steps: steps + 1,
      };
    }

    if (uNext <= uEscape) {
      const denom = uNext - u;
      const t = Math.abs(denom) > 1e-12 ? Math.max(0, Math.min(1, (uEscape - u) / denom)) : 1;
      return {
        outcome: OUTCOME_ESCAPED,
        phiEnd: phi + t * h,
        uEnd: uEscape,
        dudPhiEnd: dudPhi + t * (vNext - dudPhi),
        steps: steps + 1,
      };
    }

    phi = phiNext;
    u = uNext;
    dudPhi = vNext;
  }

  return {
    outcome: OUTCOME_TRUNCATED,
    phiEnd: phi,
    uEnd: u,
    dudPhiEnd: dudPhi,
    steps,
  };
}

/**
 * 惑星球と軌道面の交差判定用 CPU リファレンス（軌道面法線による O(1) 棄却およびスライス円）。
 */
export function checkPlanetPlaneIntersectionCPU(
  eR: Vec3,
  ePhi: Vec3,
  center: Vec3,
  radius: number,
): { intersectsPlane: boolean; sliceRadius: number; centerR: number; centerPhi: number } {
  const nOrbRaw: Vec3 = [
    eR[1] * ePhi[2] - eR[2] * ePhi[1],
    eR[2] * ePhi[0] - eR[0] * ePhi[2],
    eR[0] * ePhi[1] - eR[1] * ePhi[0],
  ];
  const nOrb = normalize(nOrbRaw);
  const dPerp = dot(center, nOrb);
  if (Math.abs(dPerp) >= radius) {
    return { intersectsPlane: false, sliceRadius: 0, centerR: 0, centerPhi: 0 };
  }
  return {
    intersectsPlane: true,
    sliceRadius: Math.sqrt(Math.max(0, radius * radius - dPerp * dPerp)),
    centerR: dot(center, eR),
    centerPhi: dot(center, ePhi),
  };
}
