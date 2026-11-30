import { renderSticker, stickerLayout } from '../src/effects';
import type { MaskOperation, Point, StickerStyle } from '../src/effects';

function rectangle(x: number, y: number, width: number, height: number): Point[] {
  return [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

export async function runMaskTests(): Promise<void> {
  const source = document.createElement('canvas');
  source.width = 400;
  source.height = 300;
  const sourceContext = source.getContext('2d');
  if (!sourceContext) throw new Error('Cannot create source canvas');
  sourceContext.fillStyle = '#ff0000';
  sourceContext.fillRect(0, 0, source.width, source.height);
  const image = new Image();
  image.src = source.toDataURL();
  await image.decode();

  const style: StickerStyle = { outline: 10, outlineColor: '#00ff00', shadow: 80 };
  const operations: MaskOperation[] = [
    { mode: 'keep', points: rectangle(20, 20, 360, 260) },
    { mode: 'delete', points: rectangle(80, 80, 40, 40) },
    { mode: 'delete', points: rectangle(250, 80, 40, 40) },
  ];
  const sample = (steps: MaskOperation[], x: number, y: number): Uint8ClampedArray => {
    const layout = stickerLayout(image, steps, style);
    const padding = layout.outlinePadding + layout.shadowPadding;
    const output = renderSticker(image, steps, style);
    const context = output.getContext('2d');
    if (!context) throw new Error('Cannot create output context');
    const px = x - layout.left + padding, py = y - layout.top + padding;
    if (px < 0 || py < 0 || px >= output.width || py >= output.height) return new Uint8ClampedArray(4);
    return context.getImageData(px, py, 1, 1).data;
  };
  assert(sample(operations, 100, 100)[3] === 0, 'First hole must remain transparent with outline and shadow');
  assert(sample(operations, 270, 100)[3] === 0, 'Second hole must remain transparent');
  assert(sample(operations, 81, 81)[3] === 0, 'Outline must not fill the inside edge of a hole');
  assert(sample(operations, 18, 150)[1] === 255, 'Outline must appear outside the mask');

  const crop: MaskOperation = { mode: 'keep', points: rectangle(50, 50, 250, 180) };
  const restore: MaskOperation = { mode: 'restore', points: rectangle(90, 90, 20, 20) };
  const edited = [...operations, crop, restore];
  assert(sample(edited, 100, 100)[0] === 255, 'Restore must bring back the original image');
  assert(sample(edited, 270, 100)[3] === 0, 'Restore must not affect another hole');
  assert(sample(edited, 330, 150)[3] === 0, 'Further crop must remove the outside region');
  assert(sample(edited.slice(0, -1), 100, 100)[3] === 0, 'Undo restore must recover the hole');
  assert(sample(operations, 330, 150)[0] === 255, 'Undo further crop must restore its removed region');

  const restoreOutside: MaskOperation = { mode: 'restore', points: rectangle(0, 130, 10, 20) };
  assert(sample([...operations, restoreOutside], 5, 140)[0] === 255, 'Restore must work outside the original crop bounds');

  sourceContext.clearRect(150, 100, 20, 20);
  const transparentImage = new Image();
  transparentImage.src = source.toDataURL();
  await transparentImage.decode();
  const transparentResult = renderSticker(transparentImage, operations, { ...style, outline: 0, shadow: 0 });
  const transparentContext = transparentResult.getContext('2d');
  if (!transparentContext) throw new Error('Cannot create transparent output context');
  assert(transparentContext.getImageData(140, 90, 1, 1).data[3] === 0, 'Original transparent pixels must remain transparent');
  const withEffects = renderSticker(transparentImage, operations, style);
  const withEffectsContext = withEffects.getContext('2d');
  if (!withEffectsContext) throw new Error('Cannot create effect output context');
  const layout = stickerLayout(transparentImage, operations, style);
  const padding = layout.outlinePadding + layout.shadowPadding;
  assert(withEffectsContext.getImageData(151 - layout.left + padding, 101 - layout.top + padding, 1, 1).data[3] === 0,
    'Outline and shadow must not fill holes already present in the source');

  const automaticMask = document.createElement('canvas');
  automaticMask.width = 40;
  automaticMask.height = 30;
  const automaticContext = automaticMask.getContext('2d');
  if (!automaticContext) throw new Error('Cannot create automatic mask');
  automaticContext.fillRect(10, 5, 20, 20);
  automaticContext.clearRect(18, 12, 4, 4);
  const automatic: MaskOperation = {
    mode: 'auto', mask: automaticMask, bounds: { left: 90, top: 40, right: 310, bottom: 260 },
  };
  const automaticSteps = [automatic];
  assert(sample(automaticSteps, 150, 100)[0] === 255, 'Automatic mask must preserve its subject');
  assert(sample(automaticSteps, 50, 100)[3] === 0, 'Automatic mask must remove the background');
  assert(sample(automaticSteps, 200, 140)[3] === 0, 'Automatic mask holes must remain transparent with effects');
  const automaticEdited = [...automaticSteps, { mode: 'delete' as const, points: rectangle(140, 90, 20, 20) }];
  assert(sample(automaticEdited, 150, 100)[3] === 0, 'Manual deletion must work after automatic removal');
  assert(sample([...automaticEdited, { mode: 'restore', points: rectangle(140, 90, 20, 20) }], 150, 100)[0] === 255,
    'Manual restore must work after automatic removal');
  assert(sample([operations[0], automatic], 50, 100)[3] === 0, 'Automatic removal must intersect the existing mask');
}
