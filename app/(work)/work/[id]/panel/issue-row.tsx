'use client';

import { useEffect, useState } from 'react';
import { useActionState } from '@/components/keep-form';
import type { FormState } from '@/lib/forms';
import { num } from '@/lib/fmt';
import { Msg } from '@/components/ui';
import NumPad, { PresetPicker } from '@/components/num-pad';
import { Dialog } from '@/components/dialog';
import { amendIssue, returnIssue } from '../../actions';
import { AMEND_REASONS, RETURN_REASONS, type Rec } from './shared';
import { InfoLine } from '@/components/info-tip';

/* ---------------------------------------------------------------------------
   투입한 자재 한 줄

   평소에는 그냥 읽는 줄이다. 잘못 적었을 때만 눌러서 편다.

   ── 왜 지우지 않는가 ──────────────────────────────────────────────────────
   이 시스템에는 삭제가 없다 (§1). 종이가 정본이고, 종이에서는 잘못 적은 줄을
   지우지 않고 한 줄 긋고 정정자와 사유를 적는다. 여기서도 같다 - 원래 값은
   감사추적에 남고 정정 사유는 기록지에 함께 찍힌다.

   두 가지 길을 준다. 무엇이 잘못됐는지가 다르기 때문이다.

     수량이 틀림      그 줄의 수량을 고친다. 재고가 차액만큼 움직인다
     넣지 말았어야 함 원 로트로 반납한다. 줄은 남고 재고가 돌아온다

   수량을 0 으로 만들어 없앤 셈 치지 않는다. 0 인 투입 줄은 "안 넣었다"와
   "넣었다가 물렀다"를 구분하지 못한다.
--------------------------------------------------------------------------- */
export function IssueRow({ woId, x, locked }: {
  woId: string;
  x: Rec['issues'][number];
  locked: boolean;
}) {
  const [mode, setMode] = useState<null | 'amend' | 'return'>(null);
  const [aState, aAction, aPending] = useActionState<FormState, FormData>(amendIssue, {});
  const [rState, rAction, rPending] = useActionState<FormState, FormData>(returnIssue, {});

  /* 고쳐지면 스스로 닫힌다. 열린 채로 두면 한 번 더 눌러 두 번 움직인다 */
  const done = aState.ok || rState.ok;
  useEffect(() => { if (done) setMode(null); }, [done]);

  return (
    <div className="border-b border-line-soft last:border-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
        <span className="min-w-0 flex-1 text-sm font-semibold text-ink">{x.item_name}</span>
        <span className="font-mono text-sm text-muted">{x.lot_no}</span>
        <span className="tnum text-base font-semibold text-ink">
          {num(x.qty)} {x.usage_uom}
        </span>
        {!locked && (
          <button type="button" onClick={() => setMode(mode ? null : 'amend')}
                  className="btn-quiet">
            {mode ? '닫기' : '정정'}
          </button>
        )}
      </div>

      {/* 이미 고친 줄이면 그 사실을 적는다. 기록지에도 같이 나간다 */}
      {x.amend_reason && (
        <p className="px-4 pb-2 text-xs leading-relaxed text-warn">
          정정함 · {x.amend_reason}
        </p>
      )}

      <Dialog
        open={!!mode}
        onClose={() => setMode(null)}
        wide
        title="투입 정정"
        note={<>{x.item_name} · <span className="font-mono">{x.lot_no}</span> ·{' '}
          <span className="tnum">지금 {num(x.qty)} {x.usage_uom}</span></>}
      >
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setMode('amend')} data-on={mode === 'amend'}
                  className="tile w-auto flex-1 items-center py-3 text-center">
            <span className="text-base font-semibold">수량을 잘못 적음</span>
            <span className="text-xs text-muted">수량을 고칩니다</span>
          </button>
          <button type="button" onClick={() => setMode('return')} data-on={mode === 'return'}
                  className="tile w-auto flex-1 items-center py-3 text-center">
            <span className="text-base font-semibold">넣지 말았어야 함</span>
            <span className="text-xs text-muted">원 로트로 반납합니다</span>
          </button>
        </div>

        {/* 숫자는 숫자판으로, 사유는 목록에서 고른다. 현장에는 키보드가 없다 */}
        {mode === 'return' ? (
          <form action={rAction} className="mt-4 space-y-4">
            <input type="hidden" name="id" value={x.id} />
            <input type="hidden" name="work_order_id" value={woId} />
            <NumPad name="qty" label="반납 수량" unit={x.usage_uom}
                    initial={String(Number(x.qty))} max={Number(x.qty)} />
            <PresetPicker name="reason" label="반납 사유"
                          presets={RETURN_REASONS} allowNone={false} />
            <InfoLine touch>
              투입 기록은 그대로 남고 반납이 따로 적힙니다. 개봉해서 되돌릴 수
              없는 자재는 반납이 아니라 폐기로 처리해야 합니다.
            </InfoLine>
            <Msg state={rState} />
            <button type="submit" disabled={rPending} className="btn-primary w-full">
              {rPending ? '반납하는 중' : '반납한다'}
            </button>
          </form>
        ) : (
          <form action={aAction} className="mt-4 space-y-4">
            <input type="hidden" name="id" value={x.id} />
            <input type="hidden" name="work_order_id" value={woId} />
            <NumPad name="qty" label="맞는 수량" unit={x.usage_uom}
                    initial={String(Number(x.qty))} />
            <PresetPicker name="reason" label="정정 사유"
                          presets={AMEND_REASONS} allowNone={false} />
            <Msg state={aState} />
            <button type="submit" disabled={aPending} className="btn-primary w-full">
              {aPending ? '정정하는 중' : '정정한다'}
            </button>
          </form>
        )}
      </Dialog>
    </div>
  );
}
