import { useLayoutEffect, useState, type ReactElement, type RefObject } from 'react';
import type { Item } from '../../core/types';
import { Icon } from '../../ui/icons';

interface NoteCardProps {
  item: Item;
  anchorRect: DOMRect;
  onEdit: (item: Item) => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  cardRef: RefObject<HTMLDivElement>;
}

interface Position {
  left: number;
  top: number;
}

/**
 * Floating note preview rendered inside the side panel viewport. It prefers
 * the space just below the hovered row, flips above when needed, and clamps to
 * the panel edges. Position is measured before paint to avoid flicker.
 */
export function NoteCard({ item, anchorRect, onEdit, onMouseEnter, onMouseLeave, cardRef }: NoteCardProps): ReactElement {
  const [position, setPosition] = useState<Position | null>(null);

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const margin = 10;
    const left = Math.min(
      Math.max(margin, anchorRect.left + 6),
      Math.max(margin, viewportWidth - width - margin)
    );
    let top = anchorRect.bottom + 6;
    if (top + height > viewportHeight - margin) {
      top = anchorRect.top - height - 6;
    }
    top = Math.min(Math.max(margin, top), Math.max(margin, viewportHeight - height - margin));
    setPosition({ left, top });
  }, [anchorRect, cardRef, item.id, item.note]);

  return (
    <div
      ref={cardRef}
      className="note-card"
      role="tooltip"
      style={{
        left: position ? position.left : 0,
        top: position ? position.top : 0,
        visibility: position ? 'visible' : 'hidden'
      }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div className="note-head">
        <span className="note-title">
          <Icon name="note" />
          备注
        </span>
        <button type="button" className="note-edit" onClick={() => onEdit(item)}>
          编辑
        </button>
      </div>
      <div className="note-body">{item.note}</div>
    </div>
  );
}
