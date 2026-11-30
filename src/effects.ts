export interface Point {
  x: number;
  y: number;
}

export interface StickerStyle {
  outline: number;
  outlineColor: string;
  shadow: number;
}

export interface PolygonMaskOperation {
  mode: 'keep' | 'delete' | 'restore';
  points: Point[];
}

export interface AutomaticMaskOperation {
  mode: 'auto';
  mask: HTMLCanvasElement;
  bounds: { left: number; top: number; right: number; bottom: number };
}

export type MaskOperation = PolygonMaskOperation | AutomaticMaskOperation;

function bounds(image: HTMLImageElement, operations: MaskOperation[]) {
  let left = 0, top = 0, right = image.naturalWidth, bottom = image.naturalHeight;
  for (const operation of operations) {
    if (operation.mode === 'delete') continue;
    if (operation.mode === 'auto') {
      left = Math.max(left, operation.bounds.left); top = Math.max(top, operation.bounds.top);
      right = Math.min(right, operation.bounds.right); bottom = Math.min(bottom, operation.bounds.bottom);
      continue;
    }
    const xs = operation.points.map((point) => point.x);
    const ys = operation.points.map((point) => point.y);
    const l = Math.max(0, Math.floor(Math.min(...xs)));
    const t = Math.max(0, Math.floor(Math.min(...ys)));
    const r = Math.min(image.naturalWidth, Math.ceil(Math.max(...xs)));
    const b = Math.min(image.naturalHeight, Math.ceil(Math.max(...ys)));
    if (operation.mode === 'keep') {
      left = Math.max(left, l); top = Math.max(top, t);
      right = Math.min(right, r); bottom = Math.min(bottom, b);
    } else {
      left = Math.min(left, l); top = Math.min(top, t);
      right = Math.max(right, r); bottom = Math.max(bottom, b);
    }
  }
  // Keep a valid canvas even if successive keep operations do not overlap.
  if (right <= left || bottom <= top) return { left: 0, top: 0, right: 1, bottom: 1 };
  return { left, top, right, bottom };
}

export function stickerPreviewScale(image: HTMLImageElement, operations: MaskOperation[]): number {
  const { left, top, right, bottom } = bounds(image, operations);
  return Math.min(1, 768 / Math.max(right - left, bottom - top));
}

export function stickerLayout(image: HTMLImageElement, operations: MaskOperation[], style: StickerStyle, scale = 1) {
  const { left, top, right, bottom } = bounds(image, operations);
  const width = Math.ceil((right - left) * scale);
  const height = Math.ceil((bottom - top) * scale);
  if (!width || !height) throw new Error('选区为空。');
  const shortSide = Math.min(right - left, bottom - top) * scale;
  const outlineRadius = shortSide * style.outline / 100;
  const outlinePadding = outlineRadius > 0 ? Math.ceil(outlineRadius + 1) : 0;
  const blur = shortSide * 0.04;
  const shadowOffset = shortSide * 0.02;
  const shadowPadding = style.shadow > 0 ? Math.ceil(blur * 3 + shadowOffset + 2) : 0;
  return { left, top, width, height, outlineRadius, outlinePadding, blur, shadowOffset, shadowPadding };
}

function canvasContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('无法创建图片画布。');
  return context;
}

function exteriorPixels(mask: HTMLCanvasElement): Uint8Array {
  const { width, height } = mask;
  const data = canvasContext(mask).getImageData(0, 0, width, height).data;
  const exterior = new Uint8Array(width * height);
  const queue = new Uint32Array(width * height);
  let head = 0, tail = 0;
  const visit = (index: number) => {
    if (!exterior[index] && data[index * 4 + 3] === 0) {
      exterior[index] = 1;
      queue[tail++] = index;
    }
  };
  for (let x = 0; x < width; x++) { visit(x); visit((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { visit(y * width); visit(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++];
    const x = i % width, y = Math.floor(i / width);
    if (x > 0) visit(i - 1);
    if (x + 1 < width) visit(i + 1);
    if (y > 0) visit(i - width);
    if (y + 1 < height) visit(i + width);
  }
  return exterior;
}

function addOutline(canvas: HTMLCanvasElement, radius: number, color: string, exterior: Uint8Array, subjectData: Uint8ClampedArray): void {
  if (radius <= 0) return;
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('无效的描边颜色。');
  const red = parseInt(color.slice(1, 3), 16);
  const green = parseInt(color.slice(3, 5), 16);
  const blue = parseInt(color.slice(5, 7), 16);
  const context = canvasContext(canvas);
  const { width, height } = canvas;
  const image = context.getImageData(0, 0, width, height);
  const distances = new Float32Array(width * height);
  const infinity = width + height + 1;
  const maxDistance = infinity * infinity;

  // First find the nearest opaque pixel on each row.
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let nearest = -infinity;
    for (let x = 0; x < width; x++) {
      if (image.data[(row + x) * 4 + 3] > 0) nearest = x;
      distances[row + x] = Math.min(maxDistance, (x - nearest) ** 2);
    }
    nearest = width + infinity;
    for (let x = width - 1; x >= 0; x--) {
      if (image.data[(row + x) * 4 + 3] > 0) nearest = x;
      distances[row + x] = Math.min(distances[row + x], (x - nearest) ** 2);
    }
  }

  // Complete the squared Euclidean distance transform down each column.
  const indices = new Int32Array(height);
  const edges = new Float64Array(height + 1);
  const column = new Float32Array(height);
  const outline = context.createImageData(width, height);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) column[y] = distances[y * width + x];
    let k = 0;
    indices[0] = 0;
    edges[0] = -Infinity;
    edges[1] = Infinity;
    for (let y = 1; y < height; y++) {
      let intersection: number;
      do {
        const previous = indices[k];
        intersection = ((column[y] + y * y) - (column[previous] + previous * previous)) / (2 * (y - previous));
        if (intersection <= edges[k]) k--;
        else break;
      } while (k >= 0);
      k++;
      indices[k] = y;
      edges[k] = intersection;
      edges[k + 1] = Infinity;
    }
    k = 0;
    for (let y = 0; y < height; y++) {
      while (edges[k + 1] < y) k++;
      const nearest = indices[k];
      const distance = Math.sqrt((y - nearest) ** 2 + column[nearest]);
      const alpha = Math.max(0, Math.min(1, radius + 0.5 - distance));
      const i = (y * width + x) * 4;
      outline.data[i] = red;
      outline.data[i + 1] = green;
      outline.data[i + 2] = blue;
      outline.data[i + 3] = exterior[y * width + x] || subjectData[i + 3] > 0
        ? Math.round(alpha * (255 - image.data[i + 3])) : 0;
    }
  }
  const outlineCanvas = document.createElement('canvas');
  outlineCanvas.width = width;
  outlineCanvas.height = height;
  canvasContext(outlineCanvas).putImageData(outline, 0, 0);
  context.globalCompositeOperation = 'destination-over';
  context.drawImage(outlineCanvas, 0, 0);
  context.globalCompositeOperation = 'source-over';
}

