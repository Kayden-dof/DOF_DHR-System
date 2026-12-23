'use client';

import { useEffect } from 'react';

/* ---------------------------------------------------------------------------
   긴 표 - 머리 고정과 열 정렬 (사용자 2026-12-23 · 전체 UX 점검 8)

   표 백여 개를 하나하나 고치지 않고 관리 화면 틀에서 한 번 건다 (components/phone-cards.tsx 와 같은 방식).

     머리 고정   옆으로 넘치지 않는 표만. 넘치는 표는 감싸개가 옆으로 굴러야 해서 화면에 붙일 수 없다.
     열 정렬     머리글을 누르면 오름 → 내림 → 처음 차례. 처음 차례는 화면이 정한 것(급한 것 먼저 등)이라
               늘 돌아갈 수 있다.

   정렬은 지금 화면에 나온 줄의 차례만 바꾼다. 자료도 주소도 건드리지 않고, 화면을 떠나면 처음 차례다.

   정렬을 걸지 않는 표
     · 줄이 넷보다 적은 표 · 적는 표(.qd-table--editable) · 칸을 합친 표(rowspan · 본문 colspan)
     · 차례 자체가 내용인 표 - 화면이 data-sort="off" 를 붙인다
--------------------------------------------------------------------------- */

const MIN_ROWS = 4;
type Way = 'ascending' | 'descending';

/** 표마다 지금 정렬과, 화면이 처음 준 줄 차례 */
const picked = new WeakMap<HTMLTableElement, { col: number; way: Way }>();
const firstOrder = new WeakMap<HTMLTableElement, HTMLTableRowElement[]>();

const headOf = (t: HTMLTableElement) => (t.tHead?.rows.length === 1 ? t.tHead.rows[0] : null);

function sortable(t: HTMLTableElement): boolean {
  if (t.dataset.sort === 'off' || t.classList.contains('qd-table--editable')) return false;
  if (!headOf(t) || t.tBodies.length !== 1 || t.tBodies[0].rows.length < MIN_ROWS) return false;
  if (t.querySelector('[rowspan], thead [colspan], tbody td[colspan]')) return false;
  return !t.closest('[role="dialog"]');
}

/* 칸의 값. 두 줄 칸은 윗줄로 본다. 날짜 · 수는 뜻대로, 나머지는 글자로 */
type Value = { n: number } | { s: string } | null;
export function cellValue(text: string): Value {
  const s = text.split('\n').map((x) => x.trim()).find(Boolean) ?? '';
  if (!s || /^[-–—]$/.test(s)) return null;
  const ymd = /^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2}))?/.exec(s);
  if (ymd) return { n: Date.UTC(+ymd[1], +ymd[2] - 1, +ymd[3], +(ymd[4] ?? 0), +(ymd[5] ?? 0)) };
  const num = /^[+\-−]?[\d,]+(?:\.\d+)?(?=$|\s|%|[가-힣a-zA-Z㎡²]{1,4}(?:$|\s))/.exec(s);
  if (num) return { n: Number(num[0].replace(/,/g, '').replace('−', '-')) };
  return { s };
}

function compare(a: Value, b: Value, sign: number): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;              // 빈 칸은 어느 쪽으로 세워도 맨 아래
  if ('n' in a && 'n' in b) return sign * (a.n - b.n);
  if ('n' in a !== 'n' in b) return 'n' in a ? -1 : 1;
  return sign * (a as { s: string }).s.localeCompare((b as { s: string }).s, 'ko', { numeric: true });
}

