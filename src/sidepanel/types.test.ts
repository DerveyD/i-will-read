import { describe, expect, it } from 'vitest';
import { mirrorStatus, type MirrorUiState } from './types';

function state(overrides: Partial<MirrorUiState> = {}): MirrorUiState {
  return {
    configured: true,
    folderName: 'i-will-read',
    permission: 'granted',
    pending: 0,
    lastSyncedAt: 1,
    lastError: null,
    syncing: false,
    ...overrides
  };
}

describe('mirrorStatus', () => {
  it('shows 已同步 whenever local data is already up to date, regardless of permission prompt state', () => {
    expect(mirrorStatus(state())).toEqual({ label: '已同步', tone: 'ok' });
    expect(mirrorStatus(state({ permission: 'prompt' }))).toEqual({ label: '已同步', tone: 'ok' });
    expect(mirrorStatus(state({ permission: 'denied' }))).toEqual({ label: '已同步', tone: 'ok' });
  });

  it('shows 点击进行同步 when pending work, an error or a never-synced mirror needs action', () => {
    expect(mirrorStatus(state({ pending: 2 }))).toEqual({ label: '点击进行同步', tone: 'warn' });
    expect(mirrorStatus(state({ pending: 2, syncing: true }))).toEqual({
      label: '点击进行同步',
      tone: 'busy'
    });
    expect(mirrorStatus(state({ lastError: 'boom' }))).toEqual({
      label: '点击进行同步',
      tone: 'warn'
    });
    expect(mirrorStatus(state({ lastSyncedAt: null }))).toEqual({
      label: '点击进行同步',
      tone: 'warn'
    });
    expect(mirrorStatus(state({ configured: false, permission: 'missing' }))).toEqual({
      label: '未设置',
      tone: 'off'
    });
  });
});
