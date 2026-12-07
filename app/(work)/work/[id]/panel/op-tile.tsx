'use client';

import { chem } from '@/lib/fmt';
import { Tag } from '@/components/ui';
import { type Op } from './shared';

/* -------------------------------------------------------------------------- */

/** 공정 하나. 왼쪽 띠가 상태를 먼저 말한다. */
export function OpTile({
  o, state, others, selected, onPick, lots,
}: {
  o: Op;
  state: 'none' | 'open' | 'done' | 'partial' | 'closed';
  /** 재단 이후 공정일 때 몇 로트가 끝났는가 */
  lots?: { done: number; total: number } | null;
  others: { names: string; days: number[] } | null;
  selected: boolean;
  onPick: () => void;
}) {
  const bar = state === 'open' ? 'bg-warn'
    /* 로트가 남았으면 초록으로 칠하지 않는다. 다 끝난 것처럼 보인다 */
    : state === 'partial' ? 'bg-warn'
    : state === 'done' ? 'bg-ok'
    : state === 'closed' ? 'bg-line-strong'
    : others ? 'bg-line-strong' : 'bg-transparent';

  return (
    <button onClick={onPick} data-on={selected}
            className={`tile no-select relative gap-1 pl-6 ${
              state === 'closed' ? 'opacity-70' : ''}`}>
      <span aria-hidden className={`absolute inset-y-2 left-2 w-1 rounded-full ${bar}`} />

      <div className="flex items-center gap-2">
        <span className="w-5 text-center text-sm font-semibold tnum text-faint">{o.seq}</span>
        <span className="flex-1 text-base font-semibold text-ink">{chem(o.name)}</span>
        {state === 'open' && <Tag tone="warn">진행 중</Tag>}
        {state === 'done' && <Tag tone="ok">마감</Tag>}
        {state === 'closed' && others && (
          <Tag tone="quiet">{others.days.length ? `${others.days.join(' · ')}일차 마감` : '건너뜀'}</Tag>
        )}
      </div>

      <div className="pl-7 text-xs text-muted">
        {o.code}
        {/*
          * 보통 몇 일차에 하는 공정인가. 오늘 어디까지 하는지 가늠하라고 적는
          * 참고값이다. 다른 일차에 기록해도 막지 않는다.
          */}
        {o.typical_day !== null && ` · 보통 ${o.typical_day}일차`}
        {o.after_cutting && (lots
          ? ` · 제품 로트 ${lots.done}/${lots.total} 마감`
          : ' · 제품 로트별')}
        {/*
          * 착수 전에도 무엇이 들어가는지 이름으로 보인다. "자재 3종" 만으로는
          * 준비를 못 한다 - 무엇 셋인지 알아야 미리 꺼내 온다 (사용자 요청).
          */}
        {o.bom.length > 0 && ` · 자재 ${o.bom.map((b) => b.item_name).join(' · ')}`}
      </div>

      {/*
        * 자격 (GMP 점검 G3 · 2026-09-11).
        *
        * **고르기 전에 보여야 한다.** 공정을 열고 나서 알려 주면 이미 손이
        * 움직인 뒤다. 목표는 사람 실수를 줄이는 것이다 (사용자 2026-09-11).
        *
        * 막지 않는다 - 누르면 열리고 기록도 남는다 (§1 - 차단은 S01~S05 뿐).
        * 자격 관리를 시작하지 않은 공정에는 아무것도 내지 않는다.
        */}
      {o.qual_managed && !o.qualified && (
        <div className="pl-7 text-xs font-semibold text-warn">
          이 공정의 유효한 자격이 없습니다
        </div>
      )}

      {others && state === 'none' && (
        <div className="pl-7 text-xs text-faint">
          {others.names} 님이 {others.days.join(' · ')}일차에 기록
        </div>
      )}
      {others && state === 'closed' && (
        <div className="pl-7 text-xs text-faint">{others.names}</div>
      )}
    </button>
  );
}