function arrange(t: HTMLTableElement) {
  const body = t.tBodies[0];
  if (!body) return;
  const now = Array.from(body.rows);
  const pick = picked.get(t);
  if (!pick) return;
  /* 화면이 줄을 더하거나 뺐으면 처음 차례를 그만큼만 고친다 */
  const base = (firstOrder.get(t) ?? now).filter((r) => r.parentElement === body);
  for (const r of now) if (!base.includes(r)) base.push(r);
  firstOrder.set(t, base);

  const key = new Map(base.map((r) => [r, cellValue(r.cells[pick.col]?.innerText ?? '')]));
  const sign = pick.way === 'ascending' ? 1 : -1;
  place(body, now, [...base].sort((a, b) => compare(key.get(a)!, key.get(b)!, sign)));
}

function place(body: HTMLTableSectionElement, now: HTMLTableRowElement[], next: HTMLTableRowElement[]) {
  if (next.every((r, i) => r === now[i])) return;       // 같으면 손대지 않는다 - 지켜보는 눈이 다시 돌지 않게
  body.append(...next);
}

function pick(th: HTMLTableCellElement) {
  const t = th.closest('table')!;
  const col = th.cellIndex;
  const was = picked.get(t);
  if (!was) firstOrder.set(t, Array.from(t.tBodies[0].rows));
  if (was?.col === col && was.way === 'descending') {
    picked.delete(t);
    const body = t.tBodies[0];
    const now = Array.from(body.rows);
    const base = (firstOrder.get(t) ?? now).filter((r) => r.parentElement === body);
    place(body, now, [...base, ...now.filter((r) => !base.includes(r))]);
  } else {
    picked.set(t, { col, way: was?.col === col ? 'descending' : 'ascending' });
    arrange(t);
  }
  marks(t);
}

function marks(t: HTMLTableElement) {
  const on = picked.get(t);
  for (const th of Array.from(headOf(t)?.cells ?? [])) {
    if (!th.hasAttribute('data-sortable')) continue;
    const way = on?.col === th.cellIndex ? on.way : 'none';
    if (th.getAttribute('aria-sort') !== way) th.setAttribute('aria-sort', way);
  }
}

function dress() {
  document.querySelectorAll<HTMLTableElement>('#main table.qd-table').forEach((t) => {
    const box = t.closest<HTMLElement>('.qd-table-scroll');
    if (box) {
      const fit = window.innerWidth >= 1024 && t.scrollWidth <= box.clientWidth + 1 && !t.closest('[role="dialog"]');
      if (fit !== box.hasAttribute('data-fit')) box.toggleAttribute('data-fit', fit);
    }
    const can = sortable(t);
    for (const th of Array.from(headOf(t)?.cells ?? [])) {
      const use = can && !!th.textContent?.trim();
      if (use === th.hasAttribute('data-sortable')) continue;
      th.toggleAttribute('data-sortable', use);
      if (use) { th.tabIndex = 0; th.title = '누르면 이 열로 정렬합니다'; th.setAttribute('aria-sort', 'none'); }
      else { th.removeAttribute('tabindex'); th.removeAttribute('title'); th.removeAttribute('aria-sort'); }
    }
    if (can && picked.has(t)) { arrange(t); marks(t); }
  });
}

/* 머리글 안의 (i) · 링크 · 고르는 칸을 누른 것은 정렬이 아니다 */
function target(e: Event): HTMLTableCellElement | null {
  const el = e.target instanceof Element ? e.target : null;
  const th = el?.closest<HTMLTableCellElement>('th[data-sortable]') ?? null;
  return th && !el!.closest('button, a, input, select, label') ? th : null;
}

export default function TableTools() {
  useEffect(() => {
    let queued = 0;
    const run = () => { queued = 0; dress(); };
    const soon = () => { if (!queued) queued = requestAnimationFrame(run); };
    const onClick = (e: MouseEvent) => { const th = target(e); if (th) pick(th); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const th = target(e);
      if (th) { e.preventDefault(); pick(th); }
    };
    soon();
    const mo = new MutationObserver(soon);
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', soon);
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      mo.disconnect();
      window.removeEventListener('resize', soon);
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
      if (queued) cancelAnimationFrame(queued);
    };
  }, []);
  return null;
}
