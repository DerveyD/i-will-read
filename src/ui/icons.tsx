import type { ReactElement } from 'react';

export type IconName =
  | 'search'
  | 'x'
  | 'settings'
  | 'folder'
  | 'archive'
  | 'note'
  | 'grip'
  | 'more'
  | 'check'
  | 'pin'
  | 'lock'
  | 'arrow-up-right'
  | 'chevron-down'
  | 'trash'
  | 'copy'
  | 'play'
  | 'reload'
  | 'plus'
  | 'info';

export function Icon({ name, className }: { name: IconName; className?: string }): ReactElement {
  return (
    <svg className={'ic' + (className ? ' ' + className : '')} aria-hidden="true" focusable="false">
      <use href={'#i-' + name} />
    </svg>
  );
}

/** Inline SVG sprite so the side panel never needs remote assets. */
export function IconSprite(): ReactElement {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="sprite" aria-hidden="true" focusable="false">
      <symbol id="i-search" viewBox="0 0 24 24">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.6-3.6" />
      </symbol>
      <symbol id="i-x" viewBox="0 0 24 24">
        <path d="M6 6l12 12M18 6 6 18" />
      </symbol>
      <symbol id="i-settings" viewBox="0 0 24 24">
        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
        <circle cx="12" cy="12" r="3" />
      </symbol>
      <symbol id="i-folder" viewBox="0 0 24 24">
        <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v7a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5z" />
      </symbol>
      <symbol id="i-archive" viewBox="0 0 24 24">
        <rect x="3.5" y="4" width="17" height="5" rx="1.5" />
        <path d="M5.5 9v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V9" />
        <path d="M10 13h4" />
      </symbol>
      <symbol id="i-note" viewBox="0 0 24 24">
        <path d="M5.5 4h13v11.5l-4 4h-9z" />
        <path d="M14.5 19.5v-4h4" />
        <path d="M9 9h6M9 12.5h4" />
      </symbol>
      <symbol id="i-grip" viewBox="0 0 24 24">
        <circle cx="9" cy="6" r="1.4" fill="currentColor" stroke="none" />
        <circle cx="15" cy="6" r="1.4" fill="currentColor" stroke="none" />
        <circle cx="9" cy="12" r="1.4" fill="currentColor" stroke="none" />
        <circle cx="15" cy="12" r="1.4" fill="currentColor" stroke="none" />
        <circle cx="9" cy="18" r="1.4" fill="currentColor" stroke="none" />
        <circle cx="15" cy="18" r="1.4" fill="currentColor" stroke="none" />
      </symbol>
      <symbol id="i-more" viewBox="0 0 24 24">
        <circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none" />
        <circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none" />
        <circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none" />
      </symbol>
      <symbol id="i-check" viewBox="0 0 24 24">
        <path d="m5 12.5 4.2 4.2L19 7" />
      </symbol>
      <symbol id="i-pin" viewBox="0 0 24 24">
        <path d="M9 3h6l-.7 5.2 3.2 3.3v1.5h-4.5V19l-2 2-2-2v-6H4.5v-1.5l3.2-3.3z" />
      </symbol>
      <symbol id="i-lock" viewBox="0 0 24 24">
        <rect x="5" y="10" width="14" height="10" rx="2" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3" />
      </symbol>
      <symbol id="i-arrow-up-right" viewBox="0 0 24 24">
        <path d="M7 17 17 7M8 7h9v9" />
      </symbol>
      <symbol id="i-chevron-down" viewBox="0 0 24 24">
        <path d="m6 9 6 6 6-6" />
      </symbol>
      <symbol id="i-trash" viewBox="0 0 24 24">
        <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
      </symbol>
      <symbol id="i-copy" viewBox="0 0 24 24">
        <rect x="9" y="9" width="11" height="11" rx="2" />
        <path d="M5 15V5a2 2 0 0 1 2-2h10" />
      </symbol>
      <symbol id="i-play" viewBox="0 0 24 24">
        <path d="M8 5.2v13.6L19 12z" fill="currentColor" stroke="none" />
      </symbol>
      <symbol id="i-reload" viewBox="0 0 24 24">
        <path d="M20 11a8 8 0 1 0-.7 4.5" />
        <path d="M20 5v6h-6" />
      </symbol>
      <symbol id="i-plus" viewBox="0 0 24 24">
        <path d="M12 5v14M5 12h14" />
      </symbol>
      <symbol id="i-info" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v5" />
        <circle cx="12" cy="7.8" r="1" fill="currentColor" stroke="none" />
      </symbol>
    </svg>
  );
}
