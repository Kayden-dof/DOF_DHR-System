'use client';

import { useId } from 'react';
import { useActionState } from '@/components/keep-form';
import { Msg } from '@/components/ui';
import type { FormState } from '@/lib/forms';
import { addForcedIssue } from '../../../record-actions';
import { num } from '@/lib/fmt';
import { InfoLine } from '@/components/info-tip';

/** research: 연구용 시약 로트 (0198) - id 는 «rs:품목 id», 재고에서 빠지지 않아 잔여가 없다 */
export type IssueLot = { id: string; item: string; lot_no: string; left: string; uom: string; outside: boolean; research?: boolean };

/* 투입 더하기 (관리자 정정 · 0165) -  투입 한 줄을 더한다 */
export default function IssuePanel({ recordId, woId, lots, unissued = [] }: {
  recordId: string; woId: string; lots: IssueLot[];
  /** 기록서 칸에 적었는데 순 투입이 없는 로트 (0194 br_unissued_lots · 연결 감사 2-13) */
  unissued?: { id: string; lot_no: string; item_name: string }[];
}) {
  const uid = useId();
  /* 적혔는데 투입 안 된 로트 가운데 고를 수 있는 첫 것을 미리 고른다 */
  const pre = unissued.find((u) => lots.some((l) => l.id === u.id))?.id ?? '';
  const [state, action, pending] = useActionState<FormState, FormData>(
    addForcedIssue.bind(null, recordId, woId), {});
  return (
    <section className="card space-y-3 py-4">
      <div>
        <h2 className="text-base font-semibold text-ink">투입 더하기 (관리자 정정)</h2>
        <InfoLine className="mt-0.5">
          종이 기록서에는 쓴 자재가 적혀 있는데 투입이 없어 재고가 그대로일 때 더합니다.
        </InfoLine>
      </div>
      {unissued.length > 0 && (
        <div className="qd-notice block" data-tone="warning" role="note">
          <p className="text-sm text-ink">
            기록서 칸에 적혔는데 투입이 없는 로트: <b>{unissued.map((u) => `${u.lot_no} (${u.item_name})`).join(' · ')}</b>.
            재고가 그대로입니다. 종이에 적힌 양을 확인해 아래에서 더하십시오.
          </p>
        </div>
      )}
      <form action={action} className="space-y-3">
        <div>
          <label className="label" htmlFor={`${uid}-lot`}>자재 로트</label>
          <select id={`${uid}-lot`} name="material_lot_id" required defaultValue={pre} key={pre}
                  disabled={lots.length === 0} className="input">
            <option value="" disabled>
              {lots.length === 0 ? '쓸 수 있는 로트가 없습니다' : '로트를 고르십시오'}
            </option>
            {lots.map((l) => (
              <option key={l.id} value={l.id}>{l.item} · {l.lot_no} · {l.research ? '연구용 · 재고 무제한' : `잔여 ${num(l.left)} ${l.uom}`}{l.outside ? ' · 구성표 밖' : ''}</option>
            ))}
          </select>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor={`${uid}-qty`}>수량 (사용 단위)</label>
            <input id={`${uid}-qty`} name="qty" type="number" step="any" min="0" required
                   inputMode="decimal" className="input tnum" />
          </div>
          <div>
            <label className="label" htmlFor={`${uid}-why`}>사유</label>
            <input id={`${uid}-why`} name="why" required autoComplete="off"
                   placeholder="예: 종이 기록서에 0.8 L 적혀 있음" className="input" />
          </div>
        </div>
        <Msg state={state} />
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={pending || lots.length === 0} className="btn-primary">
            투입 더하기
          </button>
          <span className="text-sm text-muted">
            잠긴 일차여도 더합니다. 재고에서 빠지고 정정 내역에 남습니다. 인쇄된 종이는 바뀌지 않습니다.
          </span>
        </div>
      </form>
    </section>
  );
}
