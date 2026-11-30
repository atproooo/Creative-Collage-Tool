/// <reference types="vite/client" />
import './style.css';
import JSZip from 'jszip';
import { renderSticker, stickerLayout, stickerPreviewScale } from './effects';
import type { AutomaticMaskOperation, MaskOperation, Point, PolygonMaskOperation, StickerStyle } from './effects';
import { copyFilters, defaultFilters, filterDefinitions, hasFilters } from './filters';
import type { FilterSettings } from './filters';
import { FILTER_PRESETS_KEY, PRESET_NAME_MAX_LENGTH, readFilterPresets, writeFilterPresets } from './filter-presets';
import type { FilterPreset } from './filter-presets';

type PhotoStatus = 'loading' | 'ready' | 'error';

interface Photo {
  file: File;
  url: string | null;
  status: PhotoStatus;
  image: HTMLImageElement | null;
  points: Point[];
  operations: MaskOperation[];
  mode: PolygonMaskOperation['mode'] | null;
  completed: boolean;
  style: StickerStyle;
  preview: HTMLCanvasElement | null;
  revision: number;
  downloadedRevision: number;
  filters: FilterSettings;
  filterDraft: FilterSettings;
  filteredImage: HTMLCanvasElement | null;
  filterPending: boolean;
  filterVersion: number;
  filterTimer: number | null;
  filterMessage: string;
}

interface BatchItem {
  item: HTMLLIElement;
  selectButton: HTMLButtonElement;
  thumbnail: HTMLElement;
  thumbnailKey: string | null;
  status: HTMLElement;
}

