// Schwarzschild ブラックホール 表引きレイトレーシング Fragment Shader
//
// 機能:
//   - 2〜3 階調アニメ調セルシェーディング（降着円盤・惑星）
//   - 簡易惑星交差判定（曲がった光線軌道 u(φ) に対する球体交差、複数対応構造）
//   - 重力レンズ歪み可視化枠（OFF / 有限距離 3D 立方体ケージ / 無限遠 6 面キューブマップ）
//   - プロシージャル星空（キューブマップ・セルハッシュ）
//   - 1x / 2x / 4x 回転グリッドスーパーサンプリング (RGSS)

const PI: f32 = 3.14159265359;
const TWO_PI: f32 = 6.28318530718;
const CAGE_HALF: f32 = 12.0;

const OUTCOME_CAPTURED: u32 = 0u;
const OUTCOME_ESCAPED: u32 = 1u;
const OUTCOME_TRUNCATED: u32 = 2u;
const OUTCOME_INVALID: u32 = 3u;

const GRID_OFF: u32 = 0u;
const GRID_CAGE: u32 = 1u;
const GRID_CUBEMAP: u32 = 2u;

struct RenderParams {
  camPosR0: vec4<f32>,         // xyz: camPos, w: r0
  camForwardFov: vec4<f32>,    // xyz: forward, w: tan(fovY / 2)
  camRightAspect: vec4<f32>,   // xyz: right, w: aspect
  camUpRs: vec4<f32>,          // xyz: up, w: rs
  diskAndBounds: vec4<f32>,    // x: diskInnerR, y: diskOuterR, z: bMax, w: phiMax
  tableAndFlags: vec4<u32>,    // x: numBSamples, y: numPhiSamples, z: gridMode, w: aaSampleCount
  resolutionAndInv: vec4<f32>, // x: width, y: height, z: 1/width, w: 1/height
  sceneFlags: vec4<u32>,       // x: showStars, y: planetCount, z: unused, w: unused
  planets: array<vec4<f32>, 4>,      // xyz: center, w: radius
  planetColors: array<vec4<f32>, 4>, // rgb: baseColor, a: 1.0
};

struct OrbitHeader {
  outcome: u32,
  phiEnd: f32,
  uEnd: f32,
  dudPhiEnd: f32,
};

@group(0) @binding(0) var<uniform> params: RenderParams;
@group(0) @binding(1) var<storage, read> bSamples: array<f32>;
@group(0) @binding(2) var<storage, read> orbitHeaders: array<OrbitHeader>;
@group(0) @binding(3) var<storage, read> uSamples: array<f32>;

struct VertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vsMain(@builtin(vertex_index) vid: u32) -> VertexOut {
  var pos = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0),
  );
  let p = pos[vid];
  var out: VertexOut;
  out.position = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

// 軌道表から指定エントリ・掃引角 φ における u(φ) = 1/r(φ) を補間取得する（惑星・ケージ判定でも共用）。
fn sampleU(entryIdx: u32, phi: f32, header: OrbitHeader) -> f32 {
  let numPhi = params.tableAndFlags.y;
  let baseOffset = entryIdx * numPhi;

  if (phi <= 0.0) {
    return uSamples[baseOffset];
  }
  if (phi >= header.phiEnd) {
    return header.uEnd;
  }

  let phiMax = params.diskAndBounds.w;
  let dPhiGrid = phiMax / f32(numPhi - 1u);
  let fIdx = phi / dPhiGrid;
  let idx = min(u32(floor(fIdx)), numPhi - 2u);
  let phi0 = f32(idx) * dPhiGrid;
  let phi1Grid = f32(idx + 1u) * dPhiGrid;

  let u0 = uSamples[baseOffset + idx];
  if (phi1Grid >= header.phiEnd) {
    let span = max(header.phiEnd - phi0, 1e-7);
    let t = clamp((phi - phi0) / span, 0.0, 1.0);
    return mix(u0, header.uEnd, t);
  }

  let u1 = uSamples[baseOffset + idx + 1u];
  let t = clamp((phi - phi0) / dPhiGrid, 0.0, 1.0);
  return mix(u0, u1, t);
}

