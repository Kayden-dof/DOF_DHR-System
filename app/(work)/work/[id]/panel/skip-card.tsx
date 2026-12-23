'use client';

import { useEffect, useState } from 'react';
import { useActionState } from '@/components/keep-form';
import type { FormState } from '@/lib/forms';
import { chem } from '@/lib/fmt';
import { Msg, Tag } from '@/components/ui';
import { PresetPicker } from '@/components/num-pad';
import { skipLot, unskipLot } from '../../actions';
import { type Op, type PlOpt, type Skip } from './shared';
import { InfoLine } from '@/components/info-tip';

/* ---------------------------------------------------------------------------
   제품 로트의 공정 건너뛰기 (0149 · 사용자 2026-11-20 «멸균 선량 샘플같은건 멸균을 따로
   안하니까 멸균 제조기록은 스킵 가능하도록»). 아직 기록하지 않은 로트만 건너뛴다. 건너뛴
   로트에는 그 공정 기록이 생기지 않는다. 잘못 건너뛰었으면 취소하고 기록한다.
--------------------------------------------------------------------------- */
export const SKIP_WHY = ['멸균 선량 샘플', '멸균하지 않는 시험 샘플'];
export const UNSKIP_WHY = ['잘못 건너뜀', '멸균하기로 함'];

export function SkipCard({ woId, op, productLots, skips, recordedLotIds }: {
  woId: string; op: Op; productLots: PlOpt[]; skips: Skip[]; recordedLotIds: string[];
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(skipLot, {});
  const [undoState, undoAction, undoPending] = useActionState<FormState, FormData>(unskipLot, {});
  const [pick, setPick] = useState<string | null>(null);
  const [undo, setUndo] = useState<string | null>(null);
  useEffect(() => { if (state.ok) setPick(null); }, [state]);
  useEffect(() => { if (undoState.ok) setUndo(null); }, [undoState]);
  const open = productLots.filter((p) =>
    !recordedLotIds.includes(p.id) && !skips.some((s) => s.product_lot_id === p.id));
  if (open.length === 0 && skips.length === 0) return null;
  const lotNo = (id: string) => productLots.find((p) => p.id === id)?.lot_no ?? '';

  return (
    <div className="space-y-3 border-b border-line-soft py-4">
      <div>
        <p className="text-sm font-semibold text-ink">{chem(op.name)} 건너뛰기</p>
        <InfoLine className="mt-0.5" touch>
          멸균 선량 샘플처럼 {chem(op.name)}을 거치지 않는 제품 로트는 건너뜁니다.
          건너뛴 로트에는 {chem(op.name)} 제조기록이 생기지 않습니다.
        </InfoLine>
      </div>

      {skips.map((s) => (
        <div key={s.id} className="rounded-md bg-canvas px-3 py-2.5 text-sm text-ink">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono font-semibold">{lotNo(s.product_lot_id)}</span>
            <Tag tone="quiet">건너뜀</Tag>
            <span className="text-muted">{s.reason} · {s.by_name} · <span className="tnum">{s.at}</span></span>
            {undo !== s.id && (
              <button type="button" onClick={() => setUndo(s.id)} className="btn-quiet ml-auto">취소</button>
            )}
          </div>
          {undo === s.id && (
            <form action={undoAction} className="mt-2 space-y-2">
              <input type="hidden" name="work_order_id" value={woId} />
              <input type="hidden" name="skip_id" value={s.id} />
              <PresetPicker name="reason" label="취소하는 까닭" presets={UNSKIP_WHY} allowNone={false} />
              <Msg state={undoState} />
              <div className="flex gap-2">
                <button type="button" onClick={() => setUndo(null)} className="btn-ghost">닫기</button>
                <button type="submit" disabled={undoPending} className="btn-primary flex-1">건너뛰기 취소</button>
              </div>
            </form>
          )}
        </div>
      ))}

      {open.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {open.map((p) => (
            <button key={p.id} type="button" onClick={() => setPick(pick === p.id ? null : p.id)}
                    data-on={pick === p.id} className="tile">
              <span className="font-mono text-base font-semibold">{p.lot_no}</span>
              <span className="text-xs text-muted">건너뛰기</span>
            </button>
          ))}
        </div>
      )}
      {pick && (
        <form action={action} className="space-y-2">
          <input type="hidden" name="work_order_id" value={woId} />
          <input type="hidden" name="operation_id" value={op.id} />
          <input type="hidden" name="product_lot_id" value={pick} />
          <PresetPicker name="reason" label="건너뛰는 까닭" presets={SKIP_WHY} allowNone={false} />
          <Msg state={state} />
          <button type="submit" disabled={pending} className="btn-primary w-full">
            <span className="font-mono">{lotNo(pick)}</span> {chem(op.name)} 건너뛰기
          </button>
        </form>
      )}
    </div>
  );
}