function element<T extends HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing element: ${selector}`);
  return found;
}

const input = element<HTMLInputElement>('#photo-input');
const dropZone = element<HTMLElement>('#drop-zone');
const editorEmpty = element<HTMLElement>('#editor-empty');
const editorPreview = element<HTMLElement>('#editor-preview');
const viewport = element<HTMLElement>('#canvas-viewport');
const canvas = element<HTMLCanvasElement>('#editor-canvas');
const context = canvas.getContext('2d');
if (!context) throw new Error('浏览器不支持画布，无法进行图片编辑。');
const previewMessage = element<HTMLElement>('#preview-message');
const previewFilename = element<HTMLElement>('#preview-filename');
const cropControls = element<HTMLElement>('#crop-controls');
const cropHelp = element<HTMLElement>('#crop-help');
const undoPoint = element<HTMLButtonElement>('#undo-point');
const undoOperation = element<HTMLButtonElement>('#undo-operation');
const cancelOperation = element<HTMLButtonElement>('#cancel-operation');
const maskModes = element<HTMLElement>('#mask-modes');
const resetCrop = element<HTMLButtonElement>('#reset-crop');
const finishCrop = element<HTMLButtonElement>('#finish-crop');
const downloadPng = element<HTMLButtonElement>('#download-png');
const autoBackground = element<HTMLButtonElement>('#auto-background');
const confirmBackground = element<HTMLButtonElement>('#confirm-background');
const cancelBackground = element<HTMLButtonElement>('#cancel-background');
const autoStatus = element<HTMLElement>('#auto-status');
const zoomIn = element<HTMLButtonElement>('#zoom-in');
const zoomOut = element<HTMLButtonElement>('#zoom-out');
const zoomLabel = element<HTMLElement>('#zoom-label');
const panMode = element<HTMLButtonElement>('#pan-mode');
const resetView = element<HTMLButtonElement>('#reset-view');
const effectControls = element<HTMLElement>('#effect-controls');
const outlineWidth = element<HTMLInputElement>('#outline-width');
const outlineValue = element<HTMLOutputElement>('#outline-value');
const outlineColor = element<HTMLInputElement>('#outline-color');
const shadowStrength = element<HTMLInputElement>('#shadow-strength');
const shadowValue = element<HTMLOutputElement>('#shadow-value');
const filterControls = element<HTMLElement>('#filter-controls');
const filterList = element<HTMLElement>('#filter-list');
const filterStatus = element<HTMLElement>('#filter-status');
const resetFilters = element<HTMLButtonElement>('#reset-filters');
const presetName = element<HTMLInputElement>('#preset-name');
const presetSelect = element<HTMLSelectElement>('#preset-select');
const savePreset = element<HTMLButtonElement>('#save-preset');
const applyPreset = element<HTMLButtonElement>('#apply-preset');
const deletePreset = element<HTMLButtonElement>('#delete-preset');
const presetStatus = element<HTMLElement>('#preset-status');
const batchCount = element<HTMLElement>('#batch-count');
const unprocessedList = element<HTMLUListElement>('#unprocessed-list');
const processedList = element<HTMLUListElement>('#processed-list');
const unprocessedCount = element<HTMLElement>('#unprocessed-count');
const processedCount = element<HTMLElement>('#processed-count');
const unprocessedEmpty = element<HTMLElement>('#unprocessed-empty');
const processedEmpty = element<HTMLElement>('#processed-empty');
const batchQueues = element<HTMLElement>('.batch-queues');
const unprocessedSection = element<HTMLElement>('#unprocessed-section');
const processedSection = element<HTMLElement>('#processed-section');
const queueDivider = element<HTMLElement>('#queue-divider');
const importStatus = element<HTMLElement>('#import-status');
const batchStatus = element<HTMLElement>('#batch-status');
const applyStyle = element<HTMLButtonElement>('#apply-style');
const downloadAll = element<HTMLButtonElement>('#download-all');
const photos: Photo[] = [];
const batchItems = new Map<Photo, BatchItem>();
let selected: Photo | null = null;
let zoom = 1;
let moving = false;
let drag: { pointerId: number; x: number; y: number } | null = null;
let exporting = false;
let backgroundWorker: Worker | null = null;
let autoState: { photo: Photo; phase: 'running' | 'candidate'; operation?: AutomaticMaskOperation; preview?: HTMLCanvasElement } | null = null;

function cancelAutomatic(message: string): void {
  if (!autoState) return;
  if (autoState.phase === 'running') {
    backgroundWorker?.terminate();
    backgroundWorker = null;
  }
  autoState = null;
  autoStatus.textContent = message;
}

const minQueueHeight = 120;
let dividerDrag: { pointerId: number; y: number } | null = null;

function queueHeights(): { upper: number; total: number } {
  const upper = unprocessedSection.getBoundingClientRect().height;
  return { upper, total: upper + processedSection.getBoundingClientRect().height };
}

function updateDividerAccessibility(): void {
  const { upper, total } = queueHeights();
  if (!total) return;
  const min = Math.ceil(minQueueHeight / total * 100);
  const value = Math.max(min, Math.min(100 - min, Math.round(upper / total * 100)));
  queueDivider.setAttribute('aria-valuemin', String(min));
  queueDivider.setAttribute('aria-valuemax', String(100 - min));
  queueDivider.setAttribute('aria-valuenow', String(value));
  queueDivider.setAttribute('aria-valuetext', `未处理区域 ${value}%，已处理区域 ${100 - value}%`);
}

function setUpperQueueHeight(height: number): void {
  const { total } = queueHeights();
  if (total <= minQueueHeight * 2) return;
  const upper = Math.max(minQueueHeight, Math.min(total - minQueueHeight, height));
  batchQueues.style.setProperty('--unprocessed-share', `${upper}fr`);
  batchQueues.style.setProperty('--processed-share', `${total - upper}fr`);
  updateDividerAccessibility();
}

queueDivider.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0 || dividerDrag) return;
  event.preventDefault();
  queueDivider.focus({ preventScroll: true });
  dividerDrag = { pointerId: event.pointerId, y: event.clientY };
  queueDivider.setPointerCapture(event.pointerId);
  queueDivider.classList.add('is-dragging');
});
queueDivider.addEventListener('pointermove', (event) => {
  if (dividerDrag?.pointerId !== event.pointerId) return;
  const delta = event.clientY - dividerDrag.y;
  dividerDrag.y = event.clientY;
  setUpperQueueHeight(queueHeights().upper + delta);
});
function endDividerDrag(event: PointerEvent): void {
  if (dividerDrag?.pointerId !== event.pointerId) return;
  dividerDrag = null;
  queueDivider.classList.remove('is-dragging');
  if (queueDivider.hasPointerCapture(event.pointerId)) queueDivider.releasePointerCapture(event.pointerId);
}
queueDivider.addEventListener('pointerup', endDividerDrag);
queueDivider.addEventListener('pointercancel', endDividerDrag);
queueDivider.addEventListener('lostpointercapture', endDividerDrag);
queueDivider.addEventListener('keydown', (event) => {
  const { upper, total } = queueHeights();
  let next: number;
  if (event.key === 'ArrowUp') next = upper - 20;
  else if (event.key === 'ArrowDown') next = upper + 20;
  else if (event.key === 'Home') next = minQueueHeight;
  else if (event.key === 'End') next = total - minQueueHeight;
  else return;
  event.preventDefault();
  setUpperQueueHeight(next);
});
const queueResizeObserver = new ResizeObserver(updateDividerAccessibility);
queueResizeObserver.observe(unprocessedSection);
queueResizeObserver.observe(processedSection);

function hasUnsavedWork(photo: Photo): boolean {
  return photo.filterPending || photo.points.length > 0 || (photo.completed && photo.revision !== photo.downloadedRevision);
}

function beforeUnload(event: BeforeUnloadEvent): void {
  event.preventDefault();
  event.returnValue = '';
}

function resetViewport(): void {
  zoom = 1;
  moving = false;
  drag = null;
  viewport.scrollLeft = 0;
  viewport.scrollTop = 0;
}

function baseHeight(): number {
  const requested = parseFloat(getComputedStyle(viewport).getPropertyValue('--editor-base-height'));
  const maxFraction = window.matchMedia('(max-width: 700px)').matches ? 0.5 : 0.65;
  return Math.min(requested, Math.floor(window.innerHeight * maxFraction));
}

function baseWidth(): number {
  return Math.floor(viewport.getBoundingClientRect().width);
}

function getTransform(imageWidth: number, imageHeight: number, fitWidth = imageWidth, fitHeight = imageHeight): { x: number; y: number; scale: number } {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const scale = Math.min(baseWidth() / fitWidth, baseHeight() / fitHeight) * zoom;
  const scaledWidth = imageWidth * scale;
  const scaledHeight = imageHeight * scale;
  return {
    x: (width - scaledWidth) / 2,
    y: (height - scaledHeight) / 2,
    scale,
  };
}

function draw(): void {
  if (!context || !selected?.image || selected.status !== 'ready' || viewport.hidden) return;
  const heightLimit = window.innerHeight * (window.matchMedia('(max-width: 700px)').matches ? 0.5 : 0.65);
  viewport.style.height = `${Math.min(baseHeight() * zoom, heightLimit)}px`;
  viewport.style.overflow = zoom === 1 ? 'hidden' : 'auto';
  canvas.style.width = `${baseWidth() * zoom}px`;
  canvas.style.height = `${baseHeight() * zoom}px`;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(4000000 / (width * height)), 4096 / width, 4096 / height);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
  if ((selected.completed && !selected.mode) || (autoState?.photo === selected && autoState.phase === 'candidate' && autoState.operation)) {
    try {
      const candidate = autoState?.photo === selected && autoState.phase === 'candidate' ? autoState : null;
      const operations = candidate?.operation ? [...selected.operations, candidate.operation] : selected.operations;
      const previewScale = stickerPreviewScale(selected.image, operations);
      if (candidate && !candidate.preview) {
        candidate.preview = renderSticker(selected.image, operations, selected.style, previewScale, selected.filteredImage ?? selected.image);
      } else if (!candidate && !selected.preview) {
        selected.preview = renderSticker(selected.image, selected.operations, selected.style, previewScale, selected.filteredImage ?? selected.image);
      }
      const preview = candidate ? candidate.preview : selected.preview;
      if (!preview) throw new Error('无法创建预览。');
      const layout = stickerLayout(selected.image, operations, selected.style, previewScale);
      const maxLayout = stickerLayout(selected.image, operations, { outline: 10, outlineColor: '#ffffff', shadow: 80 }, previewScale);
      const maxPadding = maxLayout.outlinePadding + maxLayout.shadowPadding;
      const { x, y, scale } = getTransform(layout.width, layout.height, layout.width + 2 * maxPadding, layout.height + 2 * maxPadding);
      const padding = layout.outlinePadding + layout.shadowPadding;
      context.drawImage(preview, x - padding * scale, y - padding * scale, preview.width * scale, preview.height * scale);
    } catch (error) {
      console.error('Sticker preview failed:', error);
      importStatus.textContent = '贴纸预览失败，图片可能过大，请尝试较小的照片。';
    }
    return;
  }
  const { x, y, scale } = getTransform(selected.image.naturalWidth, selected.image.naturalHeight);
  if (selected.completed) {
    try {
      const previewScale = stickerPreviewScale(selected.image, selected.operations);
      if (!selected.preview) selected.preview = renderSticker(selected.image, selected.operations, selected.style, previewScale, selected.filteredImage ?? selected.image);
      const layout = stickerLayout(selected.image, selected.operations, selected.style, previewScale);
      const padding = layout.outlinePadding + layout.shadowPadding;
      context.globalAlpha = 0.25;
      context.drawImage(selected.image, x, y, selected.image.naturalWidth * scale, selected.image.naturalHeight * scale);
      context.globalAlpha = 1;
      context.drawImage(selected.preview, x + (layout.left - padding / previewScale) * scale, y + (layout.top - padding / previewScale) * scale, selected.preview.width * scale / previewScale, selected.preview.height * scale / previewScale);
    } catch (error) {
      console.error('Sticker preview failed:', error);
      importStatus.textContent = '贴纸预览失败，图片可能过大，请尝试较小的照片。';
      return;
    }
  } else {
    context.drawImage(selected.image, x, y, selected.image.naturalWidth * scale, selected.image.naturalHeight * scale);
  }
  const points = selected.points;
  const path = new Path2D();
  points.forEach((point, index) => {
    const px = x + point.x * scale;
    const py = y + point.y * scale;
    if (index === 0) path.moveTo(px, py);
    else path.lineTo(px, py);
  });
  if (points.length) {
    context.strokeStyle = '#fff';
    context.lineWidth = 3;
    context.stroke(path);
    context.strokeStyle = '#496543';
    context.lineWidth = 1.5;
    context.stroke(path);
    points.forEach((point) => {
      context.beginPath();
      context.arc(x + point.x * scale, y + point.y * scale, 4, 0, Math.PI * 2);
      context.fillStyle = '#fff';
      context.fill();
      context.strokeStyle = '#496543';
      context.stroke();
    });
  }
}

const statusText: Record<PhotoStatus, string> = {
  loading: '正在读取',
  ready: '未处理',
  error: '读取失败',
};

function createBatchItem(photo: Photo): BatchItem {
  const item = document.createElement('li');
  item.className = 'batch-item';
  const selectButton = document.createElement('button');
  selectButton.type = 'button';
  selectButton.className = 'photo-select';
  selectButton.addEventListener('click', () => {
    if (selected !== photo && autoState?.phase === 'candidate' && !window.confirm('切换照片会丢弃尚未应用的自动结果，确定继续吗？')) return;
    if (selected !== photo && autoState) cancelAutomatic('切换照片，已取消自动去背景。');
    if (selected !== photo) resetViewport();
    selected = photo;
    render();
  });

  const thumbnail = document.createElement('span');
  thumbnail.className = 'thumbnail-frame';
  thumbnail.setAttribute('aria-hidden', 'true');
  selectButton.append(thumbnail);

  const info = document.createElement('span');
  info.className = 'photo-info';
  const name = document.createElement('span');
  name.className = 'photo-name';
  name.textContent = photo.file.name;
  name.title = photo.file.name;
  const status = document.createElement('span');
  info.append(name, status);
  selectButton.append(info);

  const removeButton = document.createElement('button');
  removeButton.type = 'button';
  removeButton.className = 'remove-photo';
  removeButton.textContent = '移除';
  removeButton.setAttribute('aria-label', `移除 ${photo.file.name}`);
  removeButton.addEventListener('click', () => {
    const index = photos.indexOf(photo);
    if (index === -1) return;
    if ((hasUnsavedWork(photo) || (autoState?.photo === photo && autoState.phase === 'candidate'))
      && !window.confirm(`“${photo.file.name}”有未下载的修改或未应用的结果，确定移除吗？`)) return;
    if (autoState?.photo === photo) cancelAutomatic('照片已移除，自动去背景已取消。');
    if (photo.filterTimer !== null) window.clearTimeout(photo.filterTimer);
    photo.filterVersion++;
    photos.splice(index, 1);
    item.remove();
    batchItems.delete(photo);
    if (photo.url) URL.revokeObjectURL(photo.url);
    if (selected === photo) {
      selected = photos[Math.min(index, photos.length - 1)] ?? null;
      resetViewport();
    }
    importStatus.textContent = `已移除 ${photo.file.name}。`;
    render();
  });

  item.append(selectButton, removeButton);
  return { item, selectButton, thumbnail, thumbnailKey: null, status };
}

function render(): void {
  batchCount.textContent = String(photos.length);
  if (photos.some(hasUnsavedWork) || autoState?.phase === 'candidate') window.addEventListener('beforeunload', beforeUnload);
  else window.removeEventListener('beforeunload', beforeUnload);
  editorEmpty.hidden = selected !== null;
  editorPreview.hidden = selected === null;

  if (selected) {
    previewFilename.textContent = selected.file.name;
    const showImage = selected.status === 'ready' && selected.image !== null;
    viewport.hidden = !showImage;
    cropControls.hidden = !showImage;
    previewMessage.hidden = showImage;
    if (!showImage) {
      previewMessage.textContent = selected.status === 'loading'
        ? '正在读取照片…'
        : '无法读取这张照片，请检查文件是否损坏或使用浏览器支持的图片格式。';
    }
  } else {
    viewport.hidden = true;
    cropControls.hidden = true;
  }

  const ready = selected?.status === 'ready';
  const editing = !!selected?.mode;
  const autoActive = autoState?.photo === selected;
  undoPoint.disabled = !!autoActive || !ready || (!!selected?.completed && !editing) || !selected?.points.length;
  resetCrop.disabled = !!autoActive || !ready || (!selected?.completed && !selected?.points.length);
  finishCrop.disabled = !!autoActive || !ready || (!!selected?.completed && !editing) || (selected?.points.length ?? 0) < 3;
  finishCrop.textContent = selected?.completed ? '应用当前操作' : '完成裁切';
  cancelOperation.hidden = !selected?.completed || !editing;
  undoOperation.hidden = !selected?.completed;
  undoOperation.disabled = !!autoActive || !selected?.operations.length || editing;
  maskModes.hidden = !selected?.completed;
  maskModes.querySelectorAll<HTMLButtonElement>('[data-mask-mode]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.maskMode === selected?.mode));
    button.disabled = !!autoActive;
  });
  downloadPng.disabled = !!autoActive || !!selected?.filterPending || !ready || !selected?.completed;
  effectControls.hidden = !!autoActive || !ready || !selected?.completed;
  filterControls.hidden = !!autoActive || !ready || !selected?.completed;
  autoBackground.disabled = !ready || !!autoState || !!selected?.filterPending || editing || !!selected?.points.length;
  autoBackground.title = editing || selected?.points.length ? '请先应用或取消当前选点。' : '';
  confirmBackground.hidden = autoState?.phase !== 'candidate';
  cancelBackground.hidden = !autoState;
  cancelBackground.textContent = autoState?.phase === 'running' ? '取消自动去背景' : '丢弃自动结果';
  if (selected) {
    outlineWidth.value = String(selected.style.outline);
    outlineValue.value = `${selected.style.outline}%`;
    outlineColor.value = selected.style.outlineColor;
    shadowStrength.value = String(selected.style.shadow);
    shadowValue.value = `${selected.style.shadow}%`;
  }
  syncFilterControls();
  zoomIn.disabled = zoom >= 8;
  zoomOut.disabled = zoom <= 1;
  zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
  panMode.setAttribute('aria-pressed', String(moving));
  canvas.classList.toggle('is-moving', moving);
  cropHelp.textContent = autoActive
    ? '自动结果只用于预览，应用前不会改变已有蒙版。'
    : selected?.completed && !editing
    ? '裁切已完成。选择保留、删除或恢复，继续编辑蒙版。'
    : moving
      ? '拖动照片以移动画面；再次点击“移动画面”继续选点。'
      : `${editing ? '浅色区域为原图参考；圈选至少三个点并应用当前操作（下载不包含未应用的选点）' : '在照片上依次点击至少三个点，再点击“完成裁切”'}；右键可撤销上一个点。已选 ${selected?.points.length ?? 0} 个点。${selected?.points.length ? ' 自动去背景前请先应用或清除选点。' : ''}`;
  draw();

  let processed = 0;
  let unprocessed = 0;
  for (const photo of photos) {
    let entry = batchItems.get(photo);
    if (!entry) {
      entry = createBatchItem(photo);
      batchItems.set(photo, entry);
    }

    const isProcessed = photo.status === 'ready' && photo.completed;
    const label = isProcessed ? '已裁切' : statusText[photo.status];
    entry.selectButton.setAttribute('aria-pressed', String(photo === selected));
    entry.selectButton.setAttribute('aria-label', `${photo.file.name}，${label}`);
    entry.status.className = photo.status === 'error' ? 'photo-status photo-error' : 'photo-status';
    entry.status.textContent = label;
    entry.thumbnail.classList.toggle('is-processed', isProcessed);

    const thumbnailKey = isProcessed
      ? `processed:${photo.revision}`
      : photo.status === 'ready' && photo.url ? photo.url : photo.status;
    if (entry.thumbnailKey !== thumbnailKey) {
      entry.thumbnailKey = thumbnailKey;
      if (isProcessed && photo.image) {
        try {
          const layout = stickerLayout(photo.image, photo.operations, photo.style);
          const padding = layout.outlinePadding + layout.shadowPadding;
          const scale = Math.min(1, 128 / Math.max(layout.width + padding * 2, layout.height + padding * 2));
          const preview = renderSticker(photo.image, photo.operations, photo.style, scale, photo.filteredImage ?? photo.image);
          const thumbnail = document.createElement('canvas');
          const thumbnailScale = Math.min(1, 128 / Math.max(preview.width, preview.height));
          thumbnail.width = Math.max(1, Math.round(preview.width * thumbnailScale));
          thumbnail.height = Math.max(1, Math.round(preview.height * thumbnailScale));
          const thumbnailContext = thumbnail.getContext('2d');
          if (!thumbnailContext) throw new Error('无法创建缩略图画布。');
          thumbnailContext.drawImage(preview, 0, 0, thumbnail.width, thumbnail.height);
          entry.thumbnail.replaceChildren(thumbnail);
        } catch (error) {
          console.error('Thumbnail preview failed:', error);
          entry.thumbnail.textContent = '预览失败';
          importStatus.textContent = `${photo.file.name} 缩略图生成失败，请尝试较小的照片。`;
        }
      } else if (!isProcessed && photo.status === 'ready' && photo.url) {
        const thumbnail = document.createElement('img');
        thumbnail.src = photo.url;
        thumbnail.alt = '';
        entry.thumbnail.replaceChildren(thumbnail);
      } else {
        entry.thumbnail.textContent = isProcessed ? '预览失败' : photo.status === 'loading' ? '…' : '!';
      }
    }

    const list = isProcessed ? processedList : unprocessedList;
    const index = isProcessed ? processed++ : unprocessed++;
    if (list.children[index] !== entry.item) list.insertBefore(entry.item, list.children[index] ?? null);
  }
  processedCount.textContent = String(processed);
  unprocessedCount.textContent = String(unprocessed);
  processedEmpty.hidden = processed > 0;
  unprocessedEmpty.hidden = unprocessed > 0;
  applyStyle.disabled = !!autoActive || !selected?.completed || processed < 2;
  downloadAll.disabled = processed === 0 || exporting || photos.some((photo) => photo.completed && photo.filterPending);
}

function readPhoto(photo: Photo): void {
  try {
    photo.url = URL.createObjectURL(photo.file);
    const image = new Image();
    image.onload = () => {
      if (!photos.includes(photo)) return;
      photo.image = image;
      photo.status = 'ready';
      importStatus.textContent = `已导入 ${photo.file.name}。`;
      render();
    };
    image.onerror = () => {
      if (!photos.includes(photo)) return;
      if (photo.url) URL.revokeObjectURL(photo.url);
      photo.url = null;
      photo.status = 'error';
      importStatus.textContent = `${photo.file.name} 读取失败，请检查图片格式或文件是否损坏。`;
      render();
    };
    image.src = photo.url;
  } catch (error) {
    if (photo.url) URL.revokeObjectURL(photo.url);
    photo.url = null;
    photo.status = 'error';
    console.error('Unable to read photo:', error);
    importStatus.textContent = `${photo.file.name} 读取失败，请检查图片文件。`;
    render();
  }
}

function importPhotos(files: File[]): void {
  if (files.length === 0) return;
  const added: Photo[] = files.map((file) => ({
    file, url: null, status: 'loading', image: null, points: [], operations: [], mode: null, completed: false,
    style: { outline: 0, outlineColor: '#ffffff', shadow: 0 }, preview: null,
    revision: 0, downloadedRevision: -1, filters: defaultFilters(), filterDraft: defaultFilters(),
    filteredImage: null, filterPending: false, filterVersion: 0, filterTimer: null, filterMessage: '',
  }));
  photos.push(...added);
  if (!selected) selected = added[0];
  importStatus.textContent = `正在读取 ${added.length} 张照片。`;
  render();
  added.forEach(readPhoto);
}

function scheduleFilters(photo: Photo): void {
  const version = ++photo.filterVersion;
  if (photo.filterTimer !== null) window.clearTimeout(photo.filterTimer);
  photo.filterPending = true;
  photo.filterMessage = '正在更新滤镜预览，完成后可下载…';
  const draft = copyFilters(photo.filterDraft);
  photo.filterTimer = window.setTimeout(async () => {
    photo.filterTimer = null;
    try {
      if (!photo.image) throw new Error('原图无法读取。');
      const filtered = hasFilters(draft)
        ? await (await import('./filter-engine')).renderFilteredImage(photo.image, draft)
        : null;
      if (photo.filterVersion !== version || !photos.includes(photo)) return;
      photo.filteredImage = filtered;
      photo.filters = draft;
      photo.filterPending = false;
      photo.filterMessage = '滤镜已更新。';
      photo.preview = null;
      photo.revision++;
    } catch (error) {
      if (photo.filterVersion !== version || !photos.includes(photo)) return;
      console.error('Filter rendering failed:', error);
      photo.filterDraft = copyFilters(photo.filters);
      photo.filterPending = false;
      photo.filterMessage = `滤镜更新失败，已保留之前的效果：${error instanceof Error ? error.message : '浏览器不支持。'}`;
    }
    render();
  }, 180);
  render();
}

for (const definition of filterDefinitions) {
  const card = document.createElement('details');
  card.className = 'filter-card';
  const summary = document.createElement('summary');
  const title = document.createElement('label');
  const enabled = document.createElement('input');
  enabled.type = 'checkbox';
  enabled.dataset.filter = definition.id;
  enabled.addEventListener('click', (event) => event.stopPropagation());
  enabled.addEventListener('change', () => {
    if (!selected?.completed || autoState?.photo === selected) return;
    selected.filterDraft[definition.id].enabled = enabled.checked;
    if (enabled.checked) card.open = true;
    scheduleFilters(selected);
  });
  title.append(enabled, ` ${definition.label}`);
  summary.append(title);
  card.append(summary);
  const parameters = document.createElement('div');
  parameters.className = 'filter-parameters';
  for (const parameter of definition.params) {
    const label = document.createElement('label');
    const control = document.createElement('input');
    const id = `filter-${definition.id}-${parameter.key}`;
    label.htmlFor = id;
    label.textContent = parameter.label;
    control.id = id;
    control.dataset.filter = definition.id;
    control.dataset.parameter = parameter.key;
    if (parameter.kind === 'number') {
      const output = document.createElement('output');
      output.htmlFor = id;
      output.dataset.filterOutput = id;
      label.append(output);
      control.type = 'range';
      control.min = String(parameter.min);
      control.max = String(parameter.max);
      control.step = String(parameter.step);
    } else {
      control.type = parameter.kind === 'boolean' ? 'checkbox' : 'color';
    }
    control.addEventListener('input', () => {
      if (!selected?.completed || autoState?.photo === selected) return;
      selected.filterDraft[definition.id].params[parameter.key] = parameter.kind === 'number' ? Number(control.value)
        : parameter.kind === 'boolean' ? control.checked : control.value;
      scheduleFilters(selected);
    });
    parameters.append(label, control);
  }
  if (!definition.params.length) {
    const description = document.createElement('p');
    description.textContent = '此效果没有额外参数。';
    parameters.append(description);
  }
  card.append(parameters);
  filterList.append(card);
}

function syncFilterControls(): void {
  filterStatus.textContent = selected?.filterMessage ?? '';
  resetFilters.disabled = !selected || !hasFilters(selected.filterDraft);
  savePreset.disabled = !selected?.completed || selected.filterPending;
  applyPreset.disabled = !selected?.completed || !presetSelect.value;
  deletePreset.disabled = !presetSelect.value;
  for (const definition of filterDefinitions) {
    const settings = selected?.filterDraft[definition.id];
    const enabled = filterList.querySelector<HTMLInputElement>(`input[data-filter="${definition.id}"]:not([data-parameter])`);
    if (!enabled) throw new Error('缺少滤镜开关。');
    enabled.checked = settings?.enabled ?? false;
    for (const parameter of definition.params) {
      const control = element<HTMLInputElement>(`#filter-${definition.id}-${parameter.key}`);
      const value = settings?.params[parameter.key] ?? parameter.value;
      control.disabled = !settings?.enabled;
      if (parameter.kind === 'boolean') control.checked = value === true;
      else control.value = String(value);
      if (parameter.kind === 'number') {
        const output = element<HTMLOutputElement>(`[data-filter-output="filter-${definition.id}-${parameter.key}"]`);
        output.value = String(value);
      }
    }
  }
}

