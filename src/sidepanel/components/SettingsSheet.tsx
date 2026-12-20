import { useEffect, useState, type ReactElement } from 'react';
import type { Layout, Settings } from '../../core/types';
import { Icon } from '../../ui/icons';
import { mirrorStatus, type MirrorUiState } from '../types';
import { formatRelativeTime } from '../utils';
import { SheetFrame } from './SheetFrame';

const SHORTCUT_ROWS = [
  {
    name: 'save-current-tab',
    label: '收藏当前页（不关闭）',
    hint: '把当前页保存到收藏库，当前页保持打开'
  },
  {
    name: 'collect-all-tabs',
    label: '收纳本窗口全部页签',
    hint: '与右键菜单、顶部收纳按钮使用同一套规则'
  }
];

interface SettingsSheetProps {
  settings: Settings;
  mirror: MirrorUiState;
  onClose: () => void;
  onSettingChange: (patch: Partial<Settings>) => void;
  onChooseDirectory: () => Promise<void>;
  onSyncNow: () => Promise<void>;
}

export function SettingsSheet({
  settings,
  mirror,
  onClose,
  onSettingChange,
  onChooseDirectory,
  onSyncNow
}: SettingsSheetProps): ReactElement {
  const [picking, setPicking] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [shortcuts, setShortcuts] = useState<Record<string, string>>({});
  const [shortcutLoaded, setShortcutLoaded] = useState(false);
  const [shortcutError, setShortcutError] = useState('');
  const status = mirrorStatus(mirror);
  const isHorizontal = settings.layout === 'horizontal';

  useEffect(() => {
    let alive = true;
    chrome.commands
      .getAll()
      .then((commands) => {
        if (!alive) return;
        const map: Record<string, string> = {};
        for (const command of commands) {
          if (command.name && command.shortcut) map[command.name] = command.shortcut;
        }
        setShortcuts(map);
        setShortcutLoaded(true);
      })
      .catch(() => {
        if (!alive) return;
        setShortcutLoaded(true);
        setShortcutError('无法读取快捷键信息，请到浏览器的扩展快捷键页面查看');
      });
    return () => {
      alive = false;
    };
  }, []);

  const openShortcutSettings = async (): Promise<void> => {
    setShortcutError('');
    const url = /Edg\//.test(navigator.userAgent)
      ? 'edge://extensions/shortcuts'
      : 'chrome://extensions/shortcuts';
    try {
      await chrome.tabs.create({ url });
    } catch {
      setShortcutError('无法自动打开页面，请手动在地址栏打开：' + url);
    }
  };

  const chooseLayout = (layout: Layout): void => {
    if (settings.layout !== layout) onSettingChange({ layout });
  };

  const handleChoose = async (): Promise<void> => {
    if (picking) return;
    setPicking(true);
    try {
      await onChooseDirectory();
    } finally {
      setPicking(false);
    }
  };

  const handleSync = async (): Promise<void> => {
    if (syncingNow) return;
    setSyncingNow(true);
    try {
      await onSyncNow();
    } finally {
      setSyncingNow(false);
    }
  };

  const needsPermission = mirror.configured && mirror.permission !== 'granted';
  const syncBusy = mirror.syncing || syncingNow;

  return (
    <SheetFrame
      title="设置"
      subtitle="目录、标签栏方向与收纳保护"
      tall
      onClose={onClose}
      footer={
        <button type="button" className="btn-primary" onClick={onClose}>
          完成
        </button>
      }
    >
      <section className="setting-section">
        <p className="setting-eyebrow">存储目录</p>
        <div className="dir-card">
          <span className="dir-card-icon">
            <Icon name="folder" />
          </span>
          <div className="dir-card-text">
            <span className="dir-card-name">
              {mirror.configured ? (mirror.folderName || '已选目录') + ' · 本机目录' : '尚未选择存储目录'}
            </span>
            <span className="dir-card-path">
              {mirror.configured ? 'bookmarks.json · icons/' : '选择后自动写入 bookmarks.json 和图标'}
            </span>
          </div>
          <span className={'dir-card-status is-' + status.tone}>
            <i />
            {status.label}
          </span>
        </div>
        <p className="hint">
          目录里保存 <b>bookmarks.json</b> 和 <b>icons/</b>，是一份完整、可读的备份；侧栏使用浏览器内的索引，所以目录暂时未授权时也能照常整理。
        </p>
        {mirror.configured ? (
          <p className="sync-meta">
            {mirror.lastSyncedAt ? '上次同步：' + formatRelativeTime(mirror.lastSyncedAt) : '尚未完成首次同步'}
            {mirror.pending > 0 ? ' · 待同步 ' + mirror.pending + ' 项' : ''}
          </p>
        ) : null}
        {mirror.lastError ? (
          <p className="sync-error" title={mirror.lastError}>
            上次同步失败：{mirror.lastError}
          </p>
        ) : null}
        <div className="btn-row">
          {!mirror.configured ? (
            <button type="button" className="btn-small btn-small--strong" onClick={() => void handleChoose()} disabled={picking}>
              {picking ? '正在选择…' : '选择目录'}
            </button>
          ) : (
            <>
              <button
                type="button"
                className={'btn-small' + (needsPermission ? ' btn-small--strong' : '')}
                onClick={() => void handleSync()}
                disabled={syncBusy}
              >
                {syncingNow || mirror.syncing ? '同步中…' : needsPermission ? '重新连接并同步' : '立即同步'}
              </button>
              <button type="button" className="btn-small" onClick={() => void handleChoose()} disabled={picking || syncBusy}>
                {picking ? '正在选择…' : '更换目录'}
              </button>
            </>
          )}
        </div>
        {mirror.configured && needsPermission ? (
          <p className="hint hint--warn">
            浏览器重启后需要重新确认目录权限，点击“重新连接并同步”后会弹出授权确认。在授权之前，新增的修改会记录为待同步。
          </p>
        ) : null}
      </section>

      <section className="setting-section">
        <p className="setting-eyebrow">标签栏与收纳</p>
        <div className="setting-row">
          <div className="setting-row-text">
            <strong>标签栏位置</strong>
            <span>
              浏览器不会告诉扩展标签栏是横向还是纵向，需要在这里选一次；右键菜单会跟着切换文案。
            </span>
          </div>
          <div className="seg seg-settings" role="group" aria-label="标签栏位置">
            <button
              type="button"
              className={isHorizontal ? 'is-active' : ''}
              aria-pressed={isHorizontal}
              onClick={() => chooseLayout('horizontal')}
            >
              顶部
            </button>
            <button
              type="button"
              className={!isHorizontal ? 'is-active' : ''}
              aria-pressed={!isHorizontal}
              onClick={() => chooseLayout('vertical')}
            >
              侧边
            </button>
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-row-text">
            <strong>收纳时跳过固定页签</strong>
            <span>
              固定页签会留在原位，不会被关闭；“收纳本窗口全部页签”仍会在最后新开一个标签页。关闭此保护后才会严格只留新标签页。
            </span>
          </div>
          <button
            type="button"
            className="switch"
            role="switch"
            aria-checked={settings.skipPinned}
            aria-label="收纳时跳过固定页签"
            onClick={() => onSettingChange({ skipPinned: !settings.skipPinned })}
          />
        </div>
        <div className="setting-row">
          <div className="setting-row-text">
            <strong>收纳全部时保留当前页面</strong>
            <span>
              开启后，“收纳本窗口全部页签”会保留当前正在查看的页面，不收纳也不关闭；适合边看边把其他页签收起来。
            </span>
          </div>
          <button
            type="button"
            className="switch"
            role="switch"
            aria-checked={settings.skipActiveTabForAll}
            aria-label="收纳全部时保留当前页面"
            onClick={() => onSettingChange({ skipActiveTabForAll: !settings.skipActiveTabForAll })}
          />
        </div>
        <div className="setting-row">
          <div className="setting-row-text">
            <strong>重放时默认在后台打开</strong>
            <span>保持当前页面在前台；关闭后，每打开一个页签就切换过去，最后停留在最后一个新页签。</span>
          </div>
          <button
            type="button"
            className="switch"
            role="switch"
            aria-checked={settings.replayInBackground}
            aria-label="重放时默认在后台打开"
            onClick={() => onSettingChange({ replayInBackground: !settings.replayInBackground })}
          />
        </div>
      </section>

      <section className="setting-section">
        <p className="setting-eyebrow">快捷键</p>
        <div className="shortcut-list">
          {SHORTCUT_ROWS.map((row) => {
            const shortcut = shortcuts[row.name];
            return (
              <div className="shortcut-row" key={row.name}>
                <div className="shortcut-text">
                  <strong>{row.label}</strong>
                  <span>{row.hint}</span>
                </div>
                <kbd
                  className={'shortcut-key' + (shortcut ? '' : ' is-empty')}
                  title={shortcut ? '当前快捷键' : '尚未分配快捷键'}
                >
                  {!shortcutLoaded ? '…' : shortcut || '未设置'}
                </kbd>
              </div>
            );
          })}
        </div>
        <p className="hint">
          不打开侧边栏也能使用（浏览器窗口在前台时）。快捷键由浏览器管理并可自定义：Chrome 打开 chrome://extensions/shortcuts，Edge 打开 edge://extensions/shortcuts；修改后立即生效。默认快捷键与其他扩展或系统冲突时可能显示为“未设置”。
        </p>
        {shortcutError ? <p className="sync-error">{shortcutError}</p> : null}
        <div className="btn-row">
          <button type="button" className="btn-small" onClick={() => void openShortcutSettings()}>
            管理快捷键
          </button>
        </div>
      </section>

      <section className="setting-section">
        <p className="setting-eyebrow">数据与隐私</p>
        <p className="hint">
          收藏、标签和备注只保存在这台设备的浏览器与上方目录中，不发送到服务器。bookmarks.json
          是明文文件，请不要把它放在共享目录里保存敏感备注。
        </p>
        <div className="privacy-line">
          <Icon name="lock" />
          数据仅保存在本机
        </div>
      </section>
    </SheetFrame>
  );
}
