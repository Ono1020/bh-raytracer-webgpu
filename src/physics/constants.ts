/**
 * Schwarzschild ブラックホール光線追跡の物理定数および軌道表定数。
 * 幾何学単位系 (G = c = 1) を採用し、Schwarzschild 半径 r_s = 2M = 1.0 に正規化している。
 */

/** Schwarzschild 半径 r_s (= 2M)。空間スケールの基準単位。 */
export const RS = 1.0;

/** ブラックホール質量 M (= r_s / 2)。 */
export const MASS = 0.5;

/** 光子球の半径 r_ph = 1.5 * r_s (= 3M)。円軌道が不安定ながら存在する臨界半径。 */
export const PHOTON_SPHERE_R = 1.5;

/**
 * 臨界衝突パラメータ b_c = 3 * sqrt(3) * M = (3 * sqrt(3) / 2) * r_s (≈ 2.598076)。
 * b < b_c の光子は事象の地平面へ捕獲され、b > b_c の光子は最接近点を経て無限遠へ脱出する。
 */
export const B_CRITICAL = (3 * Math.sqrt(3)) / 2;

/**
 * 計算領域の外側境界半径 R_world。
 * カメラ距離 r_0 の上限 (25.0) より十分大きくとり、この半径を超えた光線は脱出したとみなす。
 */
export const WORLD_RADIUS = 35.0;

/** 1 本の軌道あたり積分する掃引角 φ の上限 (6π = 3 周分)。 */
export const PHI_MAX = 6 * Math.PI;

/** 1 本の軌道に対して判定する赤道面 (z = 0) の最大横切り回数。 */
export const MAX_CROSSINGS = 4;

/** 軌道表における φ 方向の固定サンプル数 N_φ。 */
export const NUM_PHI_SAMPLES = 512;

/** GPU バッファに確保する b サンプル数の上限 (等間隔 + b_c 近傍対数密サンプルの合計を余裕を持って収容)。 */
export const MAX_B_SAMPLES = 1024;

/** Compute Shader の適応 RK4 積分における 1 軌道あたりの最大ステップ数上限（無限ループ防止）。 */
export const MAX_RK4_STEPS = 4096;

/** 軌道表の衝突パラメータ下限 (b -> 0 付近は Fragment Shader の解析ガードで直接処理する)。 */
export const B_MIN = 0.01;

/**
 * b_c 近傍の対数密サンプリングにおける最小オフセット幅。
 * WGSL f32 の ULP (b_c ≈ 2.6 で約 2.4e-7) を下回ると隣接サンプルが同一 f32 値に潰れるため、
 * 1e-5 を下限として重複を抑制する。
 */
export const B_LOG_EPS_MIN = 1e-5;

/** 軌道終了状態の定数（WGSL の OrbitHeader.outcome と値を一致させること）。 */
export const OUTCOME_CAPTURED = 0;
export const OUTCOME_ESCAPED = 1;
export const OUTCOME_TRUNCATED = 2;
export const OUTCOME_INVALID = 3;

export type OrbitOutcome =
  | typeof OUTCOME_CAPTURED
  | typeof OUTCOME_ESCAPED
  | typeof OUTCOME_TRUNCATED
  | typeof OUTCOME_INVALID;