resetFilters.addEventListener('click', () => {
  if (!selected?.completed || autoState?.photo === selected) return;
  for (const definition of filterDefinitions) selected.filterDraft[definition.id].enabled = false;
  scheduleFilters(selected);
});

function showPresets(presets: FilterPreset[], selectedName = presetSelect.value): void {
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = presets.length ? '选择预设' : '暂无预设';
  presetSelect.replaceChildren(placeholder);
  for (const preset of presets) {
    const option = document.createElement('option');
    option.value = preset.name;
    option.textContent = preset.name;
    presetSelect.append(option);
  }
  presetSelect.value = presets.some((preset) => preset.name === selectedName) ? selectedName : '';
  syncFilterControls();
}

function refreshPresets(): void {
  try {
    showPresets(readFilterPresets(window.localStorage));
    presetStatus.textContent = '';
  } catch (error) {
    console.error('Unable to read filter presets:', error);
    showPresets([]);
    presetStatus.textContent = '无法读取滤镜预设，浏览器存储可能不可用或数据损坏；原有数据未被覆盖。';
  }
}

savePreset.addEventListener('click', () => {
  if (!selected?.completed || selected.filterPending || autoState?.photo === selected) return;
  const name = presetName.value.trim();
  if (!name || name.length > PRESET_NAME_MAX_LENGTH) {
    presetStatus.textContent = `请输入 1–${PRESET_NAME_MAX_LENGTH} 个字符的预设名称。`;
    return;
  }
  try {
    const presets = readFilterPresets(window.localStorage);
    const index = presets.findIndex((preset) => preset.name === name);
    if (index !== -1 && !window.confirm(`预设“${name}”已存在，确定覆盖吗？`)) return;
    const preset = { name, settings: copyFilters(selected.filters) };
    if (index === -1) presets.push(preset);
    else presets[index] = preset;
    writeFilterPresets(window.localStorage, presets);
    showPresets(presets, name);
    presetName.value = name;
    presetStatus.textContent = `已保存预设“${name}”。`;
  } catch (error) {
    console.error('Unable to save filter preset:', error);
    presetStatus.textContent = '保存预设失败，请检查浏览器存储权限、空间或已有预设数据。';
  }
});

