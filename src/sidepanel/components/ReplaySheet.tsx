import { useMemo, type ReactElement } from 'react';
import { planReplay } from '../../core/replay';
import type { Item, Settings } from '../../core/types';
import { Icon } from '../../ui/icons';
import { SheetFrame } from './SheetFrame';

export interface ReplayRuntime {
  total: number;
  done: number;
  skipped: number;
  failed: number;
  running: boolean;
  cancelling: boolean;
  currentTitle: string;
}

interface ReplaySheetProps {
  items: Item[];
  mode: 'filtered' | 'selected';
  openKeys: Set<string>;
  settings: Settings;
  replay: ReplayRuntime | null;
  tagHint?: string;
  onToggleBackground: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  onClose: () => void;
}

export function ReplaySheet({
  items,
  mode,
  openKeys,
  settings,
  replay,
  tagHint,
  onToggleBackground,
  onConfirm,
  onCancel,
  onClose
}: ReplaySheetProps): ReactElement {
  const plan = useMemo(() => planReplay(items, openKeys), [items, openKeys]);
  const isSelectedMode = mode === 'selected';

  if (replay && replay.running) {
    const percent = replay.total > 0 ? Math.min(100, Math.round((replay.done / replay.total) * 100)) : 0;
    return (
      <SheetFrame
        title="正在重放…"
        subtitle={'已处理 ' + replay.done + ' / ' + replay.total + ' 个页签'}
        onClose={onClose}
        footer={
          <button type="button" className="btn-ghost" onClick={onCancel} disabled={replay.cancelling}>
            {replay.cancelling ? '正在取消…' : '取消剩余'}
          </button>
        }
      >
        <div className="replay-progress" role="status" aria-live="polite">
          <div className="progress-labels">
            <span className="progress-count">
              {replay.done} <span>/ {replay.total}</span>
            </span>
            <span className="progress-percent">{percent}%</span>
          </div>
          <div
            className="progress-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={replay.total}
            aria-valuenow={replay.done}
          >
            <div className="progress-bar" style={{ width: percent + '%' }} />
          </div>
          {replay.currentTitle ? (
            <p className="replay-current">最近打开：{replay.currentTitle}</p>
          ) : (
            <p className="replay-current">正在准备页签…</p>
          )}
        </div>
        <div className="stat-grid replay-live-stats">
          <div className="stat-card">
            <div className="stat-num">{replay.done}</div>
            <div className="stat-label">已打开</div>
          </div>
          <div className="stat-card stat-card--soft">
            <div className="stat-num">
              {replay.failed}
              {replay.skipped ? ' + ' + replay.skipped : ''}
            </div>
            <div className="stat-label">{replay.skipped ? '失败 + 跳过已存在' : '打开失败'}</div>
          </div>
        </div>
        <div className="replay-note">
          <Icon name="info" />
          <span>重放由侧边栏执行，请保持侧边栏打开直到完成；关闭侧边栏会中断剩余页签。</span>
        </div>
      </SheetFrame>
    );
  }

  const newCount = plan.toOpen.length;
  const skippedCount = plan.skipped.length;

  return (
    <SheetFrame
      title={isSelectedMode ? '重放选中项' : '重放筛选结果'}
      subtitle="已打开的页签会自动跳过"
      onClose={onClose}
      initialFocusSelector={'[data-action="replay-confirm"]:not([disabled]), .sheet-close'}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn-primary"
            data-action="replay-confirm"
            onClick={onConfirm}
            disabled={newCount === 0}
          >
            <Icon name="play" />
            {newCount ? '打开 ' + newCount + ' 个页签' : '没有可打开的页签'}
          </button>
        </>
      }
    >
      <p className="sheet-desc">
        {isSelectedMode
          ? '按当前列表顺序，把选中的收藏打开到浏览器；已经在任一窗口打开的链接会自动跳过。'
          : '按当前列表顺序，把筛选结果打开到浏览器；已经在任一窗口打开的链接会自动跳过。'}
      </p>
      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-num">{newCount}</div>
          <div className="stat-label">将打开的新页签</div>
        </div>
        <div className="stat-card stat-card--soft">
          <div className="stat-num">{skippedCount}</div>
          <div className="stat-label">已打开，自动跳过</div>
        </div>
      </div>
      <div className="replay-note">
        <Icon name="info" />
        <span>
          新页签会追加到当前窗口末尾，顺序与列表一致。{tagHint || ''}
        </span>
      </div>
      <div className="switch-row">
        <div className="switch-text">
          <strong>在后台打开新页签</strong>
          <span>
            {settings.replayInBackground
              ? '保持当前页面在前台，适合一次重放多个链接。'
              : '每打开一个页签就切换过去，最后停留在最后一个新页签。'}
          </span>
        </div>
        <button
          type="button"
          className="switch"
          role="switch"
          aria-checked={settings.replayInBackground}
          aria-label="在后台打开新页签"
          onClick={onToggleBackground}
        />
      </div>
    </SheetFrame>
  );
}
