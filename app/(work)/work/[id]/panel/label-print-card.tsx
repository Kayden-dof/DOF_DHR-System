'use client';

import { useActionState, useEffect, useState } from 'react';
import type { FormState } from '@/lib/forms';
import { num } from '@/lib/fmt';
import { Msg } from '@/components/ui';
import NumPad from '@/components/num-pad';
import { recordLabelPrint, deleteLabelPrint } from '../../actions';
import { type LabelItem, type LabelPrint, type Rec } from './shared';
import { InfoLine } from '@/components/info-tip';

/* ---------------------------------------------------------------------------
   라벨 출력 수량 (0186 · 사용자 2026-11-30 «매번 라벨 프린트 수량을 적을수 있도록»)

   출력할 때마다 장수를 적는다. 리본은 DB 가 그 장수로 재고에서 줄인다. 제조기록서에는 나가지
   않는다. 잘못 적은 줄은 지우면 리본이 돌아간다.
--------------------------------------------------------------------------- */
export function LabelPrintCard({ woId, rec, items }: { woId: string; rec: Rec; items: LabelItem[] }) {
  const [state, action, pending] = useActionState<FormState, FormData>(recordLabelPrint, {});
  const [pick, setPick] = useState(items[0]?.item_id ?? '');
  const [gen, setGen] = useState(0);
  useEffect(() => { if (state.ok) setGen((g) => g + 1); }, [state]);
  const item = items.find((x) => x.item_id === pick) ?? items[0];
  const prints = rec.label_prints ?? [];
  const totals = new Map<string, { qty: number; m: number }>();
  for (const p of prints) {
    const t = totals.get(p.label_code) ?? { qty: 0, m: 0 };
    totals.set(p.label_code, { qty: t.qty + p.qty, m: t.m + Number(p.ribbon_m ?? 0) });
  }

  return (
    <div className="space-y-4 p-4">
      <div>
        <h3 className="text-base font-semibold text-ink">라벨 출력 수량</h3>
        <InfoLine className="mt-0.5" touch>
          출력할 때마다 장수를 적습니다. 리본 재고가 이 장수만큼 줄고, 제조기록서에는 나가지 않습니다.
          {item?.consumes && <> {item.name} 재고도 같은 장수만큼 줄어듭니다.</>}
        </InfoLine>
      </div>

      <form key={gen} action={action} className="space-y-4">
        <input type="hidden" name="work_order_id" value={woId} />
        <input type="hidden" name="process_record_id" value={rec.id} />
        <input type="hidden" name="label_item_id" value={item?.item_id ?? ''} />
        {items.length > 1 && (
          <div className="grid grid-cols-2 gap-2">
            {items.map((x) => (
              <button key={x.item_id} type="button" onClick={() => setPick(x.item_id)} data-on={x.item_id === item?.item_id}
                      className="tile items-center py-3 text-center">
                <span className="text-base font-semibold">{x.name}</span>
                <span className="font-mono text-xs text-muted">{x.code}</span>
              </button>
            ))}
          </div>
        )}
        <NumPad name="qty" label={`${item?.name ?? '라벨'} 출력 장수`} unit="장" allowDecimal={false}
                hint={item?.ribbon_ok
                  ? <>1장에 리본 {num(item.ribbon_mm ?? 0)} mm · {item.ribbon_name}</>
                  : <span className="text-warn">리본 양을 셀 수 없어 리본 재고는 줄지 않습니다. 관리자에게 알리십시오.</span>} />
        <Msg state={state} />
        <button type="submit" disabled={pending || !item} className="btn-primary w-full">출력 수량 적기</button>
      </form>

      {prints.length > 0 && (
        <div>
          <p className="text-sm font-semibold text-ink">
            이 기록의 출력
            {[...totals.entries()].map(([code, t]) => (
              <span key={code} className="ml-2 text-sm font-normal text-muted">
                <span className="font-mono">{code}</span> <b className="tnum text-ink">{t.qty.toLocaleString('ko-KR')}</b>장
                {t.m > 0 && <> · 리본 <span className="tnum">{num(Math.round(t.m * 100) / 100)}</span> m</>}
              </span>
            ))}
          </p>
          <ul className="mt-2 divide-y divide-line rounded-md border border-line">
            {prints.map((p) => <LabelPrintRow key={p.id} woId={woId} p={p} />)}
          </ul>
        </div>
      )}
    </div>
  );
}

export function LabelPrintRow({ woId, p }: { woId: string; p: LabelPrint }) {
  const [state, action, pending] = useActionState<FormState, FormData>(deleteLabelPrint, {});
  const [ask, setAsk] = useState(false);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
      <span>{p.label_name}</span>
      <b className="tnum text-ink">{p.qty.toLocaleString('ko-KR')}장</b>
      {p.ribbon_m != null && <span className="tnum text-muted">리본 {num(Math.round(Number(p.ribbon_m) * 100) / 100)} m</span>}
      <span className="tnum text-xs text-faint">{p.at} · {p.by_name}</span>
      <span className="ml-auto flex items-center gap-2">
        {!ask ? (
          <button type="button" onClick={() => setAsk(true)} className="qd-text-action qd-text-action--danger">지우기</button>
        ) : (
          <form action={action} className="flex items-center gap-2">
            <input type="hidden" name="work_order_id" value={woId} />
            <input type="hidden" name="id" value={p.id} />
            <span className="text-xs text-muted">지우면 줄인 재고가 돌아갑니다</span>
            <input name="reason" required aria-label="지우는 사유" placeholder="사유 (예: 잘못 적음)"
                   className="input h-10 w-44 py-0 text-sm" />
            <button type="submit" disabled={pending} className="btn-danger">지우기</button>
            <button type="button" onClick={() => setAsk(false)} className="btn-ghost">닫기</button>
          </form>
        )}
      </span>
      {state.error && <span className="w-full text-xs text-danger">{state.error}</span>}
    </li>
  );
}
