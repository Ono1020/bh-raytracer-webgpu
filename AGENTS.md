# AGENTS.md — bh-raytracer-webgpu 開発規約

このリポジトリは、`Ono1020/BHraytracer`（C++ 物理検証リファレンス）で検証された「衝突パラメータ $b$ の軌道表最適化」を用い、Schwarzschild ブラックホールを WebGPU (WGSL) でリアルタイム描画する Web アプリケーションです。

---

## 1. 物理定数・座標系規約

- **単位系**: 幾何学単位系（$G = c = 1$）とし、Schwarzschild 半径を $r_s = 1.0$（質量 $M = 0.5$）に固定する。
- **主な定数**:
  - 光子球半径: $r_{\text{ph}} = 1.5\,r_s$
  - 臨界衝突パラメータ: $b_c = \frac{3\sqrt{3}}{2}\,r_s \approx 2.598076$
  - 世界半径: $R_{\text{world}} = 35.0\,r_s$
  - 最大掃引角: $\Phi_{\max} = 6\pi$
  - 最大赤道面横切り回数: `MAX_CROSSINGS = 4`
- **座標系**: **Z-up 右手座標系**で統一する。
  - 降着円盤の赤道面は $z = 0$。
  - カメラのワールド上方向は `worldUp = (0, 0, 1)`。
  - 天球グリッドの緯度・経度計算も Z-up で一貫させる（Y-up との混同厳禁）。
- **軌道表の表現**:
  - 遠方での発散を防ぎ `f32` 補間精度・脱出方向復元の数値安定性を確保するため、$r(\varphi)$ ではなく $u(\varphi) = 1 / r(\varphi)$ を保存する。

---

## 2. 命名規則

- **TypeScript (`src/`, `tests/`)**:
  - ファイル名: `camelCase.ts`（例: `orbitSamples.ts`, `webgpuRenderer.ts`）
  - テストファイル: `<target>.test.ts`
  - 定数: `UPPER_SNAKE_CASE`（例: `B_CRITICAL`, `NUM_PHI_SAMPLES`）
  - 関数・変数: `camelCase`
  - 型・インターフェース: `PascalCase`（例: `AppParams`, `CameraBasis`）
- **WGSL (`src/shaders/*.wgsl`)**:
  - ファイル名: `camelCase.wgsl`
  - 構造体: `PascalCase`（例: `OrbitHeader`, `RenderParams`）
  - 定数: `UPPER_SNAKE_CASE`
  - 関数・変数: `camelCase`
  - Uniform 構造体は必ず **16-byte アライメント（`vec4<f32>` / `vec4<u32>` 境界）** を守り、`src/renderer/uniformLayout.ts` とメモリレイアウトを厳密に一致させる。
- **UI / CSS (`src/ui/`)**:
  - ロジック（`state/`, `camera/`, `renderer/`）と View（`ui/panel.ts`, `ui/styles.css`）を分離する。
  - CSS クラス名はケバブケース（例: `telemetry-row`, `control-panel`）、色・フォント・余白は CSS カスタムプロパティ（`--color-*`, `--font-mono` など）で管理し、デザイン差し替えを容易にする。

---

## 3. コメント規約

- 物理計算・シェーダ・レンダラのコードには、**他人が読んで意図と物理的意味を理解できる日本語コメント**を丁寧に記載する。
- 特に以下を明記すること:
  - 測地線方程式や保存量（$b$, $u = 1/r$）の導出・記号の意味
  - 各種数値ガード（$b > b_{\max}(r_0)$、$b \to 0$、赤道面平行レイ $|\hat{\mathbf{e}}_{r,z}|, |\hat{\mathbf{e}}_{\varphi,z}| < 10^{-6}$、終了後スロットの `uEnd` 埋め）の理由
  - `f32` 精度上の制約（例: $b_c$ 近傍対数密サンプリングの下限幅、二分探索の境界クランプ）

---

## 4. 開発・検証コマンド

変更後は必ず以下をすべて実行し、PASS を確認すること:

```bash
npm run typecheck   # TypeScript 型チェック (tsc --noEmit)
npm run test        # Vitest ユニットテスト
npm run build       # 型チェック + Vite プロダクションビルド (dist/)
```

---

## 5. Git / PR 運用

- 作業ブランチ（`agy/*` など）で作業し、`main` への直接 push・マージ・force push・タグ作成は禁止。
- PR は `--draft` で作成し、本文に base ブランチ（`main`）、変更概要、テスト結果、残るリスクを明記する。
- PR の Ready for review への変更およびマージはリポジトリオーナーが行う。

---

## 6. 今後の拡張方針（ステップ 2: 簡易惑星表示）

- 惑星は「重力源はブラックホールのみ」の近似で、曲がった光線軌道 $u(\varphi)$ に対する球体交差判定として実装する。
- `src/shaders/raytrace.wgsl` 内の `sampleU(entryIdx, phi, header)` を独立関数として維持し、赤道面交差判定（`checkDiskIntersection`）と並置して将来の惑星交差判定（`checkPlanetIntersection`）を追加しやすい構造を保つこと。
- 複数惑星への拡張を見据え、惑星配列と個数 Uniform で渡せる設計にする。
