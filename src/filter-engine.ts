import { NoiseFilter, Sprite, Texture, WebGLRenderer } from 'pixi.js';
import type { Filter } from 'pixi.js';
import { AsciiFilter } from 'pixi-filters/ascii';
import { CrossHatchFilter } from 'pixi-filters/cross-hatch';
import { CRTFilter } from 'pixi-filters/crt';
import { DotFilter } from 'pixi-filters/dot';
import { OldFilmFilter } from 'pixi-filters/old-film';
import { PixelateFilter } from 'pixi-filters/pixelate';
import { RGBSplitFilter } from 'pixi-filters/rgb-split';
import fx from 'glfx';
import type { FilterSetting, FilterSettings } from './filters';

let rendererPromise: Promise<WebGLRenderer> | null = null;
let glfxCanvas: ReturnType<typeof fx.canvas> | null = null;

function numeric(setting: FilterSetting, key: string): number {
  const value = setting.params[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`无效的滤镜参数：${key}`);
  return value;
}
function flag(setting: FilterSetting, key: string): boolean {
  const value = setting.params[key];
  if (typeof value !== 'boolean') throw new Error(`无效的滤镜参数：${key}`);
  return value;
}
function color(setting: FilterSetting, key: string): string {
  const value = setting.params[key];
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`无效的滤镜颜色：${key}`);
  return value;
}

async function getRenderer(): Promise<WebGLRenderer> {
  if (!rendererPromise) {
    rendererPromise = (async () => {
      const renderer = new WebGLRenderer();
      await renderer.init({ width: 1, height: 1, antialias: false, backgroundAlpha: 0 });
      return renderer;
    })().catch((error: unknown) => {
      rendererPromise = null;
      throw error;
    });
  }
  return rendererPromise;
}

export async function renderFilteredImage(image: HTMLImageElement, settings: FilterSettings): Promise<HTMLCanvasElement> {
  const renderer = await getRenderer();
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  const gl = renderer.gl;
  if (gl.isContextLost()) throw new Error('滤镜图形上下文已丢失，请重新加载页面后重试。');
  const maxSize = Math.min(Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)), Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)));
  const viewport: Int32Array = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
  if (width > maxSize || height > maxSize || width > viewport[0] || height > viewport[1]) {
    throw new Error(`图片超过此设备的滤镜尺寸上限（最多 ${Math.min(maxSize, viewport[0])} × ${Math.min(maxSize, viewport[1])} 像素）。`);
  }
  const filters: Filter[] = [];
  const rgb = settings.rgbSplit;
  if (rgb.enabled) filters.push(new RGBSplitFilter({
    red: [numeric(rgb, 'redX'), numeric(rgb, 'redY')],
    green: [numeric(rgb, 'greenX'), numeric(rgb, 'greenY')],
    blue: [numeric(rgb, 'blueX'), numeric(rgb, 'blueY')],
  }));
  const old = settings.oldFilm;
  if (old.enabled) filters.push(new OldFilmFilter({
    sepia: numeric(old, 'sepia'), noise: numeric(old, 'noise'), noiseSize: numeric(old, 'noiseSize'),
    scratch: numeric(old, 'scratch'), scratchDensity: numeric(old, 'scratchDensity'), scratchWidth: numeric(old, 'scratchWidth'),
    vignetting: numeric(old, 'vignetting'), vignettingAlpha: numeric(old, 'vignettingAlpha'),
    vignettingBlur: numeric(old, 'vignettingBlur'), seed: 0.42,
  }));
  const crt = settings.crt;
  if (crt.enabled) filters.push(new CRTFilter({
    curvature: numeric(crt, 'curvature'), lineWidth: numeric(crt, 'lineWidth'), lineContrast: numeric(crt, 'lineContrast'),
    verticalLine: flag(crt, 'verticalLine'), noise: numeric(crt, 'noise'), noiseSize: numeric(crt, 'noiseSize'),
    vignetting: numeric(crt, 'vignetting'), vignettingAlpha: numeric(crt, 'vignettingAlpha'),
    vignettingBlur: numeric(crt, 'vignettingBlur'), seed: 0.42, time: 0,
  }));
  if (settings.noise.enabled) filters.push(new NoiseFilter({ noise: numeric(settings.noise, 'noise'), seed: 0.42 }));
  if (settings.ascii.enabled) filters.push(new AsciiFilter({
    size: numeric(settings.ascii, 'size'), color: color(settings.ascii, 'color'), replaceColor: flag(settings.ascii, 'replaceColor'),
  }));
  if (settings.crossHatch.enabled) filters.push(new CrossHatchFilter());
  if (settings.pixelate.enabled) {
    filters.push(new PixelateFilter([numeric(settings.pixelate, 'sizeX'), numeric(settings.pixelate, 'sizeY')]));
  }
  if (settings.dotScreen.enabled) filters.push(new DotFilter({
    scale: numeric(settings.dotScreen, 'scale'), angle: numeric(settings.dotScreen, 'angle'),
    grayscale: flag(settings.dotScreen, 'grayscale'),
  }));

  const texture = Texture.from(image, true);
  const sprite = new Sprite(texture);
  sprite.filters = filters;
  try {
    const extracted = renderer.extract.canvas({ target: sprite, resolution: 1, antialias: false, clearColor: [0, 0, 0, 0] });
    if (!(extracted instanceof HTMLCanvasElement)) throw new Error('浏览器无法创建滤镜画布。');
    let filtered: HTMLCanvasElement = extracted;
    if (settings.halftone.enabled || settings.ink.enabled) {
      if (!glfxCanvas) glfxCanvas = fx.canvas();
      const texture = glfxCanvas.texture(extracted);
      try {
        glfxCanvas.draw(texture);
        if (settings.halftone.enabled) glfxCanvas.colorHalftone(width / 2, height / 2,
          numeric(settings.halftone, 'angle'), numeric(settings.halftone, 'size'));
        if (settings.ink.enabled) glfxCanvas.ink(numeric(settings.ink, 'strength'));
        glfxCanvas.update();
        filtered = glfxCanvas;
      } finally {
        texture.destroy();
      }
    }
    const result = document.createElement('canvas');
    result.width = width;
    result.height = height;
    const context = result.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('无法创建滤镜结果画布。');
    context.drawImage(filtered, 0, 0);
    const pixels = context.getImageData(0, 0, width, height);
    const original = document.createElement('canvas');
    original.width = width;
    original.height = height;
    const originalContext = original.getContext('2d', { willReadFrequently: true });
    if (!originalContext) throw new Error('无法读取原图透明度。');
    originalContext.drawImage(image, 0, 0);
    const originalPixels = originalContext.getImageData(0, 0, width, height).data;
    for (let i = 3; i < pixels.data.length; i += 4) {
      pixels.data[i] = Math.min(pixels.data[i], originalPixels[i]);
    }
    context.putImageData(pixels, 0, 0);
    return result;
  } finally {
    sprite.destroy();
    texture.destroy();
    for (const filter of filters) filter.destroy();
  }
}
