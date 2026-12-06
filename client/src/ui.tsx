import { useEffect, useRef, useState, type ReactNode } from 'react';
import { copyText } from './copyText';

const icons: Record<string, ReactNode> = {
  left: <><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/></>,
  plus: <path d="M12 5v14M5 12h14"/>,
  history: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  chat: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>,
  close: <path d="M18 6 6 18M6 6l12 12"/>,
  chevron: <path d="m6 9 6 6 6-6"/>,
  edit: <><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></>,
  image: <><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/></>,
  trash: <><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></>,
  send: <><path d="M22 2 11 13"/><path d="m22 2-7 20-4-9-9-4 20-7z"/></>,
  copy: <><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></>,
  check: <path d="M20 6 9 17l-5-5"/>,
};
export const num = (value: number) => String(value).padStart(2, '0');

export function Icon({ name, size = 14, className }: { name: keyof typeof icons; size?: number; className?: string }) {
  return <svg aria-hidden="true" className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{icons[name]}</svg>;
}

export function CopyControl({ value, label, className, labelClass, notify, id }: {
  value: string; label: string; className: string; labelClass?: string; notify?: (message: string) => void; id?: string;
}) {
  const [status, setStatus] = useState('');
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function copy() {
    try {
      await copyText(value);
      setStatus('已复制');
      notify?.('已复制');
    } catch {
      setStatus('复制失败');
      notify?.('复制失败，可以手动选中文字复制。');
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setStatus(''), 1300);
  }
  return <button type="button" id={id} disabled={!value} className={className + (status === '已复制' ? ' is-copied' : '')} onClick={() => void copy()}>
    <span className="copy-stack"><Icon name="copy" size={13} className="ic-copy"/><Icon name="check" size={13} className="ic-check"/></span>
    <span className={labelClass} aria-live="polite">{status || label}</span>
  </button>;
}
