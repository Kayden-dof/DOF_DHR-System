'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/* ---------------------------------------------------------------------------
   안내 아이콘 (사용자 2026-12-04 «아래에 적힌 설명들은 모두 글귀 옆에
   information icon 으로 만든 후에 그 안에 넣는 작업»)

   칸 아래에 설명을 줄글로 깔면 설명 길이에 따라 옆 칸과 높이가 어긋난다.
   이름표 옆에 (i) 하나만 두고, 마우스를 올리거나 초점을 주면 설명이 뜬다.
   패드에서는 누르면 뜨고, 다시 누르거나 밖을 누르면 닫힌다 (change-note.tsx 와 같은 손놀림).

   판은 body 에 띄운다. 판 · 가로 스크롤 안에서 불러도 잘리지 않게.

   ⚠️ <label> 안에 넣지 않는다. 단추는 이름표가 가리킬 수 있는 칸이라 이름표 안에
      두면 HTML 이 어긋나고, 칸의 이름에 이 단추 이름이 섞인다. 이름표 옆 자리에 둔다.
--------------------------------------------------------------------------- */

export function InfoTip({ label, children, className = '' }: {
  /** 무엇의 설명인지. 낭독기에 «{label} 설명» 으로 읽힌다 */
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [at, setAt] = useState<{ top: number; left: number; width: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const place = useCallback(() => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(320, window.innerWidth - 24);
    setAt({ top: r.bottom + 6, left: Math.max(12, Math.min(r.left - 8, window.innerWidth - width - 12)), width });
  }, []);

  const show = () => { if (timer.current) clearTimeout(timer.current); place(); setOpen(true); };
  const hideSoon = () => {
    if (pinned) return;
    timer.current = setTimeout(() => setOpen(false), 150);
  };
  const close = () => { setOpen(false); setPinned(false); };

  /* 눌러서 연 판은 밖을 누르거나 Esc 로 닫는다. 구르면 자리를 다시 잡는다 */
  useEffect(() => {
    if (!open) return;
    const shut = () => { setOpen(false); setPinned(false); };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (btn.current?.contains(t) || panel.current?.contains(t)) return;
      shut();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') shut(); };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, place]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={`${label} 설명`}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onMouseEnter={show}
        onMouseLeave={hideSoon}
        onFocus={show}
        onBlur={hideSoon}
        onClick={() => { if (pinned) close(); else { setPinned(true); show(); } }}
        className={`info-tip relative inline-flex size-5 shrink-0 cursor-help items-center justify-center rounded-full text-faint transition-colors before:absolute before:-inset-2 hover:text-muted focus-visible:outline-2 focus-visible:outline-brand aria-expanded:text-brand${className ? ` ${className}` : ''}`}
      >
        <svg viewBox="0 0 16 16" aria-hidden className="size-4">
          <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path d="M8 7.3v3.7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="8" cy="5" r="0.95" fill="currentColor" />
        </svg>
      </button>
      {open && at && createPortal(
        <div
          ref={panel}
          id={id}
          role="tooltip"
          onMouseEnter={show}
          onMouseLeave={hideSoon}
          className="qd-popover fixed z-[70] text-sm leading-relaxed text-ink"
          style={{ top: at.top, left: at.left, width: at.width }}
        >
          {children}
        </div>,
        document.body,
      )}
    </>
  );
}

/* ---------------------------------------------------------------------------
   칸 · 판에 딸리지 않은 설명 줄글 (사용자 2026-12-15 «주저리주저리 쓰인 설명 i 마크 만들어서 그 안에»)

   이름표나 판 이름 옆에 붙일 자리가 없는 설명(양식 아래 · 표 위 한 단락)은 이것으로
   접는다. (i) 와 짧은 이름 «설명» 만 한 줄로 남고, 누르거나 올리면 본문이 뜬다.
   현장 패드(touch)는 누름 자리를 키운다.

   접지 않는 것은 12-04 와 같다: 되돌릴 수 없음 · 종이에 찍힘 같은 경고, 셈한 값,
   «채웠습니다» 안내, 단추 바로 앞 안내, 확인 창 본문, 빈 상태 · 오류.
--------------------------------------------------------------------------- */
export function InfoLine({ label = '설명', touch = false, className = '', children }: {
  label?: string; touch?: boolean; className?: string; children: React.ReactNode;
}) {
  return (
    <div className={`flex items-center gap-1 text-xs text-faint ${className}`.trim()}>
      <InfoTip label={label} className={touch ? 'size-9' : ''}>{children}</InfoTip>
      <span aria-hidden>{label}</span>
    </div>
  );
}
