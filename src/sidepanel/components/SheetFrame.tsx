import { useEffect, useRef, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Icon } from '../../ui/icons';

/**
 * Move focus into a dialog/sheet and keep Tab cycling inside it while open.
 * Escape handling stays with the parent because sheets and dialogs close
 * through different state transitions.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, initialSelector: string): void {
  useEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    const focusable = (): HTMLElement[] =>
      Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);

    const target =
      panel.querySelector<HTMLElement>(initialSelector) ?? focusable()[0] ?? panel;
    target.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) {
        event.preventDefault();
        panel.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !panel.contains(active)) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (active === last || !panel.contains(active)) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    panel.addEventListener('keydown', onKeyDown);
    return () => panel.removeEventListener('keydown', onKeyDown);
  }, [ref, initialSelector]);
}

interface SheetFrameProps {
  title: string;
  subtitle: string;
  tall?: boolean;
  onClose: () => void;
  footer: ReactNode;
  children: ReactNode;
  initialFocusSelector?: string;
}

export function SheetFrame({
  title,
  subtitle,
  tall = false,
  onClose,
  footer,
  children,
  initialFocusSelector = '.sheet-close'
}: SheetFrameProps): ReactElement {
  const panelRef = useRef<HTMLElement>(null);
  useFocusTrap(panelRef, initialFocusSelector);

  return (
    <div className="sheet-layer">
      <div className="sheet-scrim" onClick={onClose} aria-hidden="true" />
      <section
        ref={panelRef}
        className={'sheet-panel' + (tall ? ' tall' : '')}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sheetTitle"
        tabIndex={-1}
      >
        <div className="sheet-head">
          <div>
            <h2 id="sheetTitle">{title}</h2>
            <p className="sheet-sub">{subtitle}</p>
          </div>
          <button type="button" className="sheet-close" onClick={onClose} aria-label="关闭">
            <Icon name="x" />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        <div className="sheet-foot">{footer}</div>
      </section>
    </div>
  );
}
