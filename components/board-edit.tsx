'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  BOARD_STATS, BOARD_PANELS, STAT_MIN, type BoardLayout, type PanelId, type StatKey,
} from '@/lib/ui-pref';
import { saveBoard } from '@/app/ui-pref-actions';
import Toasts from '@/components/toast';
import type { FormState } from '@/lib/forms';

/* ---------------------------------------------------------------------------
   현황 편집 (사용자 2026-12-21 · Maison «대시보드 편집»)

   숫자 칸을 넷 이상 고르고 차례를 바꾼다. 판은 켜고 끄고, 차례 · 폭(넓게 / 반)을 바꾼다.
   «저장» 하면 계정에 남아 다른 PC 에서도 같다 (user_ui_pref.board · 0228). «처음 배치로» 는
   저장한 배치를 비워 기본으로 돌린다.

   끌어 옮기기 대신 ← → · ↑ ↓ 단추를 둔다. 끌기는 마우스가 있어야 하고 키보드 · 패드로는 못 한다.
   단추는 어디서나 된다.
--------------------------------------------------------------------------- */

const statLabel = (k: StatKey) => BOARD_STATS.find((s) => s.key === k)?.label ?? k;
const panelInfo = (id: PanelId) => BOARD_PANELS.find((p) => p.id === id)!;

function move<T>(a: T[], i: number, d: number): T[] {
  const j = i + d;
  if (j < 0 || j >= a.length) return a;
  const b = [...a];
  [b[i], b[j]] = [b[j], b[i]];
  return b;
}