presetSelect.addEventListener('change', syncFilterControls);
applyPreset.addEventListener('click', () => {
  if (!selected?.completed || autoState?.photo === selected || !presetSelect.value) return;
  try {
    const preset = readFilterPresets(window.localStorage).find((item) => item.name === presetSelect.value);
    if (!preset) {
      refreshPresets();
      presetStatus.textContent = '预设已不存在，请重新选择。';
      return;
    }
    selected.filterDraft = copyFilters(preset.settings);
    presetStatus.textContent = `已提交预设“${preset.name}”，应用结果请查看滤镜更新状态。`;
    scheduleFilters(selected);
  } catch (error) {
    console.error('Unable to apply filter preset:', error);
    presetStatus.textContent = '无法读取预设，请检查浏览器存储权限或已有预设数据。';
  }
});

deletePreset.addEventListener('click', () => {
  const name = presetSelect.value;
  if (!name || !window.confirm(`确定删除预设“${name}”吗？`)) return;
  try {
    const presets = readFilterPresets(window.localStorage);
    if (!presets.some((preset) => preset.name === name)) {
      showPresets(presets);
      presetStatus.textContent = '预设已不存在。';
      return;
    }
    const remaining = presets.filter((preset) => preset.name !== name);
    writeFilterPresets(window.localStorage, remaining);
    showPresets(remaining, '');
    presetStatus.textContent = `已删除预设“${name}”。`;
  } catch (error) {
    console.error('Unable to delete filter preset:', error);
    presetStatus.textContent = '删除预设失败，请检查浏览器存储权限、空间或已有预设数据。';
  }
});

