'use client';

import { useId } from 'react';
import { useActionState } from '@/components/keep-form';
import type { FormState } from '@/lib/forms';
import { Dialog, useDialog } from '@/components/dialog';
import { Msg } from '@/components/ui';
import { InfoTip } from '@/components/info-tip';
import { num } from '@/lib/fmt';
import { setResearchLotPrice } from '../actions';

export interface ResearchLotRow {
  id: string; lot_no: string;
  /** 그 로트에 직접 적은 단가. 비면 최근 입고 단가로 셈한다 */
  unit_price: string | null;
  /** 같은 품목의 가장 늦은 입고 단가 (참고) */
  ref_price: string | null;
}

/* ---------------------------------------------------------------------------
   연구용 시약 로트 단가 (0198). 누르면 고치는 창이 열린다. 열람자는 값만 본다.
--------------------------------------------------------------------------- */
export default function ResearchLotPrice({ lot, readOnly = false }: { lot: ResearchLotRow; readOnly?: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(setResearchLotPrice, {});
  const { open, setOpen } = useDialog(state);
  const uid = useId();
  const shown = lot.unit_price !== null
    ? `${num(lot.unit_price)}원`
    : lot.ref_price !== null ? `최근 입고 단가 ${num(lot.ref_price)}원` : '단가 없음';

  if (readOnly) return <span className={lot.unit_price === null ? 'text-muted' : undefined}>{shown}</span>;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="qd-text-action tnum">{shown}</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="연구용 로트 단가"
              note={<span className="font-mono">{lot.lot_no}</span>}>
        <form action={action} className="space-y-4">
          <input type="hidden" name="id" value={lot.id} />
          <div className="has-tip">
            <label className="label" htmlFor={`${uid}-price`}>개당 단가 (원)</label>
            <input id={`${uid}-price`} name="unit_price" inputMode="decimal" autoComplete="off"
                   defaultValue={lot.unit_price ?? ''}
                   placeholder={lot.ref_price !== null ? `비우면 최근 입고 단가 ${num(lot.ref_price)}원` : '비우면 0원'}
                   className="input tnum" />
            <InfoTip label="개당 단가 (원)">
              고치면 이 로트를 쓴 연구용 배치가 다시 셈됩니다. 비워 두면 투입한 날 기준 같은 품목의 최근 입고 단가로 셈합니다.
            </InfoTip>
          </div>
          <Msg state={state} />
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
            <button type="submit" disabled={pending} className="btn-primary flex-1">
              {pending ? '적는 중' : '단가를 적는다'}
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
