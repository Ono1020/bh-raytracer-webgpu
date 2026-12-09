/**
 * Z-up 右手座標系 (worldUp = (0, 0, 1), 赤道面 = xy 平面 z = 0) に基づくオービットカメラ。
 * スクロール操作によりカメラ距離 r_0 を動的に変化させる（パターン A）。
 */

export const CAMERA_MIN_RADIUS = 3.5;
export const CAMERA_MAX_RADIUS = 25.0;
export const CAMERA_DEFAULT_RADIUS = 15.0;

export const CAMERA_MIN_ELEVATION_RAD = (-85 * Math.PI) / 180;
export const CAMERA_MAX_ELEVATION_RAD = (85 * Math.PI) / 180;
export const CAMERA_DEFAULT_ELEVATION_RAD = (15 * Math.PI) / 180;
export const CAMERA_DEFAULT_AZIMUTH_RAD = 0;

export interface CameraBasis {
  position: [number, number, number];
  forward: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  radius: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalize3(v: [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len <= 0) {
    return [0, 0, 0];
  }
  return [v[0] / len, v[1] / len, v[2] / len];
}

function cross(
  a: [number, number, number],
  b: [number, number, number],
): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export class OrbitCamera {
  public azimuth: number;
  public elevation: number;
  public radius: number;

  constructor(
    azimuth = CAMERA_DEFAULT_AZIMUTH_RAD,
    elevation = CAMERA_DEFAULT_ELEVATION_RAD,
    radius = CAMERA_DEFAULT_RADIUS,
  ) {
    this.azimuth = azimuth;
    this.elevation = clamp(elevation, CAMERA_MIN_ELEVATION_RAD, CAMERA_MAX_ELEVATION_RAD);
    this.radius = clamp(radius, CAMERA_MIN_RADIUS, CAMERA_MAX_RADIUS);
  }

  /**
   * ドラッグ入力に応じてカメラを回転させる。
   * 仰角はジンバルロックと極点反転を防ぐため [-85°, +85°] に制限する。
   */
  public rotate(deltaAzimuthRad: number, deltaElevationRad: number): void {
    this.azimuth += deltaAzimuthRad;
    this.elevation = clamp(
      this.elevation + deltaElevationRad,
      CAMERA_MIN_ELEVATION_RAD,
      CAMERA_MAX_ELEVATION_RAD,
    );
  }

  /**
   * マウスホイール等のズーム入力でカメラ距離 r_0 を変更する。
   * r_0 が実際に変化した場合は true を返す（軌道表再生成のトリガー判定用）。
   */
  public zoomByWheel(deltaY: number): boolean {
    const prev = this.radius;
    // ホイール量に応じた指数スケーリングで近距離・遠距離とも自然な操作感にする
    const factor = Math.exp(clamp(deltaY, -300, 300) * 0.0012);
    this.radius = clamp(this.radius * factor, CAMERA_MIN_RADIUS, CAMERA_MAX_RADIUS);
    return Math.abs(this.radius - prev) > 1e-6;
  }

  /** カメラ位置・角度を初期状態に戻す。r_0 が変化した場合 true を返す。 */
  public reset(): boolean {
    const prevRadius = this.radius;
    this.azimuth = CAMERA_DEFAULT_AZIMUTH_RAD;
    this.elevation = CAMERA_DEFAULT_ELEVATION_RAD;
    this.radius = CAMERA_DEFAULT_RADIUS;
    return Math.abs(this.radius - prevRadius) > 1e-6;
  }

  /**
   * 原点 (ブラックホール中心) を注視する Z-up 正規直交基底 (forward, right, up) と位置を返す。
   */
  public getCameraBasis(): CameraBasis {
    const cosEl = Math.cos(this.elevation);
    const sinEl = Math.sin(this.elevation);
    const cosAz = Math.cos(this.azimuth);
    const sinAz = Math.sin(this.azimuth);

    const position: [number, number, number] = [
      this.radius * cosEl * cosAz,
      this.radius * cosEl * sinAz,
      this.radius * sinEl,
    ];

    const forward = normalize3([-position[0], -position[1], -position[2]]);
    const worldUp: [number, number, number] = [0, 0, 1];
    const right = normalize3(cross(forward, worldUp));
    const up = normalize3(cross(right, forward));

    return {
      position,
      forward,
      right,
      up,
      radius: this.radius,
    };
  }
}
