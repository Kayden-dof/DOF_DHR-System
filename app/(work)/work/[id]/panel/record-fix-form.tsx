'use client';

import { useEffect, useState, useId } from 'react';
import { useActionState } from '@/components/keep-form';
import type { FormState } from '@/lib/forms';
import { Msg } from '@/components/ui';
import { todayKST, nowLocalKST } from '@/lib/kst';
import { fixRecord } from '../../actions';
import { FIX_REASONS, type Rec } from './shared';

/* ---------------------------------------------------------------------------
   일차 · 작업일 · 시각 고치기 (0139 · 사용자 2026-11-20)

   마감 전 기록의 일차와 작업일 · 시작 · 종료를 사유와 함께 고친다. 손댄 칸만
   보낸다 - 손대지 않은 시각을 분 단위로 다시 보내면 초가 지워져 고친 것으로 남는다.
   마감한 일차로는 옮기지 못하고, 발행일 앞 · 미래 날짜는 DB 가 거부한다.
--------------------------------------------------------------------------- */
export function RecordFixForm({ woId, rec, dayChoices, onCancel, onDone }: {
  woId: string; rec: Rec; dayChoices: number[];
  onCancel: () => void;
  onDone: (day: number) => void;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(fixRecord, {});
  const uid = useId();
  const st0 = rec.started_at ? nowLocalKST(rec.started_at) : '';
  const en0 = rec.ended_at ? nowLocalKST(rec.ended_at) : '';
  const [day, setDay] = useState(rec.day_no);
  const [wd, setWd] = useState(rec.work_date);
  const [st, setSt] = useState(st0);
  const [en, setEn] = useState(en0);
  const [why, setWhy] = useState('');
  useEffect(() => { if (state.ok) onDone(day); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [state]);
  const max = todayKST();
  const changed = day !== rec.day_no || wd !== rec.work_date || st !== st0 || en !== en0;

  return (
    <form action={action} className="space-y-3 border-b border-line-soft bg-surface-sub px-4 py-4">
      <input type="hidden" name="process_record_id" value={rec.id} />
      <input type="hidden" name="work_order_id" value={woId} />
      <input type="hidden" name="day_no" value={day !== rec.day_no ? day : ''} />
      <input type="hidden" name="work_date" value={wd !== rec.work_date ? wd : ''} />
      <input type="hidden" name="started_at" value={st !== st0 ? st : ''} />
      <input type="hidden" name="ended_at" value={en !== en0 ? en : ''} />
      <input type="hidden" name="why" value={why} />

      <div>
        <span className="label">일차</span>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {dayChoices.map((n) => (
            <button key={n} type="button" onClick={() => setDay(n)}
                    data-on={day === n} className="tile items-center text-center">
              <span className="text-base font-semibold tnum">{n}일차</span>
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor={`${uid}-wd`}>작업일</label>
          <input id={`${uid}-wd`} type="date" value={wd} max={max} required
                 onChange={(e) => setWd(e.target.value)} className="input tnum text-base" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-st`}>시작</label>
          <input id={`${uid}-st`} type="datetime-local" value={st}
                 onChange={(e) => setSt(e.target.value)} className="input tnum text-base" />
        </div>
        {rec.ended_at && (
          <div>
            <label className="label" htmlFor={`${uid}-en`}>종료</label>
            <input id={`${uid}-en`} type="datetime-local" value={en}
                   onChange={(e) => setEn(e.target.value)} className="input tnum text-base" />
          </div>
        )}
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-why`}>고치는 사유</label>
        <div className="mb-2 grid gap-2 sm:grid-cols-3">
          {FIX_REASONS.map((r) => (
            <button key={r} type="button" onClick={() => setWhy(r)}
                    data-on={why === r} className="tile">
              <span className="text-sm font-semibold">{r}</span>
            </button>
          ))}
        </div>
        <input id={`${uid}-why`} value={why} onChange={(e) => setWhy(e.target.value)}
               autoComplete="off" placeholder="눌러 고르거나 적으십시오" className="input text-base" />
      </div>
      <p className="text-sm leading-relaxed text-muted">
        바꾼 칸마다 이전 값 · 새 값 · 사유가 남고 지워지지 않습니다. 마감한 일차로는 옮길 수 없습니다.
      </p>
      <Msg state={state} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending || !changed || !why.trim()} className="btn-primary flex-1">
          {pending ? '고치는 중' : '고친다'}
        </button>
        <button type="button" onClick={onCancel} className="btn-ghost flex-1">닫기</button>
      </div>
    </form>
  );
}
