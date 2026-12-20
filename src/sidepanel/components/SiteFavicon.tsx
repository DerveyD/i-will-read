import type { CSSProperties, ReactElement } from 'react';
import type { Item } from '../../core/types';
import { faviconColor, faviconSeed, firstChar } from '../utils';

interface SiteFaviconProps {
  item: Pick<Item, 'url' | 'title'>;
  iconUrl?: string;
  size?: 'md' | 'sm';
  isOpen?: boolean;
}

export function SiteFavicon({ item, iconUrl, size = 'md', isOpen = false }: SiteFaviconProps): ReactElement {
  const sizeClass = size === 'sm' ? ' favicon--sm' : '';
  const openClass = isOpen ? ' is-open' : '';
  if (iconUrl) {
    return (
      <span className={'favicon favicon--img' + sizeClass + openClass}>
        <img src={iconUrl} alt="" draggable={false} />
      </span>
    );
  }
  return (
    <span
      className={'favicon' + sizeClass + openClass}
      style={{ '--fav-bg': faviconColor(faviconSeed(item.url, item.title)) } as CSSProperties}
      aria-hidden="true"
    >
      {firstChar(item.title)}
    </span>
  );
}