export default function BoardEdit({ layout, saved }: { layout: BoardLayout; saved: boolean }) {
  const [open, setOpen] = useState(false);
  const [stats, setStats] = useState<StatKey[]>(layout.stats);
  /* 판은 전부 늘어놓고 켜짐을 따로 둔다 - 꺼 둔 판도 자리를 잃지 않게 */
  const [panels, setPanels] = useState(() => [
    ...layout.panels.map((p) => ({ ...p, on: true })),
    ...BOARD_PANELS.filter((p) => !layout.panels.some((x) => x.id === p.id)).map((p) => ({ id: p.id as PanelId, wide: true, on: false })),
  ]);
  const [note, setNote] = useState<FormState | undefined>(undefined);
  const [pending, start] = useTransition();
  const router = useRouter();

  function reset() {
    setStats(layout.stats);
    setPanels([
      ...layout.panels.map((p) => ({ ...p, on: true })),
      ...BOARD_PANELS.filter((p) => !layout.panels.some((x) => x.id === p.id)).map((p) => ({ id: p.id as PanelId, wide: true, on: false })),
    ]);
  }

  function toggleStat(k: StatKey) {
    setStats((s) => (s.includes(k) ? (s.length <= STAT_MIN ? s : s.filter((x) => x !== k)) : [...s, k]));
  }

  function save(toDefault = false) {
    start(async () => {
      const r = await saveBoard({
        stats,
        panels: panels.filter((p) => p.on).map(({ id, wide }) => ({ id, wide })),
        hidden: panels.filter((p) => !p.on).map((p) => p.id),
      }, toDefault);
      if (!r.ok) { setNote({ error: r.error ?? '저장하지 못했습니다' }); return; }
      setNote({ ok: true, message: toDefault ? '처음 배치로 돌렸습니다.' : '현황 배치를 저장했습니다. 다른 PC 에서도 같습니다.' });
      setOpen(false);
      router.refresh();
    });
  }

  if (!open) {
    return (
      <>
        <Toasts states={[note]} />
        <button type="button" className="btn-ghost" onClick={() => { reset(); setOpen(true); }}>현황 편집</button>
      </>
    );
  }

  return (
    <>
      <Toasts states={[note]} />
      <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>편집 닫기</button>
      <div role="dialog" aria-label="현황 편집" className="dhr-board-edit fixed inset-x-0 bottom-0 z-[65] max-h-[70vh] overflow-y-auto
                  shadow-[var(--sh-3)] lg:left-auto lg:right-6 lg:bottom-6 lg:w-[520px]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">현황 편집</h2>
            <p className="mt-1 text-xs text-muted">
              숫자 칸은 {STAT_MIN}개 이상 고릅니다. 저장하면 이 계정에 남아 다른 PC 에서도 같습니다.
            </p>
          </div>
          <button type="button" className="btn-ghost shrink-0" onClick={() => setOpen(false)}>취소</button>
        </div>

        <h3 className="mt-4 text-xs font-semibold text-faint">숫자 칸 · 누르면 켜고 끕니다</h3>
        <div className="mt-2 flex flex-wrap gap-2">
          {BOARD_STATS.map((s) => {
            const on = stats.includes(s.key);
            return (
              <button key={s.key} type="button" className="dhr-board-chip" aria-pressed={on}
                      disabled={on && stats.length <= STAT_MIN}
                      title={on && stats.length <= STAT_MIN ? `${STAT_MIN}개보다 적게는 둘 수 없습니다` : undefined}
                      onClick={() => toggleStat(s.key)}>
                {on ? '✓ ' : ''}{s.label}
              </button>
            );
          })}
        </div>

        <h3 className="mt-4 text-xs font-semibold text-faint">숫자 칸 차례</h3>
        <ol className="mt-2">
          {stats.map((k, i) => (
            <li key={k} className="dhr-board-row">
              <span className="tnum w-5 text-xs text-faint">{i + 1}</span>
              <span className="flex-1 text-sm text-ink">{statLabel(k)}</span>
              <button type="button" className="btn-ghost" disabled={i === 0}
                      aria-label={`${statLabel(k)} 앞으로`} onClick={() => setStats((s) => move(s, i, -1))}>←</button>
              <button type="button" className="btn-ghost" disabled={i === stats.length - 1}
                      aria-label={`${statLabel(k)} 뒤로`} onClick={() => setStats((s) => move(s, i, 1))}>→</button>
            </li>
          ))}
        </ol>

        <h3 className="mt-4 text-xs font-semibold text-faint">판</h3>
        <ol className="mt-2">
          {panels.map((p, i) => {
            const info = panelInfo(p.id);
            return (
              <li key={p.id} className="dhr-board-row">
                <label className="flex flex-1 items-start gap-2">
                  <input type="checkbox" checked={p.on} className="mt-1"
                         onChange={(e) => setPanels((ps) => ps.map((x) => (x.id === p.id ? { ...x, on: e.target.checked } : x)))} />
                  <span>
                    <span className={`block text-sm ${p.on ? 'text-ink' : 'text-faint line-through'}`}>{info.label}</span>
                    <span className="block text-xs text-faint">{info.note}</span>
                  </span>
                </label>
                <button type="button" className="dhr-board-chip" aria-pressed={p.wide} disabled={!p.on}
                        onClick={() => setPanels((ps) => ps.map((x) => (x.id === p.id ? { ...x, wide: !x.wide } : x)))}>
                  {p.wide ? '넓게' : '반 폭'}
                </button>
                <button type="button" className="btn-ghost" disabled={i === 0}
                        aria-label={`${info.label} 위로`} onClick={() => setPanels((ps) => move(ps, i, -1))}>↑</button>
                <button type="button" className="btn-ghost" disabled={i === panels.length - 1}
                        aria-label={`${info.label} 아래로`} onClick={() => setPanels((ps) => move(ps, i, 1))}>↓</button>
              </li>
            );
          })}
        </ol>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
          <button type="button" className="btn-primary" disabled={pending} onClick={() => save(false)}>
            {pending ? '저장 중…' : '저장'}
          </button>
          <button type="button" className="btn-ghost" disabled={pending || !saved} onClick={() => save(true)}
                  title={saved ? '저장한 배치를 비우고 기본 배치로' : '지금이 기본 배치입니다'}>
            처음 배치로
          </button>
          <span className="text-xs text-faint">반 폭 판 둘이 나란히 섭니다 (넓은 화면).</span>
        </div>
      </div>
    </>
  );
}
