// Schwarzschild ブラックホール 表引きレイトレーシング Fragment Shader
//
// Compute Shader で事前計算した 2 次元軌道表 u(b, φ) = 1/r(b, φ) を参照し、
// ピクセルごとに軌道面基底・衝突パラメータ b・赤道面交差・脱出方向復元を計算する。

const PI: f32 = 3.14159265359;
const TWO_PI: f32 = 6.28318530718;

const OUTCOME_CAPTURED: u32 = 0u;
const OUTCOME_ESCAPED: u32 = 1u;
const OUTCOME_TRUNCATED: u32 = 2u;
const OUTCOME_INVALID: u32 = 3u;

struct RenderParams {
  camPosR0: vec4<f32>,      // xyz: camPos, w: r0
  camForwardFov: vec4<f32>, // xyz: forward, w: tan(fovY / 2)
  camRightAspect: vec4<f32>,// xyz: right, w: aspect
  camUpRs: vec4<f32>,       // xyz: up, w: rs
  diskAndBounds: vec4<f32>, // x: diskInnerR, y: diskOuterR, z: bMax, w: phiMax
  tableAndFlags: vec4<u32>, // x: numBSamples, y: numPhiSamples, z: showGrid, w: unused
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
  // 頂点バッファ不要のフルスクリーントライアングル
  var pos = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0),
  );
  let p = pos[vid];
  var out: VertexOut;
  out.position = vec4<f32>(p, 0.0, 1.0);
  // UV: 左上 (0, 0) 〜 右下 (1, 1)
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

// 軌道表から指定エントリ・掃引角 φ における u(φ) = 1/r(φ) を補間取得する。
// 将来（ステップ 2）の簡易惑星球体交差判定でも再利用できるよう独立関数としている。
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

  // 最終グリッド点から φ_end の区間は uSamples[idx] と header.uEnd の間で補間する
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

// Z-up 座標系での背景色および天球ホワイトグリッド（重力レンズ歪み確認用）
fn sampleSky(dir: vec3<f32>, showGrid: bool) -> vec4<f32> {
  if (!showGrid) {
    return vec4<f32>(0.0, 0.0, 0.0, 1.0);
  }

  let d = normalize(dir);
  // Z-up: 緯度 lat ∈ [-π/2, π/2], 経度 lon ∈ [-π, π]
  let lat = asin(clamp(d.z, -1.0, 1.0));
  let lon = atan2(d.y, d.x);

  // 15° 間隔の緯線・経線グリッド
  let gridStep = PI / 12.0;
  let latCoord = lat / gridStep;
  let lonCoord = lon / gridStep;

  let distLat = abs(fract(latCoord + 0.5) - 0.5);
  let distLon = abs(fract(lonCoord + 0.5) - 0.5) * max(cos(lat), 0.15);

  let lineWidth = 0.028;
  let aa = 0.015;
  let latLine = 1.0 - smoothstep(lineWidth - aa, lineWidth + aa, distLat);
  let lonLine = 1.0 - smoothstep(lineWidth - aa, lineWidth + aa, distLon);
  let grid = max(latLine, lonLine);

  // 天の赤道 (z = 0) と子午線 (lon = 0) をわずかに強調して基準を視認しやすくする
  let equator = 1.0 - smoothstep(0.012, 0.025, abs(lat));
  let intensity = clamp(grid * 0.72 + equator * 0.25, 0.0, 1.0);

  return vec4<f32>(vec3<f32>(intensity), 1.0);
}

