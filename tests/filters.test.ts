import { renderFilteredImage } from '../src/filter-engine';
import { defaultFilters, filterDefinitions } from '../src/filters';
import { renderSticker } from '../src/effects';
import type { MaskOperation } from '../src/effects';

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function pixels(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Cannot read canvas');
  return context.getImageData(0, 0, canvas.width, canvas.height).data;
}

export async function runFilterTests(): Promise<void> {
  const source = document.createElement('canvas');
  source.width = 96;
  source.height = 96;
  const context = source.getContext('2d');
  if (!context) throw new Error('Cannot create source');
  const gradient = context.createLinearGradient(0, 0, 96, 96);
  gradient.addColorStop(0, '#f83b12');
  gradient.addColorStop(1, '#185cdd');
  context.fillStyle = gradient;
  context.fillRect(8, 8, 80, 80);
  context.fillStyle = 'rgba(80, 200, 30, 0.5)';
  context.clearRect(16, 16, 16, 16);
  context.fillRect(16, 16, 16, 16);
  const image = new Image();
  image.src = source.toDataURL();
  await image.decode();
  const original = pixels(source);

  for (const definition of filterDefinitions) {
    const settings = defaultFilters();
    settings[definition.id].enabled = true;
    const result = await renderFilteredImage(image, settings);
    const data = pixels(result);
    assert(result.width === 96 && result.height === 96, `${definition.id}: dimensions changed`);
    assert(data[3] === 0, `${definition.id}: transparent background was filled`);
    assert(data[(20 * 96 + 20) * 4 + 3] <= original[(20 * 96 + 20) * 4 + 3], `${definition.id}: semi-transparent pixel became opaque`);
    assert(data.some((value, index) => index % 4 !== 3 && value !== original[index]), `${definition.id}: output did not change`);
  }

  const settings = defaultFilters();
  settings.noise.enabled = true;
  settings.dotScreen.enabled = true;
  const filtered = await renderFilteredImage(image, settings);
  const repeated = await renderFilteredImage(image, settings);
  const filteredPixels = pixels(filtered);
  const repeatedPixels = pixels(repeated);
  assert(filteredPixels.every((value, index) => value === repeatedPixels[index]), 'Filter stack must be deterministic');
  settings.noise.params.noise = 0.9;
  const changed = pixels(await renderFilteredImage(image, settings));
  assert(changed.some((value, index) => value !== filteredPixels[index]), 'Adjusting noise must change output');

  const operations: MaskOperation[] = [
    { mode: 'keep', points: [{ x: 8, y: 8 }, { x: 88, y: 8 }, { x: 88, y: 88 }, { x: 8, y: 88 }] },
    { mode: 'delete', points: [{ x: 40, y: 40 }, { x: 56, y: 40 }, { x: 56, y: 56 }, { x: 40, y: 56 }] },
  ];
  const sticker = renderSticker(image, operations, { outline: 0, outlineColor: '#ffffff', shadow: 0 }, 1, filtered);
  assert(pixels(sticker)[(40 * sticker.width + 40) * 4 + 3] === 0, 'Filters must not fill a cut-out hole');

  const mask = document.createElement('canvas');
  mask.width = mask.height = 96;
  const maskContext = mask.getContext('2d');
  if (!maskContext) throw new Error('Cannot create automatic mask');
  maskContext.fillRect(0, 0, 96, 96);
  maskContext.clearRect(40, 40, 16, 16);
  const automatic: MaskOperation[] = [{ mode: 'auto', mask, bounds: { left: 0, top: 0, right: 96, bottom: 96 } }];
  const automaticSticker = renderSticker(image, automatic, { outline: 2, outlineColor: '#ffffff', shadow: 30 }, 1, filtered);
  const automaticPixels = pixels(automaticSticker);
  const center = (Math.floor(automaticSticker.height / 2) * automaticSticker.width + Math.floor(automaticSticker.width / 2)) * 4;
  assert(automaticPixels[center + 3] === 0, 'Filters and effects must not fill automatic-mask holes');
}
