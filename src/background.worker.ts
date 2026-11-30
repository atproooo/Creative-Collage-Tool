/// <reference types="vite/client" />
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = { wasm: wasmUrl };

let session: ort.InferenceSession | null = null;
const size = 320;

async function loadModel(url: string): Promise<ort.InferenceSession> {
  if (session) return session;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`模型下载失败（HTTP ${response.status}）。`);
  const total = Number(response.headers.get('content-length')) || 0;
  let bytes: Uint8Array;
  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      self.postMessage({ type: 'progress', received, total });
    }
    bytes = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else {
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  self.postMessage({ type: 'loading-runtime' });
  session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
  return session;
}

self.addEventListener('message', async (event: MessageEvent<{ pixels: Uint8ClampedArray; modelUrl: string }>) => {
  try {
    const model = await loadModel(event.data.modelUrl);
    self.postMessage({ type: 'processing' });
    const pixels = event.data.pixels;
    if (pixels.length !== size * size * 4) throw new Error('输入图片尺寸错误。');
    let max = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      max = Math.max(max, pixels[i], pixels[i + 1], pixels[i + 2]);
    }
    const means = [0.485, 0.456, 0.406];
    const stds = [0.229, 0.224, 0.225];
    const input = new Float32Array(3 * size * size);
    for (let i = 0; i < size * size; i++) {
      for (let channel = 0; channel < 3; channel++) {
        input[channel * size * size + i] = (pixels[i * 4 + channel] / Math.max(max, 1) - means[channel]) / stds[channel];
      }
    }
    const output = await model.run({ [model.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, size, size]) });
    const values = output[model.outputNames[0]].data;
    if (!(values instanceof Float32Array) || values.length !== size * size) throw new Error('模型输出格式不正确。');
    let min = Infinity;
    max = -Infinity;
    for (const value of values) {
      if (!Number.isFinite(value)) throw new Error('模型输出包含无效数据。');
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
    if (max - min < 1e-8) throw new Error('无法识别主体，请尝试手动裁切。');
    const alpha = new Uint8ClampedArray(values.length);
    for (let i = 0; i < values.length; i++) {
      const value = Math.round((values[i] - min) / (max - min) * 255);
      alpha[i] = value < 8 ? 0 : value;
    }
    self.postMessage({ type: 'result', alpha }, { transfer: [alpha.buffer] });
  } catch (error) {
    console.error('Background removal failed:', error);
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : '模型运行失败。' });
  }
});
