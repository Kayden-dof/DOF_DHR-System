'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { findData, type FindHit } from '@/app/find-actions';

/* ---------------------------------------------------------------------------
   통합 찾기 (Ctrl K) - 사용자 2026-12-21 «Maison 의 UX 요소를 가져오라»

   전에는 «제조번호 찾기» 한 가지였다 (사용자 2026-11-25 · 결과는 추적 보고서 A4 한 장). 이제
   한 칸에 적은 글로 세 가지를 한꺼번에 찾는다.
     1. 메뉴  - 이 사람이 여는 화면 이름 (생산 › 일정 …). 화면에서 바로 거른다
     2. 자료  - 배치 · 지시 · 로트 · 요청 · 발주 · 수주 · 품목 · 설비 번호와 이름 (app/find-actions.ts)
     3. 제조번호 추적 보고서 - 적은 글 그대로 /print/trace?sn=… (전의 기능, 늘 맨 아래에 남긴다)
   ↑↓ 로 고르고 Enter 로 연다. 고른 것이 없으면 Enter 는 맨 위 줄을 연다.

   ── 단축키만 두지 않는다 ──────────────────────────────────────────────────
   단축키만 있는 기능은 아는 사람에게만 있는 기능이다. 머리줄에 단추를 두고 그 옆에 단축키를
   적어 둔다 (전과 같다).

   ── 왜 body 로 옮겨 그리는가 ──────────────────────────────────────────────
   이 단추는 머리줄 안에 있고 머리줄에는 backdrop-blur 가 걸릴 수 있다. backdrop-filter 는 fixed
   자손의 기준 상자를 자기 자신으로 만들어 베일이 잘린다 (사용자 지적 2026-09-01). body 로 옮겨 그린다.
--------------------------------------------------------------------------- */

export interface FindScreen { path: string; label: string; group: string }

type Row =
  | { type: 'menu'; key: string; title: string; sub: string; href: string }
  | { type: 'data'; key: string; title: string; sub: string; href: string; kind: string }
  | { type: 'trace'; key: string; title: string; sub: string; href: string };

/* 빈칸 · 가운뎃점 · 꺾쇠를 걷어 낸 소문자. «생산일정» 도 «생산 › 일정» 에 맞는다 */
const norm = (s: string) => s.toLowerCase().replace(/[\s·›>/,()\-]/g, '');

