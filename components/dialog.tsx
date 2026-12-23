'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FormState } from '@/lib/forms';
import { markOpened } from './dialog-notice';

/* ---------------------------------------------------------------------------
   정정 팝업

   기록을 고치는 칸은 팝업으로 띄우고, 고쳐지면 스스로 닫는다 (사용자 지시).

   ── 왜 인라인이 아닌가 ────────────────────────────────────────────────────
   줄 아래로 펼치면 뒤의 목록이 통째로 밀려 내려가 방금 보던 자리를 잃는다.
   현장 화면은 숫자판과 사유 타일이 붙어 있어 펼친 높이가 화면을 넘기도 한다.
   고치는 동안은 고칠 것 하나만 보이는 편이 낫다.

   ── 왜 스스로 닫는가 ──────────────────────────────────────────────────────
   열린 채로 두면 방금 고친 값이 그대로 남아 한 번 더 누르기 쉽다. 정정을 두 번
   하면 재고가 두 번 움직인다. 닫아 두면 다시 열어야 하고, 그때는 줄에 새 값이
   이미 적혀 있어 무슨 일이 있었는지 보인다.

   실패했을 때는 닫지 않는다. 무엇이 잘못됐는지 읽고 고쳐 다시 낼 자리가
   있어야 한다.
--------------------------------------------------------------------------- */

/* 창 안에서 Tab 이 도는 자리 */
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), '
  + 'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** 창 안에 적은 값을 한 줄로. 연 뒤 바뀌었는지 견준다 - 이름 있는 칸만 */
function written(el: HTMLElement | null): string {
  if (!el) return '';
  return Array.from(el.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    'form input[name], form select[name], form textarea[name]',
  )).filter((n) => !n.name.startsWith('$'))
    .map((n) => `${n.name}=${n instanceof HTMLInputElement && /^(checkbox|radio)$/.test(n.type) ? n.checked : n.value}`)
    .join('\n');
}

/*
 * 겹쳐 뜬 창 (증감 창 위의 입고 창). Esc 와 Tab 은 맨 위 창만 듣는다 - 아니면 Esc 한 번에 둘 다 닫힌다.
 */
const stack: symbol[] = [];

export function useDialog(...states: FormState[]) {
  const [open, setOpenRaw] = useState(false);
  const ok = states.some((s) => s.ok);

  useEffect(() => { if (ok) setOpenRaw(false); }, [ok]);

  /* 여는 순간의 결과는 «지난 것» - 창 안의 Msg 가 다시 띄우지 않는다 (U-08) */
  const setOpen = (v: boolean | ((was: boolean) => boolean)) => setOpenRaw((was) => {
    const next = typeof v === 'function' ? v(was) : v;
    if (next && !was) markOpened(states);
    return next;
  });

  return { open, setOpen };
}

