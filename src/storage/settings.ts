import { DEFAULT_SETTINGS, type Settings } from '../core/types';

function sanitize(input: unknown): Settings {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<Settings>;
  return {
    layout: raw.layout === 'vertical' ? 'vertical' : 'horizontal',
    skipPinned: typeof raw.skipPinned === 'boolean' ? raw.skipPinned : DEFAULT_SETTINGS.skipPinned,
    skipActiveTabForAll:
      typeof raw.skipActiveTabForAll === 'boolean'
        ? raw.skipActiveTabForAll
        : DEFAULT_SETTINGS.skipActiveTabForAll,
    replayInBackground:
      typeof raw.replayInBackground === 'boolean' ? raw.replayInBackground : DEFAULT_SETTINGS.replayInBackground
  };
}

export async function getSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get('settings');
  return sanitize(stored.settings);
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = sanitize({ ...(await getSettings()), ...patch });
  await chrome.storage.local.set({ settings: next });
  return next;
}

export function subscribeSettings(callback: (settings: Settings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, areaName: string): void => {
    if (areaName !== 'local' || !('settings' in changes)) return;
    const change = changes.settings;
    callback(sanitize(change.newValue ?? change.oldValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
