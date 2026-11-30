export type FilterId = 'rgbSplit' | 'oldFilm' | 'crt' | 'noise' | 'ascii' | 'crossHatch' | 'pixelate' | 'dotScreen' | 'halftone' | 'ink';
export type FilterValue = number | boolean | string;
export interface FilterSetting {
  enabled: boolean;
  params: Record<string, FilterValue>;
}
export type FilterSettings = Record<FilterId, FilterSetting>;

interface NumberParameter {
  key: string;
  label: string;
  kind: 'number';
  value: number;
  min: number;
  max: number;
  step: number;
}
interface BooleanParameter {
  key: string;
  label: string;
  kind: 'boolean';
  value: boolean;
}
interface ColorParameter {
  key: string;
  label: string;
  kind: 'color';
  value: string;
}
type Parameter = NumberParameter | BooleanParameter | ColorParameter;

const number = (key: string, label: string, value: number, min: number, max: number, step: number): NumberParameter =>
  ({ key, label, kind: 'number', value, min, max, step });
const toggle = (key: string, label: string, value: boolean): BooleanParameter => ({ key, label, kind: 'boolean', value });

export const filterDefinitions: { id: FilterId; label: string; params: Parameter[] }[] = [
  { id: 'rgbSplit', label: 'RGB 色差', params: [
    number('redX', '红色水平偏移', -10, -50, 50, 1), number('redY', '红色垂直偏移', 0, -50, 50, 1),
    number('greenX', '绿色水平偏移', 0, -50, 50, 1), number('greenY', '绿色垂直偏移', 10, -50, 50, 1),
    number('blueX', '蓝色水平偏移', 0, -50, 50, 1), number('blueY', '蓝色垂直偏移', 0, -50, 50, 1),
  ] },
  { id: 'oldFilm', label: '旧胶片', params: [
    number('sepia', '褐色强度', 0.3, 0, 1, 0.01), number('noise', '颗粒强度', 0.3, 0, 1, 0.01),
    number('noiseSize', '颗粒大小', 1, 0.1, 10, 0.1), number('scratch', '划痕强度', 0.5, 0, 1, 0.01),
    number('scratchDensity', '划痕密度', 0.3, 0, 1, 0.01), number('scratchWidth', '划痕宽度', 1, 0, 10, 0.1),
    number('vignetting', '暗角范围', 0.3, 0, 1, 0.01), number('vignettingAlpha', '暗角强度', 1, 0, 1, 0.01),
    number('vignettingBlur', '暗角柔和度', 0.3, 0, 1, 0.01),
  ] },
  { id: 'crt', label: 'CRT 显示器', params: [
    number('curvature', '扫描线弯曲', 1, 0, 10, 0.1), number('lineWidth', '扫描线宽度', 1, 0.1, 10, 0.1),
    number('lineContrast', '扫描线强度', 0.25, 0, 1, 0.01), toggle('verticalLine', '垂直扫描线', false),
    number('noise', '颗粒强度', 0, 0, 1, 0.01), number('noiseSize', '颗粒大小', 1, 0.1, 10, 0.1),
    number('vignetting', '暗角范围', 0.3, 0, 1, 0.01), number('vignettingAlpha', '暗角强度', 1, 0, 1, 0.01),
    number('vignettingBlur', '暗角柔和度', 0.3, 0, 1, 0.01),
  ] },
  { id: 'noise', label: '噪点颗粒', params: [number('noise', '颗粒强度', 0.2, 0, 1, 0.01)] },
  { id: 'ascii', label: 'ASCII 字符画', params: [
    number('size', '字符大小', 8, 2, 50, 1), toggle('replaceColor', '使用指定颜色', false),
    { key: 'color', label: '字符颜色', kind: 'color', value: '#ffffff' },
  ] },
  { id: 'crossHatch', label: '交叉排线', params: [] },
  { id: 'pixelate', label: '像素色块', params: [
    number('sizeX', '色块宽度', 10, 1, 80, 1), number('sizeY', '色块高度', 10, 1, 80, 1),
  ] },
  { id: 'dotScreen', label: '黑白网点', params: [
    number('scale', '网点大小', 1, 0.1, 8, 0.1), number('angle', '角度（弧度）', 5, -6.28, 6.28, 0.01),
    toggle('grayscale', '黑白', true),
  ] },
  { id: 'halftone', label: '彩色印刷网点', params: [
    number('size', '网点大小', 4, 1, 30, 0.5), number('angle', '角度（弧度）', 0.25, -6.28, 6.28, 0.01),
  ] },
  { id: 'ink', label: '墨线', params: [number('strength', '墨线强度', 0.25, 0, 1, 0.01)] },
];

export function defaultFilters(): FilterSettings {
  const settings = {} as FilterSettings;
  for (const definition of filterDefinitions) {
    settings[definition.id] = {
      enabled: false,
      params: Object.fromEntries(definition.params.map((parameter) => [parameter.key, parameter.value])),
    };
  }
  return settings;
}

export function copyFilters(settings: FilterSettings): FilterSettings {
  const copy = {} as FilterSettings;
  for (const definition of filterDefinitions) {
    copy[definition.id] = { enabled: settings[definition.id].enabled, params: { ...settings[definition.id].params } };
  }
  return copy;
}

export function hasFilters(settings: FilterSettings): boolean {
  return filterDefinitions.some(({ id }) => settings[id].enabled);
}
