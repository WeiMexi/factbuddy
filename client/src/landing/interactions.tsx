import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

export type LayoutMode = 'focus' | 'dual' | 'triple';
export const layoutModes: [LayoutMode, string][] = [['focus', '专注读稿'], ['dual', '双栏排雷'], ['triple', '三栏追问']];
export const layoutCopy: Record<LayoutMode, { label: string; caption: string }> = {
  focus: { label: '专注读稿模式', caption: '一键收起左栏，暖石桌面托起居中审阅稿，零干扰通读全文。' },
  dual: { label: '双栏排雷模式', caption: '左栏呈现大字裁决与单焦点手风琴，中间稳居纸面审阅原稿，双向高亮定位。' },
  triple: { label: '三栏追问模式', caption: '按需滑出右侧问搭子对话框，结合当前稿件深挖细节，实用结论一键归档左栏。' },
};
export const scanKey = 'factbuddy:scan';

export function Capsules<Key extends string>({ items, active, onChange, label }: {
  items: [Key, string][]; active: Key; onChange: (value: Key) => void; label: string;
}) {
  const group = useRef<HTMLDivElement>(null);
  const indicator = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = group.current;
    if (!element) return;
    function measure() {
      const selected = element?.querySelector<HTMLButtonElement>('button.is-active');
      const track = indicator.current;
      if (selected && track) {
        track.style.width = selected.offsetWidth + 'px';
        track.style.transform = 'translateX(' + (selected.offsetLeft - 4) + 'px)';
      }
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [active]);
  return <div className="capsule-switcher" role="tablist" ref={group} aria-label={label}>
    <div className="capsule-indicator" aria-hidden="true" ref={indicator}/>
    {items.map(([key, name], index) => <button type="button" key={key} role="tab" aria-selected={key === active} tabIndex={key === active ? 0 : -1}
      className={'capsule-btn' + (key === active ? ' is-active' : '')} onClick={() => onChange(key)}
      onKeyDown={event => {
        const offset = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : offset ? (index + offset + items.length) % items.length : index;
        if (next === index) return;
        event.preventDefault();
        onChange(items[next][0]);
        group.current?.querySelectorAll('button')[next]?.focus();
      }}>{name}</button>)}
  </div>;
}

export function useArchiveDemo() {
  const tile = useRef<HTMLElement>(null);
  const timers = useRef<number[]>([]);
  const playing = useRef(false);
  const [phase, setPhase] = useState<'ready' | 'flying' | 'landing' | 'docked'>('ready');
  function play() {
    if (playing.current) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) { setPhase('docked'); return; }
    playing.current = true;
    setPhase('flying');
    timers.current = [
      window.setTimeout(() => setPhase('landing'), 560),
      window.setTimeout(() => { setPhase('docked'); playing.current = false; }, 760),
    ];
  }
  useEffect(() => {
    const node = tile.current;
    if (!node) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { play(); observer.disconnect(); }
    }, { threshold: 0.5 });
    observer.observe(node);
    return () => { observer.disconnect(); timers.current.forEach(clearTimeout); playing.current = false; };
  }, []);
  return { tile, phase, play };
}

export function usePlayground() {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  function launch() {
    if (!text.trim()) { field.current?.focus(); return; }
    const scan = { rawText: text };
    try { sessionStorage.setItem(scanKey, JSON.stringify(scan)); } catch { /* Router state still carries the draft. */ }
    navigate('/app', { state: { scan } });
  }
  return { text, setText, field, launch };
}