window.addEventListener('storage', (event) => {
  if (event.key === FILTER_PRESETS_KEY || event.key === null) refreshPresets();
});
refreshPresets();

function automaticOperation(alpha: Uint8ClampedArray, image: HTMLImageElement): AutomaticMaskOperation {
  const size = 320;
  if (alpha.length !== size * size) throw new Error('自动蒙版尺寸错误。');
  const mask = document.createElement('canvas');
  mask.width = size;
  mask.height = size;
  const ctx = mask.getContext('2d');
  if (!ctx) throw new Error('无法创建自动蒙版画布。');
  const pixels = ctx.createImageData(size, size);
  let left = size, top = size, right = 0, bottom = 0;
  for (let i = 0; i < alpha.length; i++) {
    pixels.data[i * 4] = pixels.data[i * 4 + 1] = pixels.data[i * 4 + 2] = 255;
    pixels.data[i * 4 + 3] = alpha[i];
    if (alpha[i]) {
      const x = i % size, y = Math.floor(i / size);
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1);
    }
  }
  if (right <= left || bottom <= top) throw new Error('未识别到主体，请尝试手动裁切。');
  ctx.putImageData(pixels, 0, 0);
  return {
    mode: 'auto', mask,
    bounds: {
      left: Math.max(0, Math.floor((left - 1) * image.naturalWidth / size)),
      top: Math.max(0, Math.floor((top - 1) * image.naturalHeight / size)),
      right: Math.min(image.naturalWidth, Math.ceil((right + 1) * image.naturalWidth / size)),
      bottom: Math.min(image.naturalHeight, Math.ceil((bottom + 1) * image.naturalHeight / size)),
    },
  };
}

