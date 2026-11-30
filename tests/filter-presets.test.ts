import { defaultFilters } from '../src/filters';
import { FILTER_PRESETS_KEY, readFilterPresets, writeFilterPresets } from '../src/filter-presets';

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

export function runFilterPresetTests(): void {
  const values = new Map<string, string>();
  const storage: Storage = {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => Array.from(values.keys())[index] ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, value); },
  };
  assert(readFilterPresets(storage).length === 0, 'Empty storage must have no presets');
  const settings = defaultFilters();
  settings.noise.enabled = true;
  settings.noise.params.noise = 0.6;
  settings.ink.enabled = true;
  writeFilterPresets(storage, [{ name: '复古', settings }]);
  const loaded = readFilterPresets(storage);
  assert(loaded.length === 1 && loaded[0].name === '复古', 'Preset must survive a storage round trip');
  assert(loaded[0].settings.noise.enabled && loaded[0].settings.ink.enabled
    && loaded[0].settings.noise.params.noise === 0.6, 'Stacked settings must survive a storage round trip');
  loaded[0].settings.noise.params.noise = 0;
  assert(readFilterPresets(storage)[0].settings.noise.params.noise === 0.6, 'Editing loaded settings must not mutate storage');

  settings.noise.params.noise = 2;
  writeFilterPresets(storage, [{ name: '坏数据', settings }]);
  const original = storage.getItem(FILTER_PRESETS_KEY);
  let rejected = false;
  try { readFilterPresets(storage); } catch { rejected = true; }
  assert(rejected && storage.getItem(FILTER_PRESETS_KEY) === original, 'Invalid data must be rejected without being overwritten');
  storage.setItem(FILTER_PRESETS_KEY, '{');
  rejected = false;
  try { readFilterPresets(storage); } catch { rejected = true; }
  assert(rejected && storage.getItem(FILTER_PRESETS_KEY) === '{', 'Malformed JSON must be rejected without being overwritten');
}
