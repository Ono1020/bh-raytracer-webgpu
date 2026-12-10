// オフスクリーンテクスチャをスワップチェーンへ拡大表示する Blit シェーダ
// Nearest / Linear 拡大に加えて、UI 選択時は FXAA (Fast Approximate Anti-Aliasing) を適用する。
// WGSL の uniformity 規約に準拠するため、すべて textureSampleLevel(..., 0.0) を使用する。

struct BlitParams {
  texelSize: vec2<f32>, // (1 / offscreenWidth, 1 / offscreenHeight)
  enableFxaa: u32,
  pad: u32,
};

@group(0) @binding(0) var srcSampler: sampler;
@group(0) @binding(1) var srcTexture: texture_2d<f32>;
@group(0) @binding(2) var<uniform> params: BlitParams;

struct VertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vsMain(@builtin(vertex_index) vid: u32) -> VertexOut {
  var pos = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0),
  );
  let p = pos[vid];
  var out: VertexOut;
  out.position = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn luma(rgb: vec3<f32>) -> f32 {
  return dot(rgb, vec3<f32>(0.299, 0.587, 0.114));
}

@fragment
fn fsMain(in: VertexOut) -> @location(0) vec4<f32> {
  let center = textureSampleLevel(srcTexture, srcSampler, in.uv, 0.0).rgb;
  if (params.enableFxaa == 0u) {
    return vec4<f32>(center, 1.0);
  }

  let ts = params.texelSize;
  let rgbN = textureSampleLevel(srcTexture, srcSampler, in.uv + vec2<f32>(0.0, -ts.y), 0.0).rgb;
  let rgbS = textureSampleLevel(srcTexture, srcSampler, in.uv + vec2<f32>(0.0, ts.y), 0.0).rgb;
  let rgbW = textureSampleLevel(srcTexture, srcSampler, in.uv + vec2<f32>(-ts.x, 0.0), 0.0).rgb;
  let rgbE = textureSampleLevel(srcTexture, srcSampler, in.uv + vec2<f32>(ts.x, 0.0), 0.0).rgb;

  let lumM = luma(center);
  let lumN = luma(rgbN);
  let lumS = luma(rgbS);
  let lumW = luma(rgbW);
  let lumE = luma(rgbE);

  let rangeMin = min(lumM, min(min(lumN, lumS), min(lumW, lumE)));
  let rangeMax = max(lumM, max(max(lumN, lumS), max(lumW, lumE)));
  let range = rangeMax - rangeMin;

  // コントラストが低い平坦領域はそのまま返す
  if (range < max(0.0312, rangeMax * 0.125)) {
    return vec4<f32>(center, 1.0);
  }

  let rgbNW = textureSampleLevel(srcTexture, srcSampler, in.uv + vec2<f32>(-ts.x, -ts.y), 0.0).rgb;
  let rgbNE = textureSampleLevel(srcTexture, srcSampler, in.uv + vec2<f32>(ts.x, -ts.y), 0.0).rgb;
  let rgbSW = textureSampleLevel(srcTexture, srcSampler, in.uv + vec2<f32>(-ts.x, ts.y), 0.0).rgb;
  let rgbSE = textureSampleLevel(srcTexture, srcSampler, in.uv + vec2<f32>(ts.x, ts.y), 0.0).rgb;

  let lumNW = luma(rgbNW);
  let lumNE = luma(rgbNE);
  let lumSW = luma(rgbSW);
  let lumSE = luma(rgbSE);

  // エッジ方向の推定（水平 vs 垂直）
  let edgeHorz =
    abs(-2.0 * lumW + lumNW + lumSW)
    + 2.0 * abs(-2.0 * lumM + lumN + lumS)
    + abs(-2.0 * lumE + lumNE + lumSE);
  let edgeVert =
    abs(-2.0 * lumN + lumNW + lumNE)
    + 2.0 * abs(-2.0 * lumM + lumW + lumE)
    + abs(-2.0 * lumS + lumSW + lumSE);
  let isHorizontal = edgeHorz >= edgeVert;

  let stepLength = select(ts.x, ts.y, isHorizontal);
  let lum1 = select(lumW, lumN, isHorizontal);
  let lum2 = select(lumE, lumS, isHorizontal);
  let grad1 = abs(lum1 - lumM);
  let grad2 = abs(lum2 - lumM);

  let offsetSign = select(1.0, -1.0, grad1 >= grad2);
  let dir = select(vec2<f32>(offsetSign * stepLength, 0.0), vec2<f32>(0.0, offsetSign * stepLength), isHorizontal);

  // サブピクセルブレンド量
  let lumAvg = (2.0 * (lumN + lumS + lumW + lumE) + lumNW + lumNE + lumSW + lumSE) / 12.0;
  let subpix = clamp(abs(lumAvg - lumM) / max(range, 1e-5), 0.0, 1.0);
  let subpixSmooth = subpix * subpix * (3.0 - 2.0 * subpix);
  let blend = subpixSmooth * subpixSmooth * 0.75;

  let edgeSample = textureSampleLevel(srcTexture, srcSampler, in.uv + dir * 0.5, 0.0).rgb;
  let finalRgb = mix(edgeSample, (rgbN + rgbS + rgbW + rgbE) * 0.25, blend);
  return vec4<f32>(finalRgb, 1.0);
}