autoBackground.addEventListener('click', () => {
  const photo = selected;
  if (!photo?.image || photo.status !== 'ready' || photo.mode || photo.points.length || photo.filterPending || autoState) return;
  try {
    const source = document.createElement('canvas');
    source.width = source.height = 320;
    const sourceContext = source.getContext('2d', { willReadFrequently: true });
    if (!sourceContext) throw new Error('无法创建模型输入画布。');
    sourceContext.drawImage(photo.image, 0, 0, 320, 320);
    const pixels = sourceContext.getImageData(0, 0, 320, 320).data;
    if (!backgroundWorker) backgroundWorker = new Worker(new URL('./background.worker.ts', import.meta.url), { type: 'module' });
    const worker = backgroundWorker;
    autoState = { photo, phase: 'running' };
    autoStatus.textContent = '正在准备自动去背景，首次使用需要下载模型和运行组件…';
    worker.onmessage = (event: MessageEvent<{ type: string; received?: number; total?: number; alpha?: Uint8ClampedArray; message?: string }>) => {
      if (worker !== backgroundWorker || autoState?.photo !== photo || autoState.phase !== 'running') return;
      const data = event.data;
      if (data.type === 'progress') {
        const progress = data.total ? ` ${Math.min(100, Math.round((data.received ?? 0) / data.total * 100))}%` : '';
        autoStatus.textContent = `正在下载模型${progress}；首次使用还需加载运行组件…`;
      } else if (data.type === 'loading-runtime') {
        autoStatus.textContent = '模型已下载，正在加载运行组件…';
      } else if (data.type === 'processing') {
        autoStatus.textContent = '正在本地识别主体，请稍候…';
      } else if (data.type === 'result') {
        try {
          if (!data.alpha || !photo.image) throw new Error('未收到有效的自动蒙版。');
          const operation = automaticOperation(data.alpha, photo.image);
          const operations = [...photo.operations, operation];
          const preview = renderSticker(photo.image, operations, photo.style, stickerPreviewScale(photo.image, operations), photo.filteredImage ?? photo.image);
          autoState = { photo, phase: 'candidate', operation, preview };
          autoStatus.textContent = photo.completed
            ? '自动结果为当前蒙版与识别主体的交集。请应用或丢弃；应用后仍可撤销和手动修正。'
            : '请检查自动结果，应用后可继续手动修正；丢弃不会改变原图。';
          resetViewport();
          render();
        } catch (error) {
          console.error('Automatic mask preview failed:', error);
          autoState = null;
          autoStatus.textContent = `自动去背景失败：${error instanceof Error ? error.message : '无法生成预览。'} 请重试或手动裁切。`;
          render();
        }
      } else if (data.type === 'error') {
        worker.terminate();
        backgroundWorker = null;
        autoState = null;
        autoStatus.textContent = `自动去背景失败：${data.message ?? '模型运行失败。'} 请检查网络或浏览器后重试，也可手动裁切。`;
        render();
      }
    };
    worker.onerror = (event) => {
      if (worker !== backgroundWorker) return;
      console.error('Background worker failed:', event.message);
      worker.terminate();
      backgroundWorker = null;
      autoState = null;
      autoStatus.textContent = '自动去背景运行组件加载失败，请检查网络或浏览器后重试，也可手动裁切。';
      render();
    };
    const modelUrl = new URL(`${import.meta.env.BASE_URL}models/u2netp/onnx/model.onnx`, window.location.href).href;
    worker.postMessage({ pixels, modelUrl }, [pixels.buffer]);
    render();
  } catch (error) {
    console.error('Unable to start background removal:', error);
    cancelAutomatic('');
    autoStatus.textContent = `无法启动自动去背景：${error instanceof Error ? error.message : '浏览器不支持。'} 请重试或手动裁切。`;
    render();
  }
});

