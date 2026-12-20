import type { Layout } from './types';

export const MENU = {
  ALL: 'iwr-collect-all',
  AFTER: 'iwr-collect-after',
  BEFORE: 'iwr-collect-before',
  SEPARATOR: 'iwr-separator',
  SAVE: 'iwr-save-one'
} as const;

export type MenuId = (typeof MENU)[keyof typeof MENU];

/** Labels for the tab-strip context menu, adapted to the configured tab layout. */
export function menuTitles(layout: Layout): Record<MenuId, string> {
  const vertical = layout === 'vertical';
  return {
    [MENU.ALL]: '收纳本窗口全部页签',
    [MENU.AFTER]: vertical ? '收纳下方全部页签' : '收纳右侧全部页签',
    [MENU.BEFORE]: vertical ? '收纳上方全部页签' : '收纳左侧全部页签',
    [MENU.SEPARATOR]: '',
    [MENU.SAVE]: '收藏此页签（不关闭）'
  };
}
