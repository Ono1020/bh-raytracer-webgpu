# bh-raytracer-webgpu

Schwarzschild ブラックホールを **WebGPU (WGSL)** でリアルタイム描画する Web アプリケーションです。  
C++ 物理検証リファレンス（`Ono1020/BHraytracer`）で検証された **「球対称性による衝突パラメータ $b$ の軌道表最適化」** を Compute Shader と Fragment Shader に移植し、軽量かつ物理的に正確な重力レンズ・ブラックホールシャドウ・降着円盤を描画します。

## 特徴

- **Compute Shader による軌道表の GPU 並列生成**: カメラ距離 $r_0$ の変化時のみ、逆半径 $u(\varphi) = 1/r(\varphi)$ の 2 次元軌道表を適応 RK4 で並列構築。
- **Fragment Shader による高速表引き描画**: 各ピクセルのレイから $b$・branch・軌道面基底を解析計算し、表引き＋補間・赤道面交差判定・脱出方向復元を実行。
- **解像度スケール & 拡大フィルタ切替**: 内部解像度上限（128〜1024px、デフォルト 320px）を設定でき、オフスクリーン描画結果を `Nearest` / `Linear` で拡大表示可能。
- **ハード SF 観測計器風 UI**: HTML/CSS と物理・描画ロジックを分離した観測パネルとリアルタイムテレメトリ（FPS / フレーム時間 / 内部解像度 / $r_0$）。

## 動作要件

- **WebGPU 対応ブラウザ**（Chrome / Edge 最新版など、`navigator.gpu` が有効な環境）
- 非対応環境では案内画面を表示します。

## セットアップ & コマンド

```bash
npm install         # 依存パッケージのインストール
npm run dev         # 開発サーバー起動 (Vite)
npm run typecheck   # TypeScript 型チェック
npm run test        # ユニットテスト実行 (Vitest)
npm run build       # プロダクションビルド (dist/)
npm run preview     # ビルド成果物のプレビュー
```

## 操作方法

- **左ドラッグ**: オービット回転（仰角 $\pm 85^\circ$ 制限）
- **マウスホイール**: カメラ距離 $r_0$ のズーム（$3.5\,r_s \sim 25.0\,r_s$、移動時のみ軌道表を再計算）
- **`R` キー / RESET ボタン**: カメラ位置・角度をリセット
- **`H` キー / HIDE ボタン**: コントロールパネルの表示・非表示切替
