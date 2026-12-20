import { useRef, type ReactElement } from 'react';
import type { ImportDecision } from '../../storage/mirror';
import { Icon } from '../../ui/icons';
import type { DirectoryDialogState } from '../types';
import { useFocusTrap } from './SheetFrame';

interface DirectoryDialogProps {
  state: DirectoryDialogState;
  localCount: number;
  onDecide: (decision: ImportDecision) => void;
  onCancel: () => void;
}

export function DirectoryDialog({ state, localCount, onDecide, onCancel }: DirectoryDialogProps): ReactElement {
  const panelRef = useRef<HTMLElement>(null);
  const valid = state.reading.valid;
  useFocusTrap(panelRef, '[data-autofocus]');

  return (
    <div className="dialog-layer">
      <div className="dialog-scrim" onClick={onCancel} aria-hidden="true" />
      <section
        ref={panelRef}
        className="dialog-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dirDialogTitle"
        aria-describedby="dirDialogDesc"
        tabIndex={-1}
      >
        <div className="dialog-head">
          <span className="dialog-icon">
            <Icon name="folder" />
          </span>
          <div>
            <h2 id="dirDialogTitle">目录中已有书签数据</h2>
            <p id="dirDialogDesc" className="dialog-desc">
              所选目录「{state.folderName}」中已存在 bookmarks.json。
              {valid
                ? '包含 ' + state.reading.items.length + ' 条收藏、' + state.reading.icons.length + ' 个图标。'
                : '但文件无法读取：' + (state.reading.error || '格式不正确')}
              本地当前有 {localCount} 条收藏。
            </p>
          </div>
        </div>

        {valid ? (
          <div className="choice-list">
            <button
              type="button"
              className="choice-btn choice-btn--recommended"
              data-autofocus
              onClick={() => onDecide('merge')}
            >
              <span className="choice-title">
                合并导入
                <span className="choice-rec">推荐</span>
              </span>
              <span className="choice-desc">
                保留本地数据，按链接去重合并目录里的收藏（标签取并集）；之后把合并结果写回目录。两边重复的链接不会重复创建。
              </span>
            </button>
            <button type="button" className="choice-btn" onClick={() => onDecide('use-directory')}>
              <span className="choice-title">使用目录数据</span>
              <span className="choice-desc">
                用目录里的 {state.reading.items.length} 条收藏替换本地数据，本地现有的 {localCount} 条会被替换；目录里的图标也会一并导入。之后以这份数据为准。
              </span>
            </button>
            <button type="button" className="choice-btn" onClick={() => onDecide('overwrite')}>
              <span className="choice-title">用本地覆盖目录</span>
              <span className="choice-desc">
                保留本地 {localCount} 条收藏，直接覆盖目录里的 bookmarks.json（旧文件会先备份为 bookmarks.backup.json）。
              </span>
            </button>
          </div>
        ) : (
          <div className="choice-list">
            <div className="dialog-warning">
              <Icon name="info" />
              <span>无法读取目录里的书签文件，因此不能合并或使用其中的数据。</span>
            </div>
            <button
              type="button"
              className="choice-btn choice-btn--recommended"
              data-autofocus
              onClick={() => onDecide('overwrite')}
            >
              <span className="choice-title">用本地覆盖目录</span>
              <span className="choice-desc">
                保留本地 {localCount} 条收藏，重新写入 bookmarks.json（无法解析的旧文件不会作为备份保留）。
              </span>
            </button>
          </div>
        )}

        <div className="dialog-foot">
          <button type="button" className="btn-ghost" onClick={onCancel}>
            取消，不更换目录
          </button>
        </div>
      </section>
    </div>
  );
}
