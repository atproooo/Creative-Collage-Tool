import { defaultFilters, filterDefinitions } from './filters';
import type { FilterSettings } from './filters';

export const FILTER_PRESETS_KEY = 'collage-tool-filter-presets-v1';
export const PRESET_NAME_MAX_LENGTH = 40;

export interface FilterPreset {
  name: string;
  settings: FilterSettings;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function readFilterPresets(storage: Storage): FilterPreset[] {
  const raw = storage.getItem(FILTER_PRESETS_KEY);
  if (raw === null) return [];
  const data: unknown = JSON.parse(raw);
  if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.presets)) throw new Error('预设数据格式不受支持。');
  const names = new Set<string>();
  return data.presets.map((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.name !== 'string' || entry.name !== entry.name.trim()
      || !entry.name || entry.name.length > PRESET_NAME_MAX_LENGTH || names.has(entry.name) || !isRecord(entry.settings)) {
      throw new Error('预设数据无效。');
    }
    names.add(entry.name);
    const settings = defaultFilters();
    for (const definition of filterDefinitions) {
      const saved = entry.settings[definition.id];
      if (!isRecord(saved) || typeof saved.enabled !== 'boolean' || !isRecord(saved.params)) {
        throw new Error(`预设“${entry.name}”的滤镜数据无效。`);
      }
      settings[definition.id].enabled = saved.enabled;
      for (const parameter of definition.params) {
        const value = saved.params[parameter.key];
        const valid = parameter.kind === 'number'
          ? typeof value === 'number' && Number.isFinite(value) && value >= parameter.min && value <= parameter.max
          : parameter.kind === 'boolean' ? typeof value === 'boolean'
          : typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
        if (!valid || (typeof value !== 'number' && typeof value !== 'boolean' && typeof value !== 'string')) {
          throw new Error(`预设“${entry.name}”的参数无效。`);
        }
        settings[definition.id].params[parameter.key] = value;
      }
    }
    return { name: entry.name, settings };
  });
}

export function writeFilterPresets(storage: Storage, presets: FilterPreset[]): void {
  storage.setItem(FILTER_PRESETS_KEY, JSON.stringify({ version: 1, presets }));
}
