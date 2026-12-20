import type { CSSProperties } from 'react';
import { domainOf } from '../core/url';

const TAG_PALETTE = [
  { bg: '#e8f0fb', ink: '#3e5f99' },
  { bg: '#f6ebdf', ink: '#845a2a' },
  { bg: '#eaeaf7', ink: '#4f53a0' },
  { bg: '#e9f2e3', ink: '#476b34' },
  { bg: '#f7e9ee', ink: '#8b4660' },
  { bg: '#e4f2f1', ink: '#2f6b67' }
];

const FAVICON_PALETTE = ['#2f6f5b', '#b4623c', '#4d5fa6', '#8a5a94', '#2f7d8c', '#a45a5a', '#51683b', '#7a5b3a'];

export function tagStyle(tag: string): CSSProperties {
  let sum = 0;
  for (let i = 0; i < tag.length; i++) sum = (sum + tag.charCodeAt(i) * (i + 3)) % 9973;
  const palette = TAG_PALETTE[sum % TAG_PALETTE.length];
  return { '--tag-bg': palette.bg, '--tag-ink': palette.ink } as CSSProperties;
}

export function faviconColor(seed: string): string {
  let sum = 0;
  const text = String(seed || '');
  for (let i = 0; i < text.length; i++) sum = (sum + text.charCodeAt(i) * (i + 1)) % 9973;
  return FAVICON_PALETTE[sum % FAVICON_PALETTE.length];
}

export function firstChar(text: string): string {
  const chars = Array.from(String(text ?? '').trim());
  return chars.length ? chars[0] : '·';
}

export function faviconSeed(url: string, title: string): string {
  return domainOf(url) || title || url;
}

export function formatError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

export function formatRelativeTime(timestamp: number | null): string {
  if (!timestamp) return '';
  const diff = Math.max(0, Date.now() - timestamp);
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return Math.floor(diff / 60_000) + ' 分钟前';
  if (diff < 86_400_000) return Math.floor(diff / 3_600_000) + ' 小时前';
  const date = new Date(timestamp);
  return (date.getMonth() + 1) + ' 月 ' + date.getDate() + ' 日';
}

export function isFreshItem(createdAt: number, now = Date.now()): boolean {
  return now - createdAt >= 0 && now - createdAt < 15 * 60_000;
}