export function Dialog({
  open, onClose, title, note, children, wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  note?: React.ReactNode;
  children: React.ReactNode;
  /** 숫자판처럼 넓은 것이 들어갈 때. 한 줄에 칸이 여섯이면 'xl' (수주 형명 줄) */
  wide?: boolean | 'xl';
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  const box = useRef<HTMLDivElement>(null);

  /*
   * 바깥을 누르거나 Esc 를 누르면, 적은 것이 있을 때 한 번 묻는다 (사용자 2026-12-23 · 전체 UX 점검 2).
   * 창 바깥을 스친 것만으로 적던 발주가 사라졌다. «닫기» 단추는 뜻이 분명하므로 묻지 않는다.
   * 사람이 손대기 직전의 값과 견준다 - 열리며 저절로 채워지는 칸은 적은 것이 아니다.
   */
  const [asking, setAsking] = useState(false);
  const before = useRef<string | null>(null);
  const pressed = useRef(false);
  const askBox = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) { setAsking(false); before.current = null; } }, [open]);
  const touch = () => { if (before.current === null) before.current = written(box.current); };
  const leave = () => {
    if (before.current !== null && before.current !== written(box.current)) setAsking(true);
    else onClose();
  };
  const leaveRef = useRef(leave);
  useEffect(() => { leaveRef.current = asking ? () => setAsking(false) : leave; });

  /*
   * 열리면 초점을 창으로 옮기고 Tab 은 창 안에서만 돈다. 닫히면 연 단추로 돌아간다 (전수 감사 U-07).
   * 첫 입력칸이 아니라 창 자체에 둔다 - 현장 패드에서 입력칸에 초점이 가면 화면 자판이 올라와 숫자판을 가린다.
   */
  const me = useRef(Symbol('dialog'));
  useEffect(() => {
    if (!open) return;
    const id = me.current;
    stack.push(id);
    return () => { stack.splice(stack.indexOf(id), 1); };
  }, [open]);
  useEffect(() => {
    if (!open || !mounted) return;
    const el = box.current;
    if (!el) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    el.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || stack.at(-1) !== me.current) return;
      const el = askBox.current ?? box.current;   // 되묻는 동안은 되묻는 칸 안에서만 돈다
      if (!el) return;
      const list = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.offsetParent !== null);
      if (!list.length) { e.preventDefault(); return; }
      const first = list[0], last = list[list.length - 1];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === el || !el.contains(at))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (at === last || !el.contains(at))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, mounted]);

  /*
   * 팝업이 떠 있는 동안 뒤 화면이 따라 구르지 않게 한다. 현장에서 손가락으로
   * 밀면 팝업 대신 뒤가 움직여 어디를 보고 있는지 잃는다.
   */
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [open]);

  /* Esc 로도 닫힌다. 팝업에 갇히는 화면을 만들지 않는다 */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && stack.at(-1) === me.current) leaveRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  /*
   * 본문 밖(body)에 그린다.
   *
   * 처음에는 부른 자리에 그대로 그렸는데, 인쇄 이력의 회수 단추가 표의 sticky
   * 칸 안에 있어서 팝업이 머리글 아래로 깔렸다 (사용자 확인). 표 · sticky ·
   * overflow 안에서 부르면 어디서 어떻게 가려질지 부르는 쪽이 알 수 없다.
   * body 로 옮기면 부르는 자리와 무관하게 늘 맨 위에 뜬다.
   *
   * 서버에서는 document 가 없으므로 붙은 뒤에만 그린다.
   */
  if (!open || !mounted) return null;

  /* 바깥에서 누르기 시작해 바깥에서 뗀 것만 센다. 칸의 글자를 끌어 고르다 밖에서 떼면 닫히던 것을 막는다 */
  const press = (e: React.PointerEvent) => { pressed.current = e.target === e.currentTarget; };
  const outside = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget && pressed.current) leave();
  };

  return createPortal(
    <div
      onPointerDown={press}
      onClick={outside}
      className="qd-dialog-backdrop fixed inset-0 z-[60] overflow-y-auto"
    >
      {/*
        * 짧으면 화면 가운데, 길면 위에서부터 흐른다. items-center 만 주면 긴
        * 팝업의 위쪽이 화면 밖으로 잘려 닫기 단추에 닿지 못한다.
        */}
      <div className="flex min-h-full items-center justify-center p-4"
           onPointerDown={(e) => { press(e); e.stopPropagation(); }} onClick={outside}>
        {/* 면 · 머리 · 몸은 정본 대화상자(.qd-dialog-*)다. 층(z)은 이 시스템 사다리를 지킨다 -
            자리 비움 잠금(100)이 대화상자 위에 서야 한다 */}
        <div role="dialog" aria-modal="true" aria-label={title} ref={box} tabIndex={-1}
             onPointerDownCapture={touch} onKeyDownCapture={touch}
             onFocusCapture={(e) => { if (e.target !== box.current) touch(); }}
             className={`qd-dialog-content w-full outline-none${wide === 'xl' ? ' qd-dialog-content--xl' : wide ? ' qd-dialog-content--wide' : ''}`}>
          <header className="qd-dialog-header">
            <div className="min-w-0">
              <h2 className="qd-dialog-title">{title}</h2>
              {note && <p className="qd-dialog-description mt-1">{note}</p>}
            </div>
            {/* 머리의 닫기는 보조 동작이라 상자가 아니라 글귀다. 주 단추만 상자로 선다 */}
            <button type="button" onClick={onClose} className="qd-dialog-close ml-auto">
              닫기
            </button>
          </header>
          <div className="qd-dialog-body">{children}</div>
        </div>
      </div>
      {asking && (
        <div className="qd-dialog-backdrop fixed inset-0 z-[61] flex items-center justify-center p-4">
          <div role="alertdialog" ref={askBox} aria-modal="true" aria-label="적은 내용을 버리고 닫을까요?"
               className="qd-dialog-content w-full max-w-sm">
            <div className="qd-dialog-body">
              <p className="text-base font-semibold text-ink">적은 내용을 버리고 닫을까요?</p>
              <p className="mt-1.5 text-sm text-muted">아직 저장하지 않았습니다.</p>
              <div className="mt-5 flex gap-2">
                <button type="button" autoFocus
                        onClick={() => { setAsking(false); box.current?.focus({ preventScroll: true }); }} className="btn-primary">계속 적기</button>
                <button type="button" onClick={onClose} className="btn-danger">버리고 닫기</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
