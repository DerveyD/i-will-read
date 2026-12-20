import type { ReadDirectoryResult, MirrorPermission } from '../storage/mirror';

export type SheetName = 'settings' | 'replay' | null;

export interface MirrorUiState {
  configured: boolean;
  folderName: string | null;
  permission: MirrorPermission;
  pending: number;
  lastSyncedAt: number | null;
  lastError: string | null;
  syncing: boolean;
}

export interface DirectoryDialogState {
  handle: FileSystemDirectoryHandle;
  reading: ReadDirectoryResult;
  folderName: string;
}

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface ToastState {
  id: number;
  message: string;
  tone: 'success' | 'error' | 'info';
  action?: ToastAction;
}

export function mirrorStatus(mirror: MirrorUiState): {
  label: string;
  tone: 'ok' | 'busy' | 'warn' | 'error' | 'off';
} {
  if (!mirror.configured) return { label: '未设置', tone: 'off' };
  const upToDate =
    mirror.pending === 0 && mirror.lastError === null && mirror.lastSyncedAt !== null;
  if (upToDate) return { label: '已同步', tone: 'ok' };
  return { label: '点击进行同步', tone: mirror.syncing ? 'busy' : 'warn' };
}
