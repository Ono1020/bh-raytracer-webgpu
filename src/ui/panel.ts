import type { AAMode, AppParams, FilterMode, GridMode } from '../state/appState';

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

  private readonly aaOffBtn: HTMLButtonElement;
  private readonly aaFxaaBtn: HTMLButtonElement;
  private readonly aa2xBtn: HTMLButtonElement;
  private readonly aa4xBtn: HTMLButtonElement;

  private readonly gridOffBtn: HTMLButtonElement;
  private readonly gridCageBtn: HTMLButtonElement;
  private readonly gridCubeBtn: HTMLButtonElement;

  private readonly toggleStarsBtn: HTMLButtonElement;
  private readonly togglePlanetBtn: HTMLButtonElement;
  private readonly planetControlsEl: HTMLElement;
  private readonly planetAngleInput: HTMLInputElement;
  private readonly planetAngleValue: HTMLOutputElement;
  private readonly planetDistInput: HTMLInputElement;
  private readonly planetDistValue: HTMLOutputElement;
  private readonly planetRadiusInput: HTMLInputElement;
  private readonly planetRadiusValue: HTMLOutputElement;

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

    this.aaOffBtn = requireElement<HTMLButtonElement>('btn-aa-off');
    this.aaFxaaBtn = requireElement<HTMLButtonElement>('btn-aa-fxaa');
    this.aa2xBtn = requireElement<HTMLButtonElement>('btn-aa-2x');
    this.aa4xBtn = requireElement<HTMLButtonElement>('btn-aa-4x');

    this.gridOffBtn = requireElement<HTMLButtonElement>('btn-grid-off');
    this.gridCageBtn = requireElement<HTMLButtonElement>('btn-grid-cage');
    this.gridCubeBtn = requireElement<HTMLButtonElement>('btn-grid-cube');

    this.toggleStarsBtn = requireElement<HTMLButtonElement>('btn-toggle-stars');
    this.togglePlanetBtn = requireElement<HTMLButtonElement>('btn-toggle-planet');
    this.planetControlsEl = requireElement('planet-controls');
    this.planetAngleInput = requireElement<HTMLInputElement>('input-planet-angle');
    this.planetAngleValue = requireElement<HTMLOutputElement>('val-planet-angle');
    this.planetDistInput = requireElement<HTMLInputElement>('input-planet-dist');
    this.planetDistValue = requireElement<HTMLOutputElement>('val-planet-dist');
    this.planetRadiusInput = requireElement<HTMLInputElement>('input-planet-radius');
    this.planetRadiusValue = requireElement<HTMLOutputElement>('val-planet-radius');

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

    const setAA = (mode: AAMode): void => {
      callbacks.onParamsChange({ aaMode: mode });
    };
    this.aaOffBtn.addEventListener('click', () => setAA('off'));
    this.aaFxaaBtn.addEventListener('click', () => setAA('fxaa'));
    this.aa2xBtn.addEventListener('click', () => setAA('ssaa2x'));
    this.aa4xBtn.addEventListener('click', () => setAA('ssaa4x'));

    const setGrid = (mode: GridMode): void => {
      callbacks.onParamsChange({ gridMode: mode });
    };
    this.gridOffBtn.addEventListener('click', () => setGrid('off'));
    this.gridCageBtn.addEventListener('click', () => setGrid('cage'));
    this.gridCubeBtn.addEventListener('click', () => setGrid('cubemap'));

    this.toggleStarsBtn.addEventListener('click', () => {
      const on = this.toggleStarsBtn.getAttribute('aria-pressed') === 'true';
      callbacks.onParamsChange({ showStars: !on });
    });

    this.togglePlanetBtn.addEventListener('click', () => {
      const on = this.togglePlanetBtn.getAttribute('aria-pressed') === 'true';
      callbacks.onParamsChange({ planetVisible: !on });
    });

    this.planetAngleInput.addEventListener('input', () => {
      callbacks.onParamsChange({ planetAngleDeg: Number(this.planetAngleInput.value) });
    });

    this.planetDistInput.addEventListener('input', () => {
      callbacks.onParamsChange({ planetDistance: Number(this.planetDistInput.value) });
    });

    this.planetRadiusInput.addEventListener('input', () => {
      callbacks.onParamsChange({ planetRadius: Number(this.planetRadiusInput.value) });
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

    // FXAA 選択時は Linear サンプラーを強制するため、Filter ボタンをロック表示にする
    const fxaaActive = params.aaMode === 'fxaa';
    this.filterNearestBtn.disabled = fxaaActive;
    this.filterLinearBtn.disabled = fxaaActive;
    this.filterNearestBtn.classList.toggle(
      'is-active',
      !fxaaActive && params.filterMode === 'nearest',
    );
    this.filterLinearBtn.classList.toggle(
      'is-active',
      fxaaActive || params.filterMode === 'linear',
    );

    this.aaOffBtn.classList.toggle('is-active', params.aaMode === 'off');
    this.aaFxaaBtn.classList.toggle('is-active', params.aaMode === 'fxaa');
    this.aa2xBtn.classList.toggle('is-active', params.aaMode === 'ssaa2x');
    this.aa4xBtn.classList.toggle('is-active', params.aaMode === 'ssaa4x');

    this.gridOffBtn.classList.toggle('is-active', params.gridMode === 'off');
    this.gridCageBtn.classList.toggle('is-active', params.gridMode === 'cage');
    this.gridCubeBtn.classList.toggle('is-active', params.gridMode === 'cubemap');

    this.toggleStarsBtn.classList.toggle('is-active', params.showStars);
    this.toggleStarsBtn.setAttribute('aria-pressed', String(params.showStars));
    this.toggleStarsBtn.textContent = params.showStars ? 'ON' : 'OFF';

    this.togglePlanetBtn.classList.toggle('is-active', params.planetVisible);
    this.togglePlanetBtn.setAttribute('aria-pressed', String(params.planetVisible));
    this.togglePlanetBtn.textContent = params.planetVisible ? 'ON' : 'OFF';
    this.planetControlsEl.classList.toggle('is-disabled', !params.planetVisible);

    this.planetAngleInput.value = String(params.planetAngleDeg);
    this.planetAngleValue.textContent = `${Math.round(params.planetAngleDeg)}°`;

    this.planetDistInput.value = params.planetDistance.toFixed(1);
    this.planetDistValue.textContent = `${params.planetDistance.toFixed(1)} r_s`;

    this.planetRadiusInput.value = params.planetRadius.toFixed(2);
    this.planetRadiusValue.textContent = `${params.planetRadius.toFixed(2)} r_s`;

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
