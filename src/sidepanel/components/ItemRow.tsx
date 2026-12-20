import type { DragEvent, KeyboardEvent, MouseEvent, ReactElement, ReactNode } from 'react';
import type { Item } from '../../core/types';
import { displayUrl } from '../../core/url';
import { Icon } from '../../ui/icons';
import { isFreshItem, tagStyle } from '../utils';
import { SiteFavicon } from './SiteFavicon';

interface ItemRowProps {
  item: Item;
  iconUrl?: string;
  isOpen: boolean;
  canDrag: boolean;
  selecting: boolean;
  selected: boolean;
  editing: boolean;
  editor?: ReactNode;
  isDragging: boolean;
  dropEdge: 'before' | 'after' | null;
  deleteConfirming: boolean;
  onOpen: (item: Item) => void;
  onEdit: (item: Item) => void;
  onToggleSelect: (item: Item) => void;
  onDelete: (item: Item) => void;
  onHoverStart: (item: Item, row: HTMLElement) => void;
  onHoverEnd: () => void;
  onDragStart: (event: DragEvent<HTMLButtonElement>, item: Item) => void;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLElement>, item: Item) => void;
  onDrop: (event: DragEvent<HTMLElement>, item: Item) => void;
  onGripKeyDown: (event: KeyboardEvent<HTMLButtonElement>, item: Item) => void;
}

export function ItemRow({
  item,
  iconUrl,
  isOpen,
  canDrag,
  selecting,
  selected,
  editing,
  editor,
  isDragging,
  dropEdge,
  deleteConfirming,
  onOpen,
  onEdit,
  onToggleSelect,
  onDelete,
  onHoverStart,
  onHoverEnd,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  onGripKeyDown
}: ItemRowProps): ReactElement {
  const classes = ['item'];
  if (selecting) classes.push('is-selecting');
  if (selected) classes.push('is-selected');
  if (editing) classes.push('is-editing');
  if (isDragging) classes.push('dragging');
  if (dropEdge) classes.push(dropEdge === 'before' ? 'drop-before' : 'drop-after');

  const openTitle = isOpen
    ? '跳转到已打开的页签：' + item.title
    : '打开网页：' + item.title;
  const gripTitle = canDrag
    ? '按住拖动排序；Alt + ↑/↓ 也可以移动'
    : '清除搜索和标签筛选后可拖动排序';
  const deleteLabel = deleteConfirming
    ? '再点一次确认删除：' + item.title
    : '删除收藏：' + item.title;

  const handleOpenClick = (event: MouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    onOpen(item);
  };

  const handleArticleClick = (event: MouseEvent<HTMLElement>): void => {
    const target = event.target as HTMLElement;
    if (target.closest('.inline-editor')) return;
    if (selecting) {
      if (!target.closest('button')) onToggleSelect(item);
      return;
    }
    if (target.closest('button')) return;
    // Clicking anywhere on the card (outside its action buttons) expands or
    // collapses the inline editor.
    onEdit(item);
  };

  return (
    <article
      className={classes.join(' ')}
      role="listitem"
      data-id={item.id}
      onClick={handleArticleClick}
      onMouseEnter={(event) => onHoverStart(item, event.currentTarget)}
      onMouseLeave={onHoverEnd}
      onDragOver={(event) => onDragOver(event, item)}
      onDrop={(event) => onDrop(event, item)}
    >
      <div className="item-row">
      {selecting ? (
        <span className="select-slot">
          <button
            type="button"
            className={'select-check' + (selected ? ' is-checked' : '')}
            role="checkbox"
            aria-checked={selected}
            aria-label={(selected ? '取消选择：' : '选择：') + item.title}
            onClick={(event) => {
              event.stopPropagation();
              onToggleSelect(item);
            }}
          >
            {selected ? <Icon name="check" /> : null}
          </button>
        </span>
      ) : (
        <button
          type="button"
          className="open-btn"
          onClick={handleOpenClick}
          aria-label={openTitle}
          title={openTitle}
        >
          <SiteFavicon item={item} iconUrl={iconUrl} isOpen={isOpen} />
          <span className="open-overlay" aria-hidden="true">
            <Icon name="arrow-up-right" />
          </span>
        </button>
      )}

      <div className="item-main">
        <div className="item-title-row">
          <span className="item-title" title={item.title}>
            {item.title}
          </span>
          {isFreshItem(item.createdAt) && <span className="fresh-badge">新收纳</span>}
        </div>
        <span className="item-url" title={item.url}>
          {displayUrl(item.url)}
        </span>
        <div className="item-meta">
          {item.tags.map((tag) => (
            <span key={tag} className="mini-tag" style={tagStyle(tag)}>
              {tag}
            </span>
          ))}
          {item.note ? (
            selecting ? (
              <span className="note-badge note-badge--static">
                <Icon name="note" />
                备注
              </span>
            ) : (
              <button
                type="button"
                className="note-badge"
                onClick={(event) => {
                  event.stopPropagation();
                  onEdit(item);
                }}
                aria-label="查看并编辑备注"
                title="悬停查看备注，点击编辑"
              >
                <Icon name="note" />
                备注
              </button>
            )
          ) : null}
        </div>
      </div>

      {!selecting ? (
        <div className="item-tools">
          <button
            type="button"
            className="tool-btn"
            onClick={() => onEdit(item)}
            aria-label="编辑收藏"
            title="编辑名称、标签与备注"
          >
            <Icon name="more" />
          </button>
          <button
            type="button"
            className={'tool-btn tool-delete' + (deleteConfirming ? ' is-confirm' : '')}
            onClick={(event) => {
              event.stopPropagation();
              onDelete(item);
            }}
            aria-label={deleteLabel}
            title={deleteLabel}
          >
            <Icon name="trash" />
          </button>
          <button
            type="button"
            className={'tool-btn item-grip' + (canDrag ? '' : ' is-disabled')}
            draggable={canDrag}
            aria-label="拖动排序"
            aria-disabled={canDrag ? 'false' : 'true'}
            title={gripTitle}
            onDragStart={(event) => onDragStart(event, item)}
            onDragEnd={onDragEnd}
            onKeyDown={(event) => onGripKeyDown(event, item)}
          >
            <Icon name="grip" />
          </button>
        </div>
      ) : null}
      </div>
      {editing && editor ? editor : null}
    </article>
  );
}