// 降着円盤の物理的見た目（内縁ほど高温・高輝度な黒体放射風グラデーション）
fn shadeAccretionDisk(r: f32, rIn: f32, rOut: f32) -> vec4<f32> {
  let t = clamp((r - rIn) / max(rOut - rIn, 1e-4), 0.0, 1.0);
  let hot = vec3<f32>(1.0, 0.93, 0.78);
  let mid = vec3<f32>(0.96, 0.58, 0.20);
  let cool = vec3<f32>(0.42, 0.11, 0.03);

  var col: vec3<f32>;
  if (t < 0.35) {
    col = mix(hot, mid, t / 0.35);
  } else {
    col = mix(mid, cool, (t - 0.35) / 0.65);
  }

  // 内縁の急峻な落ち込みと外縁の減衰
  let innerEdge = smoothstep(0.0, 0.06, t);
  let outerEdge = 1.0 - smoothstep(0.78, 1.0, t);
  let brightness = (0.35 + 0.85 * pow(1.0 - t, 1.35)) * innerEdge * outerEdge;

  return vec4<f32>(col * brightness, 1.0);
}

struct DiskHit {
  hit: bool,
  color: vec4<f32>,
};

// 赤道面 (z = 0) との交差判定（ステップ 2 ではこの隣に checkPlanetIntersection を配置する）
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
  // 赤道面平行レイガード: カメラ仰角 0° かつ水平レイでは atan2(0,0) を回避し、
  // 薄円盤のエッジオンとして交差判定をスキップする。
  if (abs(eR.z) < 1e-6 && abs(ePhi.z) < 1e-6) {
    return DiskHit(false, vec4<f32>(0.0));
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

  // 最大 4 回の赤道面横切りを順番に評価（最も近い交点を採用）
  for (var k: u32 = 0u; k < 4u; k = k + 1u) {
    let phiK = phi0 + f32(k) * PI;
    if (phiK <= 1e-4 || phiK >= phiEndEff) {
      continue;
    }

    var uVal: f32;
    if (sameOutcome) {
      let u0 = sampleU(entry0, phiK, h0);
      let u1 = sampleU(entry1, phiK, h1);
      uVal = mix(u0, u1, weight);
    } else if (nearestIs0) {
      uVal = sampleU(entry0, phiK, h0);
    } else {
      uVal = sampleU(entry1, phiK, h1);
    }

    if (uVal > 0.0 && uVal >= uMin && uVal <= uMax) {
      let rHit = 1.0 / uVal;
      return DiskHit(true, shadeAccretionDisk(rHit, rIn, rOut));
    }
  }

  return DiskHit(false, vec4<f32>(0.0));
}

@fragment
fn fsMain(in: VertexOut) -> @location(0) vec4<f32> {
  let showGrid = params.tableAndFlags.z != 0u;
  let ndcX = in.uv.x * 2.0 - 1.0;
  let ndcY = 1.0 - in.uv.y * 2.0;

  let tanHalfFov = params.camForwardFov.w;
  let aspect = params.camRightAspect.w;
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
      return vec4<f32>(0.0, 0.0, 0.0, 1.0);
    }
    return sampleSky(rayDir, showGrid);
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

  // 統一補間ルール: 隣接サンプルの outcome が異なる場合は近い方のエントリを採用し、
  // 同じ場合のみスカラー量 (u, phiEnd, uEnd, dudPhiEnd) を線形補間する。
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
  if (diskHit.hit) {
    return diskHit.color;
  }

  // 2. 将来のステップ 2 ではここに簡易惑星交差判定 (checkPlanetIntersection) を追加予定

  // 3. 終端処理: 脱出ならスカラー補間値から脱出方向を復元して天球を描く
  if (outcomeEff == OUTCOME_ESCAPED) {
    let c = cos(phiEndEff);
    let s = sin(phiEndEff);
    let eREnd = c * eR + s * ePhi;
    let ePhiEnd = -s * eR + c * ePhi;
    let vEsc = normalize(-dudPhiEndEff * eREnd + uEndEff * ePhiEnd);
    return sampleSky(vEsc, showGrid);
  }

  // CAPTURED / TRUNCATED / INVALID はブラックホールシャドウ（黒）
  return vec4<f32>(0.0, 0.0, 0.0, 1.0);
}
