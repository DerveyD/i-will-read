import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement
} from 'react';
import { addTag, removeTag, tagEquals, type TagAddError } from '../../core/tags';
import type { Item } from '../../core/types';
import { Icon } from '../../ui/icons';
import { SiteFavicon } from './SiteFavicon';

export interface EditDraft {
  title: string;
  note: string;
  tags: string[];
}

interface InlineEditorProps {
  item: Item;
  iconUrl?: string;
  allTags: string[];
  onSave: (draft: EditDraft) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  onClose: () => void;
}

function tagErrorMessage(error: TagAddError): string {
  switch (error) {
    case 'too-long':
      return '单个标签最多 20 个字符';
    case 'too-many':
      return '每个收藏最多 20 个标签';
    case 'duplicate':
      return '这个标签已经添加过了';
    default:
      return '';
  }
}

/** Editor expanded inside the list item card (replaces the old bottom drawer). */
export function InlineEditor({
  item,
  iconUrl,
  allTags,
  onSave,
  onDelete,
  onClose
}: InlineEditorProps): ReactElement {
  const [title, setTitle] = useState(item.title);
  const [note, setNote] = useState(item.note);
  const [tags, setTags] = useState<string[]>(item.tags);
  const [tagInput, setTagInput] = useState('');
  const [tagError, setTagError] = useState('');
  const [formError, setFormError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const deleteTimer = useRef<number | null>(null);
  const tagInputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const input = document.getElementById('editTitleInput') as HTMLInputElement | null;
    input?.focus({ preventScroll: true });
    const frame = window.requestAnimationFrame(() => {
      rootRef.current?.scrollIntoView({ block: 'nearest' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    return () => {
      if (deleteTimer.current !== null) window.clearTimeout(deleteTimer.current);
    };
  }, []);

  const suggestions = allTags.filter((tag) => !tags.some((selected) => tagEquals(selected, tag)));

  const commitTag = (raw: string): boolean => {
    const result = addTag(tags, raw, allTags);
    if (result.error === 'empty') return true;
    if (result.error === 'duplicate') {
      // Clear stale duplicate text so it cannot block later saving.
      setTagInput('');
      setTagError(tagErrorMessage(result.error));
      return false;
    }
    if (result.error) {
      setTagError(tagErrorMessage(result.error));
      return false;
    }
    setTags(result.tags);
    setTagInput('');
    setTagError('');
    return true;
  };

  const handleTagKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
      event.preventDefault();
      if (!tagInput.trim()) return;
      commitTag(tagInput);
      return;
    }
    if (event.key === 'Backspace' && !tagInput && tags.length) {
      event.preventDefault();
      setTags(tags.slice(0, -1));
      setTagError('');
    }
  };

  const handleSuggestionClick = (tag: string): void => {
    setTagInput('');
    setTagError('');
    setTags((current) => addTag(current, tag, allTags).tags);
    tagInputRef.current?.focus({ preventScroll: true });
  };

  const handleSave = async (): Promise<void> => {
    if (busy) return;
    let finalTags = tags;
    if (tagInput.trim()) {
      const result = addTag(tags, tagInput, allTags);
      if (result.error === 'duplicate') {
        setTagInput('');
      } else if (result.error) {
        setTagError(tagErrorMessage(result.error));
        tagInputRef.current?.focus({ preventScroll: true });
        return;
      } else {
        finalTags = result.tags;
      }
    }
    if (!title.trim()) {
      setFormError('名称不能为空');
      const input = document.getElementById('editTitleInput') as HTMLInputElement | null;
      input?.focus({ preventScroll: true });
      return;
    }
    setFormError('');
    setBusy(true);
    const ok = await onSave({ title: title.trim(), note: note.trim(), tags: finalTags });
    setBusy(false);
    if (!ok) setFormError('保存失败，请重试');
  };

  const handleDeleteClick = async (): Promise<void> => {
    if (busy) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      if (deleteTimer.current !== null) window.clearTimeout(deleteTimer.current);
      deleteTimer.current = window.setTimeout(() => {
        deleteTimer.current = null;
        setConfirmDelete(false);
      }, 3200);
      return;
    }
    if (deleteTimer.current !== null) {
      window.clearTimeout(deleteTimer.current);
      deleteTimer.current = null;
    }
    setBusy(true);
    const ok = await onDelete();
    setBusy(false);
    if (!ok) {
      setConfirmDelete(false);
      setFormError('删除失败，请重试');
    }
  };

  const stopRowClick = (event: MouseEvent<HTMLDivElement>): void => {
    event.stopPropagation();
  };

  return (
    <div className="inline-editor" ref={rootRef} onClick={stopRowClick}>
      <div className="inline-editor-head">
        <span className="inline-editor-title">
          <Icon name="note" />
          编辑收藏
        </span>
        <button
          type="button"
          className="inline-editor-close"
          onClick={onClose}
          aria-label="收起编辑"
          title="收起编辑"
        >
          <Icon name="x" />
        </button>
      </div>

      <label className="field">
        <span className="field-label">名称</span>
        <input
          id="editTitleInput"
          className="text-input"
          type="text"
          maxLength={120}
          autoComplete="off"
          spellCheck={false}
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            if (formError) setFormError('');
          }}
          placeholder="给这个收藏起个名字"
        />
        {formError ? (
          <span className="field-error" role="alert">
            {formError}
          </span>
        ) : null}
      </label>

      <div className="field">
        <span className="field-label">链接</span>
        <div className="url-box">
          <SiteFavicon item={item} iconUrl={iconUrl} size="sm" />
          <span>{item.url}</span>
        </div>
      </div>

      <label className="field">
        <span className="field-label">
          备注 <em>悬停条目时显示</em>
        </span>
        <textarea
          id="editNoteInput"
          className="text-area"
          rows={3}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="记下为什么收藏、什么时候再看…"
        />
      </label>

      <div className="field">
        <span className="field-label">
          标签 <em>支持多个，回车添加</em>
        </span>
        <div className="tag-editor" id="tagEditor">
          {tags.map((tag) => (
            <span key={tag} className="tag-edit">
              {tag}
              <button
                type="button"
                className="x"
                onClick={() => {
                  setTags(removeTag(tags, tag));
                  setTagError('');
                }}
                aria-label={'移除标签：' + tag}
              >
                <Icon name="x" />
              </button>
            </span>
          ))}
          {suggestions.map((tag) => (
            <button
              key={tag}
              type="button"
              className="tag-edit add"
              onClick={() => handleSuggestionClick(tag)}
            >
              + {tag}
            </button>
          ))}
          <input
            ref={tagInputRef}
            id="tagInput"
            type="text"
            value={tagInput}
            onChange={(event) => {
              setTagInput(event.target.value);
              if (tagError) setTagError('');
            }}
            onKeyDown={handleTagKeyDown}
            placeholder={tags.length || suggestions.length ? '添加标签…' : '输入标签后回车'}
            aria-label="添加标签"
            autoComplete="off"
            spellCheck={false}
            maxLength={40}
          />
        </div>
        {tagError ? (
          <span className="field-error" role="alert">
            {tagError}
          </span>
        ) : (
          <p className="form-hint">点击已有标签可快速添加；输入新标签后按回车，最多 20 个标签、每个 20 个字符。</p>
        )}
      </div>

      <div className="inline-editor-actions">
        <button
          type="button"
          className={'btn-danger-link' + (confirmDelete ? ' is-confirm' : '')}
          onClick={() => void handleDeleteClick()}
          disabled={busy}
          data-action="delete-item"
        >
          {confirmDelete ? '再点一次确认删除' : '删除收藏'}
        </button>
        <div className="spacer" />
        <button
          type="button"
          className="btn-ghost"
          onClick={onClose}
          disabled={busy}
          data-action="close-inline-edit"
        >
          取消
        </button>
        <button
          type="button"
          className="btn-primary"
          onClick={() => void handleSave()}
          disabled={busy}
          data-action="save-edit"
        >
          {busy ? '保存中…' : '保存'}
        </button>
      </div>
    </div>
  );
}
