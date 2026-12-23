'use client';

import { useEffect, useState } from 'react';
import { useActionState } from '@/components/keep-form';
import type { FormState } from '@/lib/forms';
import { Msg } from '@/components/ui';
import { todayKST } from '@/lib/kst';
import { closeDay, dayGaps, type DayGap } from '../../actions';

/* -------------------------------------------------------------------------- */

/* YYYY-MM-DD 에 n 일을 더한다 (달력 날짜 그대로, 시간대 없이) */
export const plusDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export function CloseDayCard({ woId, day, batchNo, openOps, dayDate }: {
  woId: string; day: number; batchNo: string; openOps: string[];
  /** 이 일차의 작업일. 다음 일차로 넘길 때 작업일의 처음 값(다음 날)을 셈한다 */
  dayDate: string;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(closeDay, {});
  const [confirm, setConfirm] = useState(false);
  /*
   * 여러 날 공정 (0146 · 사용자 2026-11-20 «끝나는 일차로»). 진행 중 공정은 다음 일차로 넘기고
   * 이 일차를 마감한다. 다음 일차의 작업일은 처음에 다음 날, 오늘을 넘지 않는다.
   */
  const today = todayKST();
  const nextDefault = dayDate ? (plusDays(dayDate, 1) > today ? today : plusDays(dayDate, 1)) : today;
  const [carryDate, setCarryDate] = useState(nextDefault);
  /*
   * 기록서 빈 노란 칸 (UI/UX 검수 2026-11-11). 막지 않는다 - 마감 전에 알린다.
   * 마감하면 그 칸은 영영 빈 채로 종이에 나간다.
   */
  /* null = 확인하지 못함 (조회 실패 · 전수 감사 F-08). 빈 배열이면 빈 칸 없음 */
  const [gaps, setGaps] = useState<DayGap[] | null>([]);
  useEffect(() => {
    let alive = true;
    dayGaps(woId, day).then((g) => { if (alive) setGaps(g); });
    return () => { alive = false; };
  }, [woId, day, openOps.length]);
  /*
   * 열린 공정을 그대로 잠그지 않는다 (사용자 결정 2026-09-02 · DB 0085). 잠금 해제가 없어
   * 그 종료 칸이 영구히 빈다 - 실제로 그렇게 나간 종이가 하나 있다.
   *
   * 대신 다음 일차로 넘기고 마감한다 (0146 · 사용자 2026-11-20 «끝나는 일차로»). 여러 날에
   * 걸친 공정(세척 · 동결)은 끝나는 일차에 기록서가 다 채워진 채로 한 번 발행된다.
   */
  const blocked = openOps.length > 0;

  return (
    <section className="card border-brand-line py-4">
      <h2 className="text-base font-semibold text-ink">{day}일차 마감</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted">
        마감하면 제조기록서가 발행되고 <b className="text-ink">이 묶음은 더 이상 수정할 수 없습니다.</b>
        {' '}잠금을 푸는 방법은 없습니다. 누락된 것은 다음 일차에 정정 기록으로 남겨야 합니다.
      </p>

      {blocked && (
        <div className="mt-3 rounded-md border border-warn/40 bg-warn-bg px-3 py-3 text-sm leading-relaxed text-ink">
          <b>아직 끝나지 않은 공정이 {openOps.length}건 있습니다.</b>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
            {openOps.map((n, i) => <li key={i}>{n}</li>)}
          </ul>
          <p className="mt-2">
            오늘 끝난 공정이면 위 공정 판의 <b>공정 마감</b>을 먼저 누르십시오.
            다음 날까지 이어지는 공정이면 <b>{day + 1}일차로 넘기고</b> {day}일차를 마감합니다.
            넘긴 공정은 끝나는 일차에 기록서가 다 채워진 채로 발행됩니다.
          </p>
          <label className="label mt-2" htmlFor={`carry-${day}`}>{day + 1}일차 작업일</label>
          <input id={`carry-${day}`} type="date" value={carryDate} max={today}
                 onChange={(e) => setCarryDate(e.target.value)} className="input w-44 tnum" />
        </div>
      )}

      {!blocked && gaps === null && (
        <div className="mt-3 rounded-md border border-warn/40 bg-warn-bg px-3 py-3 text-sm leading-relaxed text-ink">
          <b>제조기록서 빈 칸을 확인하지 못했습니다.</b> 기록서를 열어 빈 칸이 없는지 본 뒤 마감하십시오.
        </div>
      )}

      {!blocked && gaps !== null && gaps.length > 0 && (
        <div className="mt-3 rounded-md border border-warn/40 bg-warn-bg px-3 py-3 text-sm leading-relaxed text-ink">
          <b>제조기록서에 아직 적지 않은 칸이 있습니다.</b>
          {/* 공정 · 양식마다 어느 칸인지 (사용자 2026-11-20 «어디가 작성이 안되었는지도 알려줬어야») */}
          <ul className="mt-1.5 space-y-1.5">
            {gaps.flatMap((g) => g.forms.map((f) => (
              <li key={`${g.op}-${f.label}`}>
                <b>{g.op}</b> · {f.label} · <span className="tnum">{f.missing.length}</span>곳
                <span className="block text-xs text-muted">
                  {f.missing.slice(0, 4).join(' / ')}{f.missing.length > 4 ? ` 외 ${f.missing.length - 4}곳` : ''}
                </span>
                {f.lot && (
                  <span className="block text-xs">
                    이 별첨은 원액 로트 <b className="font-mono">{f.lot.no}</b> 의 제조기록서입니다.{' '}
                    <a href={`/work/solution/${f.lot.id}?wo=${woId}`} className="font-semibold text-brand underline">
                      원액 로트 제조기록서
                    </a>
                    에서 적습니다.
                  </span>
                )}
              </li>
            )))}
          </ul>
          <p className="mt-1.5 text-muted">해당 없는 칸이면 그대로 마감해도 됩니다. 마감하면 빈 칸은 빈 채로 종이에 나갑니다.</p>
        </div>
      )}

      <Msg state={state} />

      {/*
        * 막힌 동안에도 단추는 보이되 누를 수 없게 둔다 (사용자 2026-11-11 «빨간 글귀가 있다면
        * 마감 버튼은 비활성화»). 전에는 단추를 아예 숨겨, 바로 위 공정 판의 «공정 마감» 이
        * 일차 마감 단추처럼 읽혔다.
        */}
      {!confirm ? (
        <button onClick={() => setConfirm(true)} disabled={blocked && !carryDate}
                className="btn-ghost mt-4 w-full">
          {blocked ? `${day + 1}일차로 넘기고 ${day}일차 마감` : `${day}일차 마감하고 기록서 발행`}
        </button>
      ) : (
        <form action={action} className="mt-4 space-y-3">
          <input type="hidden" name="work_order_id" value={woId} />
          <input type="hidden" name="day_no" value={day} />
          {blocked && <input type="hidden" name="carry_date" value={carryDate} />}
          <p className="rounded-md border border-danger/25 bg-danger-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
            {blocked && (
              <>끝나지 않은 공정 {openOps.length}건을 <b>{day + 1}일차({carryDate})</b>로 넘기고{' '}</>
            )}
            배치 <b className="font-mono">{batchNo}</b>의 <b>{day}일차</b>를 마감합니다.
            되돌릴 수 없습니다.
          </p>
          <div className="flex gap-2">
            <button type="submit" disabled={pending} className="btn-primary flex-1">
              {pending ? '마감하는 중' : '마감한다'}
            </button>
            <button type="button" onClick={() => setConfirm(false)}
                    className="btn-ghost flex-1">
              닫기
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
