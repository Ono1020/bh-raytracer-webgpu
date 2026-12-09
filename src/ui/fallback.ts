/**
 * WebGPU 非対応環境・初期化失敗・デバイスロスト時の案内画面表示。
 */
export function showWebGPUFallback(title: string, message: string): void {
  const container = document.getElementById('webgpu-fallback');
  const titleEl = document.getElementById('fallback-title');
  const msgEl = document.getElementById('fallback-message');

  if (titleEl) {
    titleEl.textContent = title;
  }
  if (msgEl) {
    msgEl.textContent = message;
  }
  if (container) {
    container.classList.remove('is-hidden');
  }
}