confirmBackground.addEventListener('click', () => {
  if (!autoState?.operation || autoState.phase !== 'candidate' || autoState.photo !== selected) return;
  selected.operations.push(autoState.operation);
  selected.completed = true;
  selected.preview = null;
  selected.revision++;
  autoState = null;
  autoStatus.textContent = '已应用自动结果，可继续手动编辑或撤销。';
  render();
});
cancelBackground.addEventListener('click', () => {
  cancelAutomatic('已取消自动去背景，原有编辑未改变。');
  render();
});

element<HTMLButtonElement>('#import-button').addEventListener('click', () => input.click());
element<HTMLButtonElement>('#add-photos').addEventListener('click', () => input.click());
input.addEventListener('change', () => {
  importPhotos(Array.from(input.files ?? []));
  input.value = '';
});

window.addEventListener('dragover', (event) => {
  if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
});
window.addEventListener('drop', (event) => {
  if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
});
dropZone.addEventListener('dragover', (event) => {
  if (event.dataTransfer?.types.includes('Files')) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }
});
dropZone.addEventListener('drop', (event) => {
  event.preventDefault();
  importPhotos(Array.from(event.dataTransfer?.files ?? []));
});

new ResizeObserver(draw).observe(viewport);
window.addEventListener('resize', draw);

canvas.addEventListener('pointerdown', (event) => {
  if (!selected?.image || selected.status !== 'ready' || !event.isPrimary || event.button !== 0) return;
  if (moving) {
    drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
    return;
  }
  if (autoState?.photo === selected) return;
  if (selected.completed && !selected.mode) return;
  const rect = canvas.getBoundingClientRect();
  const { x, y, scale } = getTransform(selected.image.naturalWidth, selected.image.naturalHeight);
  const point = { x: (event.clientX - rect.left - x) / scale, y: (event.clientY - rect.top - y) / scale };
  if (point.x < 0 || point.y < 0 || point.x > selected.image.naturalWidth || point.y > selected.image.naturalHeight) return;
  selected.points.push(point);
  render();
});

canvas.addEventListener('pointermove', (event) => {
  if (!drag || drag.pointerId !== event.pointerId) return;
  viewport.scrollLeft -= event.clientX - drag.x;
  viewport.scrollTop -= event.clientY - drag.y;
  drag.x = event.clientX;
  drag.y = event.clientY;
});

function endDrag(event: PointerEvent): void {
  if (drag?.pointerId === event.pointerId) drag = null;
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('lostpointercapture', endDrag);

function undoLastPoint(): void {
  if (!selected || autoState?.photo === selected || (selected.completed && !selected.mode) || !selected.points.length) return;
  selected.points.pop();
  render();
}

undoPoint.addEventListener('click', undoLastPoint);
canvas.addEventListener('contextmenu', (event) => {
  if (event.button !== 2 || moving || !selected || selected.status !== 'ready' || (selected.completed && !selected.mode) || !selected.points.length) return;
  if (event instanceof PointerEvent && event.pointerType && event.pointerType !== 'mouse') return;
  event.preventDefault();
  undoLastPoint();
});
resetCrop.addEventListener('click', () => {
  if (!selected) return;
  if (hasUnsavedWork(selected) && !window.confirm('当前选区有未下载的修改，从原图重新开始会清除它们。确定继续吗？')) return;
  selected.points = [];
  selected.operations = [];
  selected.mode = null;
  selected.completed = false;
  selected.preview = null;
  selected.revision++;
  resetViewport();
  importStatus.textContent = '已清除选区，请重新选点。';
  render();
});
finishCrop.addEventListener('click', () => {
  if (!selected || (selected.completed && !selected.mode) || selected.points.length < 3) return;
  const points = selected.points;
  const area = Math.abs(points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length];
    return sum + point.x * next.y - next.x * point.y;
  }, 0)) / 2;
  if (area < 0.5) {
    importStatus.textContent = '选区面积太小或无效，请重新选取。';
    return;
  }
  selected.operations.push({ mode: selected.mode ?? 'keep', points: selected.points });
  selected.points = [];
  selected.mode = null;
  selected.completed = true;
  selected.preview = null;
  selected.revision++;
  resetViewport();
  importStatus.textContent = '蒙版操作已应用，可以继续编辑或下载 PNG。';
  render();
});
maskModes.addEventListener('click', (event) => {
  const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-mask-mode]') : null;
  if (!button || !selected?.completed) return;
  const mode = button.dataset.maskMode;
  if (mode !== 'keep' && mode !== 'delete' && mode !== 'restore') return;
  if (selected.mode === mode) return;
  if (selected.points.length && !window.confirm('切换操作会清除当前未应用的选点，确定继续吗？')) return;
  selected.points = [];
  selected.mode = mode;
  resetViewport();
  render();
});
cancelOperation.addEventListener('click', () => {
  if (!selected?.completed || !selected.mode) return;
  selected.points = [];
  selected.mode = null;
  resetViewport();
  importStatus.textContent = '已取消当前操作，已应用的蒙版未改变。';
  render();
});
undoOperation.addEventListener('click', () => {
  if (!selected?.completed || selected.mode || !selected.operations.length) return;
  selected.operations.pop();
  selected.completed = selected.operations.length > 0;
  selected.preview = null;
  selected.revision++;
  autoStatus.textContent = '';
  resetViewport();
  importStatus.textContent = selected.completed ? '已撤销上一步蒙版操作。' : '已撤销首次裁切，请重新选点。';
  render();
});
function changeZoom(next: number): void {
  const centerX = (viewport.scrollLeft + viewport.clientWidth / 2) / zoom;
  const centerY = (viewport.scrollTop + viewport.clientHeight / 2) / zoom;
  zoom = next;
  render();
  viewport.scrollLeft = centerX * zoom - viewport.clientWidth / 2;
  viewport.scrollTop = centerY * zoom - viewport.clientHeight / 2;
}
zoomIn.addEventListener('click', () => changeZoom(Math.min(8, zoom * 1.5)));
zoomOut.addEventListener('click', () => changeZoom(Math.max(1, zoom / 1.5)));
panMode.addEventListener('click', () => { moving = !moving; drag = null; render(); });
resetView.addEventListener('click', () => { resetViewport(); render(); });
outlineWidth.addEventListener('input', () => {
  if (!selected?.completed) return;
  selected.style.outline = Number(outlineWidth.value);
  selected.preview = null;
  selected.revision++;
  render();
});
outlineColor.addEventListener('input', () => {
  if (!selected?.completed) return;
  selected.style.outlineColor = outlineColor.value;
  selected.preview = null;
  selected.revision++;
  render();
});
shadowStrength.addEventListener('input', () => {
  if (!selected?.completed) return;
  selected.style.shadow = Number(shadowStrength.value);
  selected.preview = null;
  selected.revision++;
  render();
});

