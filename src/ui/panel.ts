import type { AppParams, FilterMode } from '../state/appState';

export interface PanelCallbacks {
  onParamsChange: (
    patch: Partial<AppParams>,
    changedField?: 'diskInnerR' | 'diskOuterR',
  ) => void;
  onResetCamera: () => void;
}

export interface TelemetryDisplay {
  fps: number;
  frameTimeMs: number;
  offscreenWidth: number;
  offscreenHeight: number;
  r0: number;
}

function requireElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`UI 要素 #${id} が見つかりません。`);
  }
  return el as T;
}

/**
 * ハード SF 観測計器風パネルの View バインディング。
 * 状態管理や物理計算は持たず、DOM への反映とユーザー操作の通知のみを担当する。
 */
export class ControlPanelView {
  private readonly panelEl: HTMLElement;
  private readonly showPanelBtn: HTMLButtonElement;
  private readonly togglePanelBtn: HTMLButtonElement;
  private readonly resetBtn: HTMLButtonElement;

  private readonly fovInput: HTMLInputElement;
  private readonly fovValue: HTMLOutputElement;
  private readonly diskInInput: HTMLInputElement;
  private readonly diskInValue: HTMLOutputElement;
  private readonly diskOutInput: HTMLInputElement;
  private readonly diskOutValue: HTMLOutputElement;
  private readonly maxResInput: HTMLInputElement;
  private readonly maxResValue: HTMLOutputElement;

  private readonly filterNearestBtn: HTMLButtonElement;
  private readonly filterLinearBtn: HTMLButtonElement;
  private readonly toggleGridBtn: HTMLButtonElement;

  private readonly telFps: HTMLElement;
  private readonly telFrameMs: HTMLElement;
  private readonly telRes: HTMLElement;
  private readonly telR0: HTMLElement;

  constructor(callbacks: PanelCallbacks) {
    this.panelEl = requireElement('control-panel');
    this.showPanelBtn = requireElement<HTMLButtonElement>('btn-show-panel');
    this.togglePanelBtn = requireElement<HTMLButtonElement>('btn-toggle-panel');
    this.resetBtn = requireElement<HTMLButtonElement>('btn-reset');

    this.fovInput = requireElement<HTMLInputElement>('input-fov');
    this.fovValue = requireElement<HTMLOutputElement>('val-fov');
    this.diskInInput = requireElement<HTMLInputElement>('input-disk-in');
    this.diskInValue = requireElement<HTMLOutputElement>('val-disk-in');
    this.diskOutInput = requireElement<HTMLInputElement>('input-disk-out');
    this.diskOutValue = requireElement<HTMLOutputElement>('val-disk-out');
    this.maxResInput = requireElement<HTMLInputElement>('input-max-res');
    this.maxResValue = requireElement<HTMLOutputElement>('val-max-res');

    this.filterNearestBtn = requireElement<HTMLButtonElement>('btn-filter-nearest');
    this.filterLinearBtn = requireElement<HTMLButtonElement>('btn-filter-linear');
    this.toggleGridBtn = requireElement<HTMLButtonElement>('btn-toggle-grid');

    this.telFps = requireElement('tel-fps');
    this.telFrameMs = requireElement('tel-frame-ms');
    this.telRes = requireElement('tel-res');
    this.telR0 = requireElement('tel-r0');

    this.fovInput.addEventListener('input', () => {
      callbacks.onParamsChange({ fovDeg: Number(this.fovInput.value) });
    });

    this.diskInInput.addEventListener('input', () => {
      callbacks.onParamsChange(
        { diskInnerR: Number(this.diskInInput.value) },
        'diskInnerR',
      );
    });

    this.diskOutInput.addEventListener('input', () => {
      callbacks.onParamsChange(
        { diskOuterR: Number(this.diskOutInput.value) },
        'diskOuterR',
      );
    });

    this.maxResInput.addEventListener('input', () => {
      callbacks.onParamsChange({ maxResolution: Number(this.maxResInput.value) });
    });

    const setFilter = (mode: FilterMode): void => {
      callbacks.onParamsChange({ filterMode: mode });
    };
    this.filterNearestBtn.addEventListener('click', () => setFilter('nearest'));
    this.filterLinearBtn.addEventListener('click', () => setFilter('linear'));

    this.toggleGridBtn.addEventListener('click', () => {
      const currentlyOn = this.toggleGridBtn.getAttribute('aria-pressed') === 'true';
      callbacks.onParamsChange({ showGrid: !currentlyOn });
    });

    this.togglePanelBtn.addEventListener('click', () => {
      callbacks.onParamsChange({ panelVisible: false });
    });

    this.showPanelBtn.addEventListener('click', () => {
      callbacks.onParamsChange({ panelVisible: true });
    });

    this.resetBtn.addEventListener('click', () => {
      callbacks.onResetCamera();
    });
  }

  public syncParams(params: AppParams): void {
    this.fovInput.value = String(params.fovDeg);
    this.fovValue.textContent = `${Math.round(params.fovDeg)}°`;

    this.diskInInput.value = params.diskInnerR.toFixed(1);
    this.diskInValue.textContent = `${params.diskInnerR.toFixed(2)} r_s`;

    this.diskOutInput.value = params.diskOuterR.toFixed(1);
    this.diskOutValue.textContent = `${params.diskOuterR.toFixed(2)} r_s`;

    this.maxResInput.value = String(params.maxResolution);
    this.maxResValue.textContent = `${params.maxResolution} px`;

    this.filterNearestBtn.classList.toggle('is-active', params.filterMode === 'nearest');
    this.filterLinearBtn.classList.toggle('is-active', params.filterMode === 'linear');

    this.toggleGridBtn.classList.toggle('is-active', params.showGrid);
    this.toggleGridBtn.setAttribute('aria-pressed', String(params.showGrid));
    this.toggleGridBtn.textContent = params.showGrid ? 'ON' : 'OFF';

    this.panelEl.classList.toggle('is-hidden', !params.panelVisible);
    this.showPanelBtn.classList.toggle('is-hidden', params.panelVisible);
  }

  public updateTelemetry(telemetry: TelemetryDisplay): void {
    this.telFps.textContent = telemetry.fps.toFixed(1);
    this.telFrameMs.textContent = `${telemetry.frameTimeMs.toFixed(2)} ms`;
    this.telRes.textContent = `${telemetry.offscreenWidth} × ${telemetry.offscreenHeight}`;
    this.telR0.textContent = `${telemetry.r0.toFixed(2)} r_s`;
  }
}