export function renderSticker(image: HTMLImageElement, operations: MaskOperation[], style: StickerStyle, scale = 1, source: CanvasImageSource = image): HTMLCanvasElement {
  const { left, top, width, height, outlineRadius, outlinePadding, blur, shadowOffset, shadowPadding } = stickerLayout(image, operations, style, scale);
  const mask = document.createElement('canvas');
  mask.width = width + outlinePadding * 2;
  mask.height = height + outlinePadding * 2;
  const maskContext = canvasContext(mask);
  maskContext.fillRect(outlinePadding, outlinePadding, width, height);
  const shape = document.createElement('canvas');
  shape.width = mask.width;
  shape.height = mask.height;
  const shapeContext = canvasContext(shape);
  for (const operation of operations) {
    shapeContext.clearRect(0, 0, shape.width, shape.height);
    if (operation.mode === 'auto') {
      shapeContext.drawImage(operation.mask, outlinePadding - left * scale, outlinePadding - top * scale,
        image.naturalWidth * scale, image.naturalHeight * scale);
    } else {
      shapeContext.beginPath();
      operation.points.forEach((point, index) => {
        const x = (point.x - left) * scale + outlinePadding;
        const y = (point.y - top) * scale + outlinePadding;
        if (index === 0) shapeContext.moveTo(x, y);
        else shapeContext.lineTo(x, y);
      });
      shapeContext.closePath();
      shapeContext.fill();
    }
    maskContext.globalCompositeOperation = operation.mode === 'keep' || operation.mode === 'auto' ? 'destination-in'
      : operation.mode === 'delete' ? 'destination-out' : 'source-over';
    maskContext.drawImage(shape, 0, 0);
  }
  const clipped = document.createElement('canvas');
  clipped.width = mask.width;
  clipped.height = mask.height;
  const context = canvasContext(clipped);
  context.drawImage(source, outlinePadding - left * scale, outlinePadding - top * scale, image.naturalWidth * scale, image.naturalHeight * scale);
  context.globalCompositeOperation = 'destination-in';
  context.drawImage(mask, 0, 0);
  context.globalCompositeOperation = 'source-over';
  const hasEffects = style.outline > 0 || style.shadow > 0;
  const subjectData = hasEffects ? context.getImageData(0, 0, clipped.width, clipped.height).data : null;
  const exterior = hasEffects ? exteriorPixels(clipped) : null;
  if (exterior && subjectData) addOutline(clipped, outlineRadius, style.outlineColor, exterior, subjectData);

  if (style.shadow <= 0) return clipped;
  const output = document.createElement('canvas');
  output.width = clipped.width + shadowPadding * 2;
  output.height = clipped.height + shadowPadding * 2;
  const outputContext = canvasContext(output);
  outputContext.shadowColor = `rgba(0, 0, 0, ${style.shadow / 100})`;
  outputContext.shadowBlur = blur;
  outputContext.shadowOffsetY = shadowOffset;
  outputContext.drawImage(clipped, shadowPadding, shadowPadding);
  if (exterior && subjectData) {
    const holes = outputContext.createImageData(mask.width, mask.height);
    for (let i = 0; i < exterior.length; i++) {
      if (!exterior[i] && subjectData[i * 4 + 3] === 0) holes.data[i * 4 + 3] = 255;
    }
    const holesCanvas = document.createElement('canvas');
    holesCanvas.width = mask.width;
    holesCanvas.height = mask.height;
    canvasContext(holesCanvas).putImageData(holes, 0, 0);
    outputContext.shadowColor = 'transparent';
    outputContext.globalCompositeOperation = 'destination-out';
    outputContext.drawImage(holesCanvas, shadowPadding, shadowPadding);
  }
  return output;
}
