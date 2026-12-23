'use client';

import { useEffect, useState, useId } from 'react';
import { useActionState } from '@/components/keep-form';
import type { FormState } from '@/lib/forms';
import { chem } from '@/lib/fmt';
import { Msg, Tag } from '@/components/ui';
import NumPad, { PresetPicker } from '@/components/num-pad';
import { endRecord } from '../../actions';
import { REASONS, useNowLocal, type Flag, type Op, type Rec } from './shared';

export function EndForm({ woId, rec, op, missing, unused = [], flags = [], compact = false, empty = 0, onCancel, onEnded }: {
  woId: string; rec: Rec; op: Op;
  missing: { item_code: string; item_name: string }[];
  /** 이 공정의 확인해 볼 항목 - 이 일차 것만 보인다 */
  flags?: Flag[];
  /** 기록서에 «-»(사용 안 함)로 적은 자재 이름. 다른 빠진 자재가 없으면 이것이 사유가 된다 */
  unused?: string[];
  /** 기록서 창 아래 막대에서 연 것. 막대의 «공정 마감» 이 첫 누름이라 곧장 확인을 보인다 */
  compact?: boolean;
  /** 기록서 빈 노란 칸 수. 막지 않고 확인 문구에 적는다 */
  empty?: number;
  onCancel?: () => void;
  onEnded?: (day?: number) => void;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(endRecord, {});
  const [confirm, setConfirm] = useState(compact);
  useEffect(() => { if (state.ok) onEnded?.(state.day); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [state]);
  /* 종료 시각도 사람이 적는다 (0139). 지금으로 채워 두고 손대기 전까지 따라간다 */
  const now = useNowLocal();
  const [end, setEnd] = useState<string | null>(null);
  const uid = useId();

  return (
    <form action={action} className="space-y-4 py-4">
      <input type="hidden" name="work_order_id" value={woId} />
      <input type="hidden" name="process_record_id" value={rec.id} />

      {/*
        * 확인해 볼 항목 - 배치 화면에 뜨는 것과 같은 판정을 마감 전에 보인다 (사용자 2026-11-20 «생산자가
        * 쓸때도 공정 마감하기전에 떠줘야»). 막지 않는다. 고칠 것이면 마감 전에 고친다.
        */}
      {flags.filter((f) => f.day_no === null || f.day_no === rec.day_no).length > 0 && (
        <div className="rounded-md border border-warn/30 bg-warn-bg p-3">
          <p className="text-sm font-semibold text-ink">확인해 볼 항목이 있습니다</p>
          <ul className="mt-1.5 space-y-1 text-sm text-ink">
            {flags.filter((f) => f.day_no === null || f.day_no === rec.day_no).map((f, i) => (
              <li key={i}><Tag tone="warn">{f.kind}</Tag> {f.detail}</li>
            ))}
          </ul>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            틀린 값이면 마감 전에 기록서에서 고치십시오. 맞는 값이면 그대로 마감해도 됩니다.
          </p>
        </div>
      )}

      {missing.length > 0 && (
        <div className="rounded-md border border-warn/30 bg-warn-bg p-3">
          <p className="text-sm font-semibold text-ink">아직 기록하지 않은 자재가 있습니다</p>
          <ul className="mt-1.5 space-y-0.5 text-sm text-ink">
            {missing.map((m) => (
              <li key={m.item_code}>· {m.item_name} ({m.item_code})</li>
            ))}
          </ul>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            자재를 기록하거나, 아래에서 해당 없음 사유를 선택하십시오. 둘 다 없으면 마감되지 않습니다.
          </p>
        </div>
      )}

      {missing.length > 0 && (
        <PresetPicker name="no_material_reason" label="해당 없음 사유" presets={REASONS} />
      )}

      {/* «-» 로 적은 자재 - 다른 빠진 자재가 없으면 그대로 사유로 남긴다 (사용자 2026-11-20) */}
      {unused.length > 0 && (
        <p className="text-sm leading-relaxed text-muted">
          기록서에 «-» 로 적은 <b className="text-ink">{unused.join(' · ')}</b>은 사용 안 함으로 남깁니다.
        </p>
      )}
      {unused.length > 0 && missing.length === 0 && (
        <input type="hidden" name="no_material_reason" value={`사용 안 함 · ${unused.join(' · ')}`} />
      )}

      {op.takes_rework && (
        <NumPad name="rework_qty" label="재포장 수량 (없으면 비워 둡니다)"
                allowDecimal={false} />
      )}

      <Msg state={state} />

      {!confirm ? (
        /* 폰에서는 이 단추가 화면 아래에 붙어 따라온다 (.phone-dock · 사용자 2026-12-17) */
        <div className="phone-dock">
          <button type="button" onClick={() => setConfirm(true)}
                  className="btn-primary w-full">
            공정 마감
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <div>
            <label className="label" htmlFor={`${uid}-end`}>종료 일시</label>
            <input id={`${uid}-end`} name="ended_at" type="datetime-local" required
                   value={end ?? now} max={now} onChange={(e) => setEnd(e.target.value)}
                   className="input tnum text-base" />
          </div>
          {/*
            * 종료 날이 작업일보다 뒤면 마감이 끝나는 일차로 옮긴다 (0148). 종이를 뒤에 옮겨 적을 때
            * 종료 칸이 «지금» 인 채로 마감하면 엉뚱한 일차로 간다 (사용자 2026-11-20 포장 11-20 → 17일차).
            */}
          {(end ?? now).slice(0, 10) > rec.work_date && (
            <p className="rounded-md border border-warn/40 bg-warn-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
              종료 날(<b className="tnum">{(end ?? now).slice(0, 10)}</b>)이 작업일(<b className="tnum">{rec.work_date}</b>)보다
              뒤입니다. 마감하면 <b>끝난 날의 일차</b>로 옮겨집니다. 종이를 옮겨 적는 중이면 종료 일시를 종이대로 고치십시오.
            </p>
          )}
          <p className="rounded-md bg-canvas px-3 py-2.5 text-sm leading-relaxed text-ink">
            <b>{chem(op.name)}</b>을 위 종료 일시로 마감합니다.
            마감 후에도 일차를 마감하기 전이면 기록서 칸과 자재를 더 적을 수 있습니다.
            {empty > 0 && (
              <span className="mt-1 block font-semibold text-warn">
                기록서 빈 노란 칸이 {empty}곳 남아 있습니다. 해당 없는 칸이면 그대로 마감해도 됩니다.
              </span>
            )}
          </p>
          <div className="flex gap-2">
            <button type="submit" disabled={pending} className="btn-primary flex-1">
              {pending ? '마감하는 중' : '마감한다'}
            </button>
            <button type="button" onClick={() => (onCancel ? onCancel() : setConfirm(false))}
                    className="btn-ghost flex-1">
              닫기
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