applyStyle.addEventListener('click', () => {
  if (!selected?.completed) return;
  const style = selected.style;
  const targets = photos.filter((photo) => photo !== selected && photo.completed
    && (photo.style.outline !== style.outline || photo.style.outlineColor !== style.outlineColor || photo.style.shadow !== style.shadow));
  if (!targets.length) {
    batchStatus.textContent = '其他已处理素材已经使用相同样式。';
    return;
  }
  if (!window.confirm(`将当前描边和阴影覆盖到另外 ${targets.length} 张已处理素材，确定继续吗？`)) return;
  for (const photo of targets) {
    photo.style = { ...style };
    photo.preview = null;
    photo.revision++;
  }
  batchStatus.textContent = `已将当前样式应用到另外 ${targets.length} 张素材。`;
  render();
});

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  try {
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

function pngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('无法生成 PNG。'));
    }, 'image/png');
  });
}

downloadAll.addEventListener('click', async () => {
  if (exporting) return;
  const completed = photos.filter((photo) => photo.status === 'ready' && photo.completed);
  if (!completed.length || completed.some((photo) => photo.filterPending)) return;
  const snapshots = completed.map((photo) => ({
    photo,
    image: photo.image,
    source: photo.filteredImage ?? photo.image,
    operations: photo.operations.map((operation) => operation.mode === 'auto'
      ? operation
      : { mode: operation.mode, points: operation.points.map((point) => ({ ...point })) }),
    style: { ...photo.style },
    revision: photo.revision,
  }));
  exporting = true;
  render();
  try {
    const zip = new JSZip();
    const names = new Set<string>();
    for (let index = 0; index < snapshots.length; index++) {
      const snapshot = snapshots[index];
      batchStatus.textContent = `正在生成 PNG ${index + 1} / ${snapshots.length}…`;
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      if (!snapshot.image) throw new Error(`${snapshot.photo.file.name} 的图片无法读取。`);
      let blob: Blob;
      try {
        blob = await pngBlob(renderSticker(snapshot.image, snapshot.operations, snapshot.style, 1, snapshot.source ?? snapshot.image));
      } catch (error) {
        console.error('Batch PNG export failed:', snapshot.photo.file.name, error);
        throw new Error(`“${snapshot.photo.file.name}”导出失败，请尝试较小的照片。`);
      }
      const base = snapshot.photo.file.name.replace(/\.[^.]+$/, '')
        .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || 'sticker';
      let name = `${base}.png`;
      let suffix = 2;
      while (names.has(name.toLowerCase())) name = `${base} (${suffix++}).png`;
      names.add(name.toLowerCase());
      zip.file(name, await blob.arrayBuffer());
    }
    batchStatus.textContent = '正在打包 ZIP…';
    const archive = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
    triggerDownload(archive, 'collage-stickers.zip');
    for (const snapshot of snapshots) {
      if (snapshot.photo.revision === snapshot.revision) snapshot.photo.downloadedRevision = snapshot.revision;
    }
    batchStatus.textContent = `已发起下载 ${snapshots.length} 张素材，请检查浏览器下载记录。`;
  } catch (error) {
    console.error('Batch ZIP export failed:', error);
    batchStatus.textContent = error instanceof Error ? `批量下载失败：${error.message}` : '批量下载失败，请检查浏览器或尝试减少图片数量。';
  } finally {
    exporting = false;
    render();
  }
});

downloadPng.addEventListener('click', () => {
  const photo = selected;
  if (!photo?.image || !photo.completed || photo.filterPending) return;
  const revision = photo.revision;
  try {
    const output = renderSticker(photo.image, photo.operations, photo.style, 1, photo.filteredImage ?? photo.image);
    output.toBlob((blob) => {
      if (!blob) {
        importStatus.textContent = 'PNG 导出失败，图片可能过大，请尝试较小的照片。';
        return;
      }
      try {
        const filename = `${photo.file.name.replace(/\.[^.]+$/, '') || 'sticker'}.png`;
        triggerDownload(blob, filename);
        if (photo.revision === revision) photo.downloadedRevision = revision;
        importStatus.textContent = `已发起下载 ${filename}，请检查浏览器下载记录。`;
        render();
      } catch (error) {
        console.error('PNG download failed:', error);
        importStatus.textContent = '无法发起 PNG 下载，请检查浏览器下载权限。';
      }
    }, 'image/png');
  } catch (error) {
    console.error('PNG export failed:', error);
    importStatus.textContent = 'PNG 导出失败，图片可能过大或浏览器不支持，请尝试较小的照片。';
  }
});