// 統一補間ルールに従い、指定した φ における u(φ) を取得するヘルパー
fn evalOrbitU(
  phi: f32,
  entry0: u32,
  entry1: u32,
  h0: OrbitHeader,
  h1: OrbitHeader,
  sameOutcome: bool,
  nearestIs0: bool,
  weight: f32,
) -> f32 {
  if (sameOutcome) {
    return mix(sampleU(entry0, phi, h0), sampleU(entry1, phi, h1), weight);
  }
  if (nearestIs0) {
    return sampleU(entry0, phi, h0);
  }
  return sampleU(entry1, phi, h1);
}

// 衝突パラメータ b に対する二分探索（両端クランプ付き）
fn findBBracket(b: f32, numB: u32) -> vec2<u32> {
  if (b <= bSamples[0]) {
    return vec2<u32>(0u, 0u);
  }
  if (b >= bSamples[numB - 1u]) {
    let last = numB - 1u;
    return vec2<u32>(last, last);
  }
  var lo: u32 = 0u;
  var hi: u32 = numB - 1u;
  loop {
    if (lo + 1u >= hi) {
      break;
    }
    let mid = (lo + hi) >> 1u;
    if (bSamples[mid] <= b) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return vec2<u32>(lo, hi);
}

// 方向ベクトルをキューブマップ 6 面 (faceId 0..5, uv in [-1, 1]^2) へ射影する
struct CubeFaceUV {
  face: u32,
  uv: vec2<f32>,
};

fn projectCubeFace(dir: vec3<f32>) -> CubeFaceUV {
  let d = normalize(dir);
  let a = abs(d);
  if (a.x >= a.y && a.x >= a.z) {
    let s = sign(d.x);
    return CubeFaceUV(select(1u, 0u, s > 0.0), vec2<f32>(-s * d.y, d.z) / max(a.x, 1e-6));
  }
  if (a.y >= a.x && a.y >= a.z) {
    let s = sign(d.y);
    return CubeFaceUV(select(3u, 2u, s > 0.0), vec2<f32>(s * d.x, d.z) / max(a.y, 1e-6));
  }
  let s = sign(d.z);
  return CubeFaceUV(select(5u, 4u, s > 0.0), vec2<f32>(d.x, -s * d.y) / max(a.z, 1e-6));
}

fn hash21(p: vec2<f32>, seed: f32) -> vec3<f32> {
  var q = fract(vec3<f32>(p.x, p.y, p.x + p.y) * vec3<f32>(0.1031, 0.1030, 0.0973) + seed * 0.173);
  q = q + dot(q, q.yzx + 33.33);
  return fract((q.xxy + q.yzz) * q.zyx);
}

// プロシージャル星空: セル境界の半円欠けを防ぐため星中心を [0.2, 0.8] に制限する
fn sampleStarLayer(face: u32, uv01: vec2<f32>, scale: f32, density: f32, pixelAng: f32) -> vec3<f32> {
  let grid = uv01 * scale;
  let cell = floor(grid);
  let local = fract(grid);
  let rnd = hash21(cell, f32(face) * 13.7 + scale);

  if (rnd.z > density) {
    return vec3<f32>(0.0);
  }

  let center = vec2<f32>(0.2 + 0.6 * rnd.x, 0.2 + 0.6 * rnd.y);
  let dist = length(local - center);
  // 解像度が低いときも星が潰れすぎないよう最小半径を pixelAng に連動させる
  let minRadius = clamp(pixelAng * scale * 0.38, 0.028, 0.14);
  let radius = max(minRadius, 0.045 + 0.075 * fract(rnd.x * 7.3));
  let star = 1.0 - smoothstep(radius * 0.45, radius, dist);

  // アニメ調に合うクリアな白〜淡青/淡暖色の星
  let tint = mix(vec3<f32>(0.82, 0.90, 1.0), vec3<f32>(1.0, 0.94, 0.82), fract(rnd.y * 5.1));
  let brightness = 0.55 + 0.45 * fract(rnd.z * 11.3);
  return tint * (star * brightness);
}

fn sampleStars(dir: vec3<f32>, pixelAng: f32) -> vec3<f32> {
  let cf = projectCubeFace(dir);
  let uv01 = cf.uv * 0.5 + 0.5;
  let layerBright = sampleStarLayer(cf.face, uv01, 14.0, 0.22, pixelAng);
  let layerSmall = sampleStarLayer(cf.face + 6u, uv01, 28.0, 0.26, pixelAng) * 0.65;
  return layerBright + layerSmall;
}

// 無限遠 6 面キューブマップ・グリッド（極の収束がない均一格子）
fn sampleCubemapGrid(dir: vec3<f32>, pixelAng: f32) -> vec3<f32> {
  let cf = projectCubeFace(dir);
  let divisions = 6.0;
  let g = (cf.uv * 0.5 + 0.5) * divisions;
  let cellDist = abs(fract(g + 0.5) - 0.5);
  let minDist = min(cellDist.x, cellDist.y);

  let width = max(0.022, pixelAng * divisions * 0.42);
  let line = 1.0 - smoothstep(width * 0.55, width * 1.15, minDist);

  // キューブ面の境界エッジをやや強調
  let edgeDist = 1.0 - max(abs(cf.uv.x), abs(cf.uv.y));
  let edgeWidth = max(0.015, pixelAng * 1.4);
  let edge = 1.0 - smoothstep(edgeWidth * 0.5, edgeWidth * 1.2, edgeDist);

  let intensity = clamp(line * 0.55 + edge * 0.35, 0.0, 0.9);
  return vec3<f32>(0.78, 0.88, 0.98) * intensity;
}

fn sampleBackground(dir: vec3<f32>, gridMode: u32, showStars: bool, pixelAng: f32) -> vec3<f32> {
  var col = vec3<f32>(0.0);
  if (showStars) {
    col = col + sampleStars(dir, pixelAng);
  }
  if (gridMode == GRID_CUBEMAP) {
    let gridCol = sampleCubemapGrid(dir, pixelAng);
    col = max(col, gridCol);
  }
  return col;
}

// 降着円盤: アニメ調 3 階調セルシェーディング（単色ベース＋パキッとした明暗帯）
fn shadeAccretionDisk(r: f32, rIn: f32, rOut: f32) -> vec3<f32> {
  let t = clamp((r - rIn) / max(rOut - rIn, 1e-4), 0.0, 1.0);
  let baseCol = vec3<f32>(0.96, 0.55, 0.17);
  let innerHighlight = vec3<f32>(1.0, 0.94, 0.78);
  let outerShadow = vec3<f32>(0.56, 0.21, 0.07);

  let isInner = 1.0 - step(0.14, t);
  let isOuter = step(0.78, t);
  var col = mix(baseCol, innerHighlight, isInner);
  col = mix(col, outerShadow, isOuter);
  return col;
}

struct DiskHit {
  hit: bool,
  phiHit: f32,
  color: vec3<f32>,
};

// 赤道面 (z = 0) との交差判定
fn checkDiskIntersection(
  eR: vec3<f32>,
  ePhi: vec3<f32>,
  entry0: u32,
  entry1: u32,
  h0: OrbitHeader,
  h1: OrbitHeader,
  sameOutcome: bool,
  nearestIs0: bool,
  weight: f32,
  phiEndEff: f32,
) -> DiskHit {
  // 赤道面平行レイガード: atan2(0,0) を回避し薄円盤エッジオンとしてスキップ
  if (abs(eR.z) < 1e-6 && abs(ePhi.z) < 1e-6) {
    return DiskHit(false, 1e9, vec3<f32>(0.0));
  }

  var phi0 = atan2(-eR.z, ePhi.z);
  if (phi0 < 0.0) {
    phi0 = phi0 + PI;
  }
  if (phi0 >= PI) {
    phi0 = phi0 - PI;
  }

  let rIn = params.diskAndBounds.x;
  let rOut = params.diskAndBounds.y;
  let uMin = 1.0 / rOut;
  let uMax = 1.0 / rIn;

  for (var k: u32 = 0u; k < 4u; k = k + 1u) {
    let phiK = phi0 + f32(k) * PI;
    if (phiK <= 1e-4 || phiK >= phiEndEff) {
      continue;
    }

    let uVal = evalOrbitU(phiK, entry0, entry1, h0, h1, sameOutcome, nearestIs0, weight);
    if (uVal > 1e-6 && uVal >= uMin && uVal <= uMax) {
      let rHit = 1.0 / uVal;
      return DiskHit(true, phiK, shadeAccretionDisk(rHit, rIn, rOut));
    }
  }

  return DiskHit(false, 1e9, vec3<f32>(0.0));
}

struct PlanetHit {
  hit: bool,
  phiHit: f32,
  color: vec3<f32>,
};

// 曲がった光線軌道 u(φ) に対する簡易惑星の球体交差判定（複数惑星対応）
fn checkPlanetIntersection(
  eR: vec3<f32>,
  ePhi: vec3<f32>,
  entry0: u32,
  entry1: u32,
  h0: OrbitHeader,
  h1: OrbitHeader,
  sameOutcome: bool,
  nearestIs0: bool,
  weight: f32,
  maxPhiLimit: f32,
) -> PlanetHit {
  let planetCount = min(params.sceneFlags.y, 4u);
  if (planetCount == 0u) {
    return PlanetHit(false, 1e9, vec3<f32>(0.0));
  }

  let nOrb = normalize(cross(eR, ePhi));
  var bestHit = false;
  var bestPhi = maxPhiLimit;
  var bestColor = vec3<f32>(0.0);

  for (var i: u32 = 0u; i < planetCount; i = i + 1u) {
    let center = params.planets[i].xyz;
    let radius = params.planets[i].w;
    let baseCol = params.planetColors[i].rgb;

    // 軌道面と球が交わらないレイを O(1) で早期棄却
    let dPerp = dot(center, nOrb);
    if (abs(dPerp) >= radius) {
      continue;
    }

    let rSliceSq = max(0.0, radius * radius - dPerp * dPerp);
    let rSlice = sqrt(rSliceSq);
    let cR = dot(center, eR);
    let cPhi = dot(center, ePhi);
    let rho = length(vec2<f32>(cR, cPhi));

    var phiC = atan2(cPhi, cR);
    if (phiC < 0.0) {
      phiC = phiC + TWO_PI;
    }
    let dPhiHalf = select(asin(clamp(rSlice / max(rho, 1e-6), 0.0, 1.0)), PI, rho <= rSlice);

    // φ = 0 / 2π 境界のラップアラウンド漏れを防ぐため k = -1 .. 3 を探索
    for (var k: i32 = -1; k <= 3; k = k + 1) {
      let phiStart = phiC + f32(k) * TWO_PI - dPhiHalf;
      let phiFinish = phiC + f32(k) * TWO_PI + dPhiHalf;
      let phiLo = max(1e-4, phiStart);
      let phiHi = min(bestPhi, phiFinish);
      if (phiHi <= phiLo) {
        continue;
      }

      let numSteps: u32 = 16u;
      let stepPhi = (phiHi - phiLo) / f32(numSteps);
      var prevPhi = phiLo;
      var foundHit = false;
      var hitPhi = phiLo;

      for (var s: u32 = 0u; s <= numSteps; s = s + 1u) {
        let curPhi = phiLo + f32(s) * stepPhi;
        let uVal = evalOrbitU(curPhi, entry0, entry1, h0, h1, sameOutcome, nearestIs0, weight);
        if (uVal <= 1e-6) {
          prevPhi = curPhi;
          continue;
        }
        let rVal = 1.0 / uVal;
        let dx = rVal * cos(curPhi) - cR;
        let dy = rVal * sin(curPhi) - cPhi;
        let inside = (dx * dx + dy * dy) <= rSliceSq;

        if (inside) {
          if (s == 0u) {
            hitPhi = curPhi;
          } else {
            // 外側 (a) と内側 (b) の間で 5 回二分法して精密な球面交点を求める
            var a = prevPhi;
            var b = curPhi;
            for (var it: u32 = 0u; it < 5u; it = it + 1u) {
              let mid = 0.5 * (a + b);
              let uMid = evalOrbitU(mid, entry0, entry1, h0, h1, sameOutcome, nearestIs0, weight);
              if (uMid <= 1e-6) {
                a = mid;
              } else {
                let rMid = 1.0 / uMid;
                let mx = rMid * cos(mid) - cR;
                let my = rMid * sin(mid) - cPhi;
                if ((mx * mx + my * my) <= rSliceSq) {
                  b = mid;
                } else {
                  a = mid;
                }
              }
            }
            hitPhi = b;
          }
          foundHit = true;
          break;
        }
        prevPhi = curPhi;
      }

      if (foundHit && hitPhi < bestPhi) {
        let uHit = evalOrbitU(hitPhi, entry0, entry1, h0, h1, sameOutcome, nearestIs0, weight);
        if (uHit > 1e-6) {
          let rHit = 1.0 / uHit;
          let pHit = rHit * (cos(hitPhi) * eR + sin(hitPhi) * ePhi);
          let nHit = normalize(pHit - center);

          // アニメ調 2 階調セルシェーディング + 軌道接線リムライト
          let lightDir = normalize(-pHit * 0.75 + vec3<f32>(0.45, 0.30, 0.50));
          let ndotl = dot(nHit, lightDir);
          let lit = step(0.12, ndotl);
          var shaded = mix(baseCol * 0.34, baseCol * 1.08, lit);

          // 交点での軌道接線ベクトルを視線方向として使い、回り込み像でも自然なリムを出す
          let phiPrev = max(0.0, hitPhi - 1e-3);
          let uPrev = evalOrbitU(phiPrev, entry0, entry1, h0, h1, sameOutcome, nearestIs0, weight);
          if (uPrev > 1e-6) {
            let pPrev = (1.0 / uPrev) * (cos(phiPrev) * eR + sin(phiPrev) * ePhi);
            let rayTangent = normalize(pHit - pPrev);
            let viewDir = -rayTangent;
            let fresnel = 1.0 - max(0.0, dot(nHit, viewDir));
            let rim = step(0.66, fresnel);
            shaded = mix(shaded, vec3<f32>(0.88, 0.96, 1.0), rim * 0.72);
          }

          bestHit = true;
          bestPhi = hitPhi;
          bestColor = shaded;
          break;
        }
      }
    }
  }

  return PlanetHit(bestHit, bestPhi, bestColor);
}

// 立方体面上の交点座標から 4x4 格子＋外周エッジのライン強度を算出する
fn evalCageLineAlpha(p: vec3<f32>, camPos: vec3<f32>, pixelAng: f32) -> f32 {
  let a = abs(p);
  var uv: vec2<f32>;
  if (a.x >= a.y && a.x >= a.z) {
    uv = vec2<f32>(p.y, p.z) / CAGE_HALF;
  } else if (a.y >= a.x && a.y >= a.z) {
    uv = vec2<f32>(p.x, p.z) / CAGE_HALF;
  } else {
    uv = vec2<f32>(p.x, p.y) / CAGE_HALF;
  }

  let divisions = 4.0;
  let g = (uv * 0.5 + 0.5) * divisions;
  let cellDist = abs(fract(g + 0.5) - 0.5) * (CAGE_HALF * 2.0 / divisions);
  let minGridDist = min(cellDist.x, cellDist.y);
  let edgeDist = (1.0 - max(abs(uv.x), abs(uv.y))) * CAGE_HALF;
  let dLine = min(minGridDist, edgeDist);

  let camDist = length(p - camPos);
  let halfWidth = max(0.09, camDist * pixelAng * 0.95);
  let line = 1.0 - smoothstep(halfWidth * 0.55, halfWidth * 1.35, dLine);
  return line;
}

// 有限距離 3D 立方体ケージとの交差判定（奥→手前 back-to-front の順で合成する）
fn applyCageOverlay(
  baseColor: vec3<f32>,
  eR: vec3<f32>,
  ePhi: vec3<f32>,
  camPos: vec3<f32>,
  entry0: u32,
  entry1: u32,
  h0: OrbitHeader,
  h1: OrbitHeader,
  sameOutcome: bool,
  nearestIs0: bool,
  weight: f32,
  phiLimit: f32,
  pixelAng: f32,
) -> vec3<f32> {
  if (phiLimit <= 1e-4) {
    return baseColor;
  }

  let numSteps: u32 = 64u;
  let dPhi = (phiLimit - 1e-4) / f32(numSteps);

  var hitPhis = array<f32, 2>(0.0, 0.0);
  var hitCols = array<vec3<f32>, 2>(vec3<f32>(0.0), vec3<f32>(0.0));
  var hitAlphas = array<f32, 2>(0.0, 0.0);
  var hitCount: u32 = 0u;

  var prevPhi = 1e-4;
  let uInit = evalOrbitU(prevPhi, entry0, entry1, h0, h1, sameOutcome, nearestIs0, weight);
  var prevF = 1.0;
  if (uInit > 1e-6) {
    let pInit = (1.0 / uInit) * (cos(prevPhi) * eR + sin(prevPhi) * ePhi);
    prevF = max(abs(pInit.x), max(abs(pInit.y), abs(pInit.z))) - CAGE_HALF;
  }

  for (var s: u32 = 1u; s <= numSteps; s = s + 1u) {
    let curPhi = 1e-4 + f32(s) * dPhi;
    let uCur = evalOrbitU(curPhi, entry0, entry1, h0, h1, sameOutcome, nearestIs0, weight);
    var curF = 100.0;
    if (uCur > 1e-6) {
      let pCur = (1.0 / uCur) * (cos(curPhi) * eR + sin(curPhi) * ePhi);
      curF = max(abs(pCur.x), max(abs(pCur.y), abs(pCur.z))) - CAGE_HALF;
    }

    if ((prevF <= 0.0 && curF > 0.0) || (prevF >= 0.0 && curF < 0.0)) {
      var a = prevPhi;
      var b = curPhi;
      var fa = prevF;
      for (var it: u32 = 0u; it < 5u; it = it + 1u) {
        let mid = 0.5 * (a + b);
        let uMid = evalOrbitU(mid, entry0, entry1, h0, h1, sameOutcome, nearestIs0, weight);
        var fMid = 100.0;
        if (uMid > 1e-6) {
          let pMid = (1.0 / uMid) * (cos(mid) * eR + sin(mid) * ePhi);
          fMid = max(abs(pMid.x), max(abs(pMid.y), abs(pMid.z))) - CAGE_HALF;
        }
        if ((fa <= 0.0 && fMid <= 0.0) || (fa >= 0.0 && fMid >= 0.0)) {
          a = mid;
          fa = fMid;
        } else {
          b = mid;
        }
      }

      let hitPhi = 0.5 * (a + b);
      let uHit = evalOrbitU(hitPhi, entry0, entry1, h0, h1, sameOutcome, nearestIs0, weight);
      if (uHit > 1e-6) {
        let pHit = (1.0 / uHit) * (cos(hitPhi) * eR + sin(hitPhi) * ePhi);
        let alpha = evalCageLineAlpha(pHit, camPos, pixelAng);
        if (alpha > 0.01 && hitCount < 2u) {
          // 手前面ほど明るく、奥面ほどやや抑えたシアン白にして遠近感を強調
          let nearness = clamp(1.0 - length(pHit - camPos) / 42.0, 0.35, 1.0);
          hitPhis[hitCount] = hitPhi;
          hitCols[hitCount] = vec3<f32>(0.72, 0.88, 1.0) * (0.55 + 0.45 * nearness);
          hitAlphas[hitCount] = alpha * (0.45 + 0.40 * nearness);
          hitCount = hitCount + 1u;
        }
      }
    }

    prevPhi = curPhi;
    prevF = curF;
  }

  // 必ず奥の交点 (大きい phi) → 手前の交点 (小さい phi) の順で合成する
  var result = baseColor;
  if (hitCount == 1u) {
    result = mix(result, hitCols[0], hitAlphas[0]);
  } else if (hitCount == 2u) {
    if (hitPhis[0] >= hitPhis[1]) {
      result = mix(result, hitCols[0], hitAlphas[0]);
      result = mix(result, hitCols[1], hitAlphas[1]);
    } else {
      result = mix(result, hitCols[1], hitAlphas[1]);
      result = mix(result, hitCols[0], hitAlphas[0]);
    }
  }
  return result;
}

// 1 本のサブピクセルレイをトレースするコア関数
fn traceRay(uv: vec2<f32>) -> vec3<f32> {
  let gridMode = params.tableAndFlags.z;
  let showStars = params.sceneFlags.x != 0u;
  let tanHalfFov = params.camForwardFov.w;
  let aspect = params.camRightAspect.w;
  let pixelAng = (2.0 * tanHalfFov) * params.resolutionAndInv.w;

  let ndcX = uv.x * 2.0 - 1.0;
  let ndcY = 1.0 - uv.y * 2.0;
  let rayDir = normalize(
    params.camForwardFov.xyz
      + params.camRightAspect.xyz * (ndcX * aspect * tanHalfFov)
      + params.camUpRs.xyz * (ndcY * tanHalfFov),
  );

  let camPos = params.camPosR0.xyz;
  let r0 = params.camPosR0.w;
  let rs = params.camUpRs.w;

  let eR = camPos / r0;
  let cosAlpha = clamp(dot(eR, rayDir), -1.0, 1.0);
  let tangent = rayDir - cosAlpha * eR;
  let sinAlpha = length(tangent);

  // b -> 0 ガード: 動径方向と一致する光線は軌道面が不定のため直接判定する
  if (sinAlpha < 1e-5) {
    if (cosAlpha < 0.0) {
      return vec3<f32>(0.0);
    }
    return sampleBackground(rayDir, gridMode, showStars, pixelAng);
  }

  let ePhi = tangent / sinAlpha;
  let numB = params.tableAndFlags.x;
  let bRaw = (r0 * sinAlpha) / sqrt(1.0 - rs / r0);
  let b = clamp(bRaw, bSamples[0], bSamples[numB - 1u]);

  let branchIdx = select(1u, 0u, cosAlpha < 0.0);
  let branchOffset = branchIdx * numB;

  let bracket = findBBracket(b, numB);
  let bLo = bSamples[bracket.x];
  let bHi = bSamples[bracket.y];
  let denom = bHi - bLo;
  let weight = select(0.0, clamp((b - bLo) / denom, 0.0, 1.0), denom > 1e-7);

  let entry0 = branchOffset + bracket.x;
  let entry1 = branchOffset + bracket.y;
  let h0 = orbitHeaders[entry0];
  let h1 = orbitHeaders[entry1];

  let sameOutcome = (h0.outcome == h1.outcome);
  let nearestIs0 = (weight < 0.5);

  var outcomeEff: u32;
  var phiEndEff: f32;
  var uEndEff: f32;
  var dudPhiEndEff: f32;

  if (sameOutcome) {
    outcomeEff = h0.outcome;
    phiEndEff = mix(h0.phiEnd, h1.phiEnd, weight);
    uEndEff = mix(h0.uEnd, h1.uEnd, weight);
    dudPhiEndEff = mix(h0.dudPhiEnd, h1.dudPhiEnd, weight);
  } else if (nearestIs0) {
    outcomeEff = h0.outcome;
    phiEndEff = h0.phiEnd;
    uEndEff = h0.uEnd;
    dudPhiEndEff = h0.dudPhiEnd;
  } else {
    outcomeEff = h1.outcome;
    phiEndEff = h1.phiEnd;
    uEndEff = h1.uEnd;
    dudPhiEndEff = h1.dudPhiEnd;
  }

  // 1. 降着円盤との交差判定
  let diskHit = checkDiskIntersection(
    eR,
    ePhi,
    entry0,
    entry1,
    h0,
    h1,
    sameOutcome,
    nearestIs0,
    weight,
    phiEndEff,
  );

  // 2. 簡易惑星との交差判定（円盤より手前の φ のみを探索）
  let planetLimit = select(phiEndEff, min(phiEndEff, diskHit.phiHit), diskHit.hit);
  let planetHit = checkPlanetIntersection(
    eR,
    ePhi,
    entry0,
    entry1,
    h0,
    h1,
    sameOutcome,
    nearestIs0,
    weight,
    planetLimit,
  );

  // 3. 最手前の不透明物体または背景を決定
  var opaquePhi = phiEndEff;
  var baseCol = vec3<f32>(0.0);

  if (planetHit.hit && (!diskHit.hit || planetHit.phiHit < diskHit.phiHit)) {
    opaquePhi = planetHit.phiHit;
    baseCol = planetHit.color;
  } else if (diskHit.hit) {
    opaquePhi = diskHit.phiHit;
    baseCol = diskHit.color;
  } else if (outcomeEff == OUTCOME_ESCAPED) {
    let c = cos(phiEndEff);
    let s = sin(phiEndEff);
    let eREnd = c * eR + s * ePhi;
    let ePhiEnd = -s * eR + c * ePhi;
    let vEsc = normalize(-dudPhiEndEff * eREnd + uEndEff * ePhiEnd);
    baseCol = sampleBackground(vEsc, gridMode, showStars, pixelAng);
  }

  // 4. 有限距離 3D 立方体ケージ（GRID_CAGE）のオーバーレイ合成
  if (gridMode == GRID_CAGE) {
    baseCol = applyCageOverlay(
      baseCol,
      eR,
      ePhi,
      camPos,
      entry0,
      entry1,
      h0,
      h1,
      sameOutcome,
      nearestIs0,
      weight,
      min(phiEndEff, opaquePhi),
      pixelAng,
    );
  }

  return baseCol;
}

@fragment
fn fsMain(in: VertexOut) -> @location(0) vec4<f32> {
  let aaCount = params.tableAndFlags.w;
  let invRes = params.resolutionAndInv.zw;

  if (aaCount == 2u) {
    let c0 = traceRay(in.uv + vec2<f32>(-0.25, -0.25) * invRes);
    let c1 = traceRay(in.uv + vec2<f32>(0.25, 0.25) * invRes);
    return vec4<f32>((c0 + c1) * 0.5, 1.0);
  }

  if (aaCount >= 4u) {
    // 4x 回転グリッドスーパーサンプリング (RGSS)
    let c0 = traceRay(in.uv + vec2<f32>(-0.375, -0.125) * invRes);
    let c1 = traceRay(in.uv + vec2<f32>(0.125, -0.375) * invRes);
    let c2 = traceRay(in.uv + vec2<f32>(0.375, 0.125) * invRes);
    let c3 = traceRay(in.uv + vec2<f32>(-0.125, 0.375) * invRes);
    return vec4<f32>((c0 + c1 + c2 + c3) * 0.25, 1.0);
  }

  return vec4<f32>(traceRay(in.uv), 1.0);
}
