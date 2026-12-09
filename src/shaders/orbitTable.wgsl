// Schwarzschild ブラックホール光線軌道表 Compute Shader
//
// 球対称性により、光の軌道はブラックホール中心を含む 1 平面内に収まり、
// 軌道形状は衝突パラメータ b と初期動径符号 branch (+1: 内向き, -1: 外向き) のみで決まる。
// 遠方での発散を防ぎ f32 補間精度を保つため、r(φ) ではなく逆半径 u(φ) = 1/r(φ) を保存する。
//
// 軌道方程式 (幾何学単位系 G = c = 1):
//   d²u/dφ² = -u + 1.5 * r_s * u²
//   (du/dφ)_0 = branch * sqrt(max(0, 1/b² - u_0² * (1 - r_s * u_0)))

const OUTCOME_CAPTURED: u32 = 0u;
const OUTCOME_ESCAPED: u32 = 1u;
const OUTCOME_TRUNCATED: u32 = 2u;
const OUTCOME_INVALID: u32 = 3u;

struct TableParams {
  r0: f32,
  rs: f32,
  worldRadius: f32,
  bMax: f32,
  phiMax: f32,
  numBSamples: u32,
  numPhiSamples: u32,
  maxSteps: u32,
};

struct OrbitHeader {
  outcome: u32,
  phiEnd: f32,
  uEnd: f32,
  dudPhiEnd: f32,
};

@group(0) @binding(0) var<uniform> params: TableParams;
@group(0) @binding(1) var<storage, read> bSamples: array<f32>;
@group(0) @binding(2) var<storage, read_write> orbitHeaders: array<OrbitHeader>;
@group(0) @binding(3) var<storage, read_write> uSamples: array<f32>;

fn accel(u: f32, rs: f32) -> f32 {
  return -u + 1.5 * rs * u * u;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let entryIdx = gid.x;
  let totalEntries = 2u * params.numBSamples;
  if (entryIdx >= totalEntries) {
    return;
  }

  // 前半 (0 .. numBSamples - 1) が内向き branch = +1、後半が外向き branch = -1
  let branchIdx = entryIdx / params.numBSamples;
  let bIdx = entryIdx % params.numBSamples;
  let branchSign = select(-1.0, 1.0, branchIdx == 0u);
  let b = bSamples[bIdx];
  let baseOffset = entryIdx * params.numPhiSamples;

  // 無効ガード: b <= 0 または b > b_max(r_0) は物理的に到達不能なため即座に INVALID とする
  if (b <= 0.0 || b > params.bMax) {
    orbitHeaders[entryIdx] = OrbitHeader(OUTCOME_INVALID, 0.0, 0.0, 0.0);
    for (var k: u32 = 0u; k < params.numPhiSamples; k = k + 1u) {
      uSamples[baseOffset + k] = 0.0;
    }
    return;
  }

  let uHorizon = 1.0 / params.rs;
  let uEscape = 1.0 / params.worldRadius;
  let dPhiGrid = params.phiMax / f32(params.numPhiSamples - 1u);

  var phi: f32 = 0.0;
  var u: f32 = 1.0 / params.r0;
  let radicand = max(0.0, 1.0 / (b * b) - u * u * (1.0 - params.rs * u));
  var dudPhi: f32 = branchSign * sqrt(radicand);

  // φ = 0 の初期値は必ず u0 を書き込む
  uSamples[baseOffset + 0u] = u;
  var nextGridIdx: u32 = 1u;

  var outcome: u32 = OUTCOME_TRUNCATED;
  var phiEnd: f32 = 0.0;
  var uEnd: f32 = u;
  var dudPhiEnd: f32 = dudPhi;
  var finished: bool = false;

  for (var step: u32 = 0u; step < params.maxSteps; step = step + 1u) {
    if (phi >= params.phiMax) {
      outcome = OUTCOME_TRUNCATED;
      phiEnd = phi;
      uEnd = u;
      dudPhiEnd = dudPhi;
      finished = true;
      break;
    }

    // 曲率や傾きが大きい近傍 (u が大きい領域) ほど刻み幅を細かくする適応刻み
    let rawStep = clamp(0.02 / (1.0 + abs(dudPhi) * 2.0 + u * 2.0), 1e-4, 0.02);
    let h = min(rawStep, params.phiMax - phi);

    // RK4 積分ステップ
    let k1u = dudPhi;
    let k1v = accel(u, params.rs);

    let k2u = dudPhi + 0.5 * h * k1v;
    let k2v = accel(u + 0.5 * h * k1u, params.rs);

    let k3u = dudPhi + 0.5 * h * k2v;
    let k3v = accel(u + 0.5 * h * k2u, params.rs);

    let k4u = dudPhi + h * k3v;
    let k4v = accel(u + h * k3u, params.rs);

    var uNext = u + (h / 6.0) * (k1u + 2.0 * k2u + 2.0 * k3u + k4u);
    var vNext = dudPhi + (h / 6.0) * (k1v + 2.0 * k2v + 2.0 * k3v + k4v);
    var phiNext = phi + h;

    // 事象の地平面または世界境界の跨ぎ判定（区間内線形補間で正確な境界到達点を求める）
    var hitBoundary = false;
    if (uNext >= uHorizon) {
      let denom = uNext - u;
      let t = select(1.0, clamp((uHorizon - u) / denom, 0.0, 1.0), abs(denom) > 1e-7);
      phiNext = phi + t * h;
      uNext = uHorizon;
      vNext = mix(dudPhi, vNext, t);
      outcome = OUTCOME_CAPTURED;
      hitBoundary = true;
    } else if (uNext <= uEscape) {
      let denom = uNext - u;
      let t = select(1.0, clamp((uEscape - u) / denom, 0.0, 1.0), abs(denom) > 1e-7);
      phiNext = phi + t * h;
      uNext = uEscape;
      vNext = mix(dudPhi, vNext, t);
      outcome = OUTCOME_ESCAPED;
      hitBoundary = true;
    }

    // 今回のステップ区間 [phi, phiNext] が跨いだ固定 φ グリッド点へ線形補間記録
    let stepSpan = max(phiNext - phi, 1e-8);
    loop {
      if (nextGridIdx >= params.numPhiSamples) {
        break;
      }
      let phiGrid = f32(nextGridIdx) * dPhiGrid;
      if (phiGrid > phiNext) {
        break;
      }
      let alpha = clamp((phiGrid - phi) / stepSpan, 0.0, 1.0);
      uSamples[baseOffset + nextGridIdx] = mix(u, uNext, alpha);
      nextGridIdx = nextGridIdx + 1u;
    }

    phi = phiNext;
    u = uNext;
    dudPhi = vNext;

    if (hitBoundary) {
      phiEnd = phi;
      uEnd = u;
      dudPhiEnd = dudPhi;
      finished = true;
      break;
    }
  }

  if (!finished) {
    outcome = OUTCOME_TRUNCATED;
    phiEnd = phi;
    uEnd = u;
    dudPhiEnd = dudPhi;
  }

  orbitHeaders[entryIdx] = OrbitHeader(outcome, phiEnd, uEnd, dudPhiEnd);

  // 重要: φ_end 以降の残りスロットを 0.0 のまま放置すると、最終区間の補間で u が 0 へ急落し、
  // 事象の地平面の縁に偽の円盤ヒット（ゴーストリング）が発生する。必ず uEnd で埋めること。
  for (var k: u32 = nextGridIdx; k < params.numPhiSamples; k = k + 1u) {
    uSamples[baseOffset + k] = uEnd;
  }
}
