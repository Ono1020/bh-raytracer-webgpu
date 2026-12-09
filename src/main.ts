import './ui/styles.css';
import { OrbitCamera } from './camera/orbitCamera';
import { WebGPURenderer, WebGPUInitError } from './renderer/webgpuRenderer';
import {
  clampAppParams,
  createDefaultAppParams,
  type AppParams,
} from './state/appState';
import { showWebGPUFallback } from './ui/fallback';
import { ControlPanelView } from './ui/panel';

function syncCanvasBackingSize(canvas: HTMLCanvasElement): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
  const height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('viewport') as HTMLCanvasElement | null;
  if (!canvas) {
    throw new Error('描画用 <canvas id="viewport"> が見つかりません。');
  }

  let params: AppParams = createDefaultAppParams();
  const camera = new OrbitCamera();

  const panel = new ControlPanelView({
    onParamsChange: (patch, changedField) => {
      params = clampAppParams({ ...params, ...patch }, changedField);
      panel.syncParams(params);
    },
    onResetCamera: () => {
      camera.reset();
    },
  });
  panel.syncParams(params);

  let renderer: WebGPURenderer;
  try {
    syncCanvasBackingSize(canvas);
    renderer = await WebGPURenderer.create(canvas, (lostMessage) => {
      showWebGPUFallback('GPU デバイスがロストしました', lostMessage);
    });
  } catch (err) {
    const message =
      err instanceof WebGPUInitError
        ? err.message
        : `予期しない初期化エラーが発生しました: ${err instanceof Error ? err.message : String(err)}`;
    showWebGPUFallback('WebGPU を利用できません', message);
    return;
  }

  // ポインタードラッグによるオービット回転
  let isDragging = false;
  let lastPointerX = 0;
  let lastPointerY = 0;

  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) {
      return;
    }
    isDragging = true;
    lastPointerX = ev.clientX;
    lastPointerY = ev.clientY;
    canvas.setPointerCapture(ev.pointerId);
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (!isDragging) {
      return;
    }
    const dx = ev.clientX - lastPointerX;
    const dy = ev.clientY - lastPointerY;
    lastPointerX = ev.clientX;
    lastPointerY = ev.clientY;

    const sensitivity = 0.0055;
    camera.rotate(-dx * sensitivity, dy * sensitivity);
  });

  const stopDrag = (ev: PointerEvent): void => {
    if (!isDragging) {
      return;
    }
    isDragging = false;
    if (canvas.hasPointerCapture(ev.pointerId)) {
      canvas.releasePointerCapture(ev.pointerId);
    }
  };
  canvas.addEventListener('pointerup', stopDrag);
  canvas.addEventListener('pointercancel', stopDrag);

  // ホイールによるカメラ距離 r_0 ズーム（r_0 変化時のみ次フレームで軌道表が再生成される）
  canvas.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      camera.zoomByWheel(ev.deltaY);
    },
    { passive: false },
  );

  // キーボードショートカット: R でカメラリセット, H でパネル表示切替
  window.addEventListener('keydown', (ev) => {
    if (ev.target instanceof HTMLInputElement) {
      return;
    }
    if (ev.key === 'r' || ev.key === 'R') {
      camera.reset();
    } else if (ev.key === 'h' || ev.key === 'H') {
      params = clampAppParams({ ...params, panelVisible: !params.panelVisible });
      panel.syncParams(params);
    }
  });

  window.addEventListener('resize', () => {
    syncCanvasBackingSize(canvas);
  });

  // レンダリングループと FPS / フレーム時間の指数移動平均計測
  let prevTimestamp = performance.now();
  let smoothedFrameMs = 16.67;
  let lastTelemetryUpdate = 0;

  const tick = (now: number): void => {
    const dtMs = Math.max(0.1, now - prevTimestamp);
    prevTimestamp = now;
    smoothedFrameMs = smoothedFrameMs * 0.9 + dtMs * 0.1;

    syncCanvasBackingSize(canvas);
    const basis = camera.getCameraBasis();
    const result = renderer.render(canvas, basis, params);

    if (now - lastTelemetryUpdate > 100) {
      panel.updateTelemetry({
        fps: 1000 / Math.max(0.1, smoothedFrameMs),
        frameTimeMs: smoothedFrameMs,
        offscreenWidth: result.offscreenWidth,
        offscreenHeight: result.offscreenHeight,
        r0: basis.radius,
      });
      lastTelemetryUpdate = now;
    }

    requestAnimationFrame(tick);
  };

  requestAnimationFrame(tick);
}

void bootstrap();
