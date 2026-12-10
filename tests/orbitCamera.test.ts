import { describe, expect, it } from 'vitest';
import {
  CAMERA_DEFAULT_RADIUS,
  CAMERA_MAX_ELEVATION_RAD,
  CAMERA_MAX_RADIUS,
  CAMERA_MIN_ELEVATION_RAD,
  CAMERA_MIN_RADIUS,
  OrbitCamera,
} from '../src/camera/orbitCamera';

describe('OrbitCamera', () => {
  it('仰角を [-85°, +85°] に制限する', () => {
    const cam = new OrbitCamera();
    cam.rotate(0, 10);
    expect(cam.elevation).toBeCloseTo(CAMERA_MAX_ELEVATION_RAD, 8);

    cam.rotate(0, -20);
    expect(cam.elevation).toBeCloseTo(CAMERA_MIN_ELEVATION_RAD, 8);
  });

  it('ズームで r0 を [3.5, 25.0] にクランプし変化有無を返す', () => {
    const cam = new OrbitCamera();
    expect(cam.zoomByWheel(-200)).toBe(true);
    expect(cam.radius).toBeLessThan(CAMERA_DEFAULT_RADIUS);

    for (let i = 0; i < 40; i += 1) {
      cam.zoomByWheel(-300);
    }
    expect(cam.radius).toBeCloseTo(CAMERA_MIN_RADIUS, 8);
    expect(cam.zoomByWheel(-300)).toBe(false);

    for (let i = 0; i < 40; i += 1) {
      cam.zoomByWheel(300);
    }
    expect(cam.radius).toBeCloseTo(CAMERA_MAX_RADIUS, 8);
    expect(cam.zoomByWheel(300)).toBe(false);
  });

  it('Z-up 正規直交基底を返し、reset で初期距離に戻る', () => {
    const cam = new OrbitCamera(0.7, 0.4, 10);
    const basis = cam.getCameraBasis();

    const dotFR =
      basis.forward[0] * basis.right[0] +
      basis.forward[1] * basis.right[1] +
      basis.forward[2] * basis.right[2];
    const dotFU =
      basis.forward[0] * basis.up[0] +
      basis.forward[1] * basis.up[1] +
      basis.forward[2] * basis.up[2];
    const dotRU =
      basis.right[0] * basis.up[0] +
      basis.right[1] * basis.up[1] +
      basis.right[2] * basis.up[2];

    expect(dotFR).toBeCloseTo(0, 8);
    expect(dotFU).toBeCloseTo(0, 8);
    expect(dotRU).toBeCloseTo(0, 8);
    expect(basis.up[2]).toBeGreaterThan(0);

    expect(cam.reset()).toBe(true);
    expect(cam.radius).toBe(CAMERA_DEFAULT_RADIUS);
  });
});