export default function FindUnit({ screens = [] }: { screens?: FindScreen[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<FindHit[]>([]);
  const [asked, setAsked] = useState('');
  const [sel, setSel] = useState(0);
  const [pending, start] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const router = useRouter();

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        /* 틀이 이 찾기를 둘 둔다 (넓은 화면 머리 · 좁은 화면 머리 줄). 둘이 같이 열리지 않게
           보이는 단추 쪽 하나만 연다 - 둘 다 숨었으면(폰) 첫째 */
        const all = Array.from(document.querySelectorAll<HTMLElement>('[data-find-trigger]'));
        const mine = all.find((el) => el.offsetParent !== null) ?? all[0];
        if (mine && mine !== btnRef.current) return;
        e.preventDefault();
        setOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape') setOpen(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* 열리면 바로 칠 수 있어야 한다. 닫으면 적은 것을 비운다 */
  useEffect(() => {
    if (open) inputRef.current?.focus();
    else { setQ(''); setHits([]); setAsked(''); setSel(0); }
  }, [open]);

  /* 자료는 치기를 멈추고 0.25초 뒤에 묻는다. 늦게 온 답이 새 글을 덮지 않게 물은 글을 함께 둔다 */
  useEffect(() => {
    const v = q.trim();
    if (v.length < 2) { setHits([]); setAsked(''); return; }
    const t = setTimeout(() => {
      start(async () => {
        const r = await findData(v).catch(() => ({ hits: [] as FindHit[] }));
        setHits(r.hits);
        setAsked(v);
      });
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const rows = useMemo<Row[]>(() => {
    const v = q.trim();
    const n = norm(v);
    const menus = (n
      ? screens.filter((s) => norm(`${s.group}${s.label}`).includes(n) || norm(s.label).includes(n) || s.path.includes(v))
      : screens
    ).slice(0, n ? 8 : 12).map((s): Row => ({
      type: 'menu', key: 'm' + s.path, title: s.label === s.group ? s.label : `${s.group} › ${s.label}`,
      sub: s.path, href: s.path,
    }));
    const data = (asked === v ? hits : []).map((h, i): Row => ({
      type: 'data', key: `d${i}${h.href}`, title: h.title, sub: h.sub, href: h.href, kind: h.kind,
    }));
    const trace: Row[] = v ? [{
      type: 'trace', key: 't', title: `«${v}» 제조번호 추적 보고서`,
      sub: '라벨의 제조번호 · 배치번호로 A4 한 장', href: `/print/trace?sn=${encodeURIComponent(v)}`,
    }] : [];
    /* 번호처럼 생긴 글(숫자가 섞임)이면 자료를 메뉴보다 위에 */
    return /\d/.test(v) ? [...data, ...menus, ...trace] : [...menus, ...data, ...trace];
  }, [q, screens, hits, asked]);

  useEffect(() => { setSel(0); }, [q, asked]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  function go(r: Row | undefined) {
    if (!r) return;
    setOpen(false);
    router.push(r.href);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((i) => Math.min(rows.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(rows[sel]); }
  }

  const menuCount = rows.filter((r) => r.type === 'menu').length;
  const dataCount = rows.filter((r) => r.type === 'data').length;

  /* 갈래 이름은 그 갈래의 첫 줄 위에만 */
  const groupOf = (r: Row) => (r.type === 'menu' ? '메뉴' : r.type === 'data' ? r.kind : '추적');

  return (
    <>
      <button
        ref={btnRef}
        data-find-trigger=""
        type="button"
        onClick={() => setOpen(true)}
        aria-label="찾기 (메뉴 · 번호 · 제조번호)"
        className="btn-ghost hidden items-center gap-2 sm:flex"
      >
        찾기
        <kbd className="rounded-md border border-line bg-canvas px-1.5 py-0.5 font-mono
                        text-xs leading-none text-muted">Ctrl K</kbd>
      </button>

      {open && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label="찾기"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
          className="fixed inset-0 z-[80] flex items-start justify-center bg-ink/25 px-5 pt-[14vh]"
        >
          <div className="w-full max-w-xl border border-line bg-surface shadow-[var(--sh-3)]">
            <div className="flex items-center gap-2 border-b border-line px-4 py-3">
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={onKeyDown}
                autoComplete="off"
                role="combobox"
                aria-expanded="true"
                aria-controls="find-list"
                aria-activedescendant={rows[sel] ? `find-${sel}` : undefined}
                aria-label="찾을 말 (메뉴 이름 · 배치 · 로트 · 발주 · 수주 · 요청 번호 · 제조번호)"
                placeholder="메뉴 이름이나 번호 (B261217 · SR-2612 · 일정 …)"
                className="input flex-1 border-0 px-0 text-base shadow-none focus:ring-0"
              />
              <kbd className="font-mono text-xs text-faint">Esc</kbd>
            </div>

            <ul id="find-list" ref={listRef} role="listbox" aria-label="찾은 것"
                className="max-h-[52vh] overflow-y-auto py-1">
              {rows.length === 0 && (
                <li className="px-4 py-6 text-center text-sm text-muted">맞는 메뉴가 없습니다.</li>
              )}
              {rows.map((r, i) => {
                const g = groupOf(r);
                const first = i === 0 || groupOf(rows[i - 1]) !== g;
                return (
                  <li key={r.key} role="presentation">
                    {first && (
                      <div className="px-4 pb-1 pt-3 text-xs font-semibold text-faint" aria-hidden>{g}</div>
                    )}
                    <a
                      id={`find-${i}`}
                      data-i={i}
                      role="option"
                      aria-selected={i === sel}
                      href={r.href}
                      onMouseEnter={() => setSel(i)}
                      onClick={(e) => { e.preventDefault(); go(r); }}
                      className={`flex items-baseline gap-3 px-4 py-2 text-sm ${
                        i === sel ? 'bg-surface-sub text-ink' : 'text-body'}`}
                      style={i === sel ? { boxShadow: 'inset 2px 0 0 var(--color-ink)' } : undefined}
                    >
                      <span className={`min-w-0 truncate ${r.type === 'data' ? 'font-mono font-semibold' : ''}`}>{r.title}</span>
                      <span className="min-w-0 flex-1 truncate text-xs text-muted">{r.sub}</span>
                      {i === sel && <span className="shrink-0 text-xs text-faint" aria-hidden>↵</span>}
                    </a>
                  </li>
                );
              })}
            </ul>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-4 py-2 text-xs text-faint">
              <span>↑↓ 이동</span>
              <span>Enter 열기</span>
              <span>Ctrl K · Esc 닫기</span>
              <span className="ml-auto tnum" aria-live="polite">
                {pending ? '찾는 중…' : `메뉴 ${menuCount} · 자료 ${dataCount}`}
              </span>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
