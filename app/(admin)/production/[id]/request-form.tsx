'use client';

/* ---------------------------------------------------------------------------
   작업요청 옮겨 적기 (F705-01 Rev.02 · 사용자 2026-11-11)

   종이 작업요청 및 지시서의 1 · 2 · 3 을 그 칸 차례대로 옮겨 적는다. 서명과
   수신확인은 종이에 한다. 처음 열 때는 시스템이 아는 제품명을 첫 줄에 미리 둔다.
--------------------------------------------------------------------------- */
import Link from 'next/link';
import { useId, useState } from 'react';
import { useActionState } from '@/components/keep-form';
import type { FormState } from '@/lib/forms';
import { Msg } from '@/components/ui';
import { Dialog, useDialog } from '@/components/dialog';
import { saveWorkRequest } from './request-actions';
import { linkWorkOrder } from '../requests/actions';
import { InfoLine } from '@/components/info-tip';
import { REQUEST_PURPOSES } from '@/lib/request-ledger';

export interface ReqValue {
  request_dept: string | null; requester: string | null;
  purpose: string | null; purpose_note: string | null; urgent: boolean;
  lines: { product?: string; model?: string; qty?: string; due?: string; note?: string }[];
  notes: string | null; complete_by: string | null; instruction: string | null;
  /** 이어진 요청 (0201 요청 대장). 없으면 저장할 때 새 요청을 만들어 잇는다 */
  request_id?: string | null; request_no?: string | null;
}

/* F705 작업목적은 lib/request-ledger 한 곳에 (전수 감사 C-15) */
const PURPOSES = REQUEST_PURPOSES;

export default function WorkRequestForm({ woId, woNo, value, productName }: {
  woId: string; woNo: string; value: ReqValue | null;
  /** 처음 열 때 첫 줄 제품명에 미리 둔다 */
  productName: string;
}) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(saveWorkRequest, {});
  const { open, setOpen } = useDialog(state);
  const [purpose, setPurpose] = useState(value?.purpose ?? '');
  const [urgent, setUrgent] = useState(!!value?.urgent);
  const lines = Array.from({ length: 5 }, (_, i) =>
    value?.lines?.[i] ?? (i === 0 && !value ? { product: productName } : {}));

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-quiet">
        {value ? '작업요청 고치기' : '작업요청 옮겨 적기'}
      </button>
      {value?.request_id && (
        <Link href={`/production/requests/${value.request_id}`} className="btn-quiet font-mono">{value.request_no}</Link>
      )}
      <Dialog open={open} onClose={() => setOpen(false)} wide
              title="작업요청 옮겨 적기"
              note={<>F705-01 작업요청 및 지시서 · 지시서 <span className="font-mono">{woNo}</span>
                    {value?.request_no ? <> · 요청 <span className="font-mono">{value.request_no}</span></> : null}</>}>
        <form action={action} className="space-y-4">
          <input type="hidden" name="work_order_id" value={woId} />
          <input type="hidden" name="purpose" value={purpose} />
          <input type="hidden" name="urgent" value={urgent ? '1' : '0'} />

          <InfoLine>
            종이 작업요청 및 지시서에 요청자가 적은 것을 그대로 옮겨 적습니다. 작업 지시서 인쇄 첫 장에
            파란 글씨로 나갑니다. 서명 · 수신확인은 종이에 합니다. 고친 사실은 감사추적에 남습니다.
            {value?.request_no
              ? <> 요청부서 · 요청자 · 목적 · 품목 · 특이사항은 요청 {value.request_no} 에 적혀, 그 요청에 이어진 다른 지시서에도 같이 나갑니다.</>
              : <> 저장하면 요청 대장에 새 요청으로 올라가고 이 지시에 이어집니다.</>}
          </InfoLine>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor={`${uid}-dept`}>요청부서</label>
              <input id={`${uid}-dept`} name="request_dept" defaultValue={value?.request_dept ?? ''}
                     autoComplete="off" placeholder="예: 품질팀" className="input" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-who`}>담당자 (요청자)</label>
              <input id={`${uid}-who`} name="requester" defaultValue={value?.requester ?? ''}
                     autoComplete="off" className="input" />
            </div>
          </div>

          <div>
            <span className="label">작업목적</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {PURPOSES.map((p) => (
                <button key={p.code} type="button" onClick={() => setPurpose(purpose === p.code ? '' : p.code)}
                        className={`chip ${purpose === p.code ? 'bg-brand text-on-accent' : 'bg-surface text-muted'}`}>
                  {purpose === p.code ? '■' : '□'} {p.label}
                </button>
              ))}
              {purpose === 'OTHER' && (
                <input name="purpose_note" defaultValue={value?.purpose_note ?? ''} autoComplete="off"
                       aria-label="기타 내용" placeholder="기타 ( ) 안의 말" className="input min-w-0 flex-1" />
              )}
            </div>
          </div>

          <div>
            <span className="label">작업구분</span>
            <div className="flex gap-1.5">
              <button type="button" onClick={() => setUrgent(false)}
                      className={`chip ${!urgent ? 'bg-brand text-on-accent' : 'bg-surface text-muted'}`}>
                {!urgent ? '■' : '□'} 일반 생산
              </button>
              <button type="button" onClick={() => setUrgent(true)}
                      className={`chip ${urgent ? 'bg-brand text-on-accent' : 'bg-surface text-muted'}`}>
                {urgent ? '■' : '□'} 긴급 생산
              </button>
            </div>
          </div>

          <div>
            <span className="label">요청 품목 (양식 다섯 줄)</span>
            <div className="space-y-1.5">
              {lines.map((l, i) => (
                <div key={i} className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
                  <input name={`product_${i}`} defaultValue={l.product ?? ''} autoComplete="off"
                         aria-label={`${i + 1}줄 제품명`} placeholder={`${i + 1} 제품명`} className="input" />
                  <input name={`model_${i}`} defaultValue={l.model ?? ''} autoComplete="off"
                         aria-label={`${i + 1}줄 모델명`} placeholder="PD10182025" className="input font-mono" />
                  <input name={`qty_${i}`} defaultValue={l.qty ?? ''} autoComplete="off"
                         aria-label={`${i + 1}줄 요청수량`} placeholder="요청수량 (예: 20 EA)" className="input" />
                  <input name={`due_${i}`} defaultValue={l.due ?? ''} autoComplete="off"
                         aria-label={`${i + 1}줄 요청기한`} placeholder="요청기한" className="input" />
                  <input name={`note_${i}`} defaultValue={l.note ?? ''} autoComplete="off"
                         aria-label={`${i + 1}줄 비고`} placeholder="비고" className="input" />
                </div>
              ))}
            </div>
          </div>

          <div>
            <label className="label" htmlFor={`${uid}-notes`}>2 특이사항 및 요구사항</label>
            <textarea id={`${uid}-notes`} name="notes" defaultValue={value?.notes ?? ''} rows={3}
                      className="input min-h-20 w-full py-2" />
          </div>

          {/*
            * 3 은 종이 칸 차례대로 위아래로 놓는다 - 완료예정일, 그 아래 지시사항.
            * 날짜 칸과 여러 줄 칸을 한 줄에 나란히 두면 높이가 어긋나 보였다
            * (사용자 2026-11-20 «사이즈 좀 다듬어줘봐라»). 날짜 칸은 날짜만큼의 폭,
            * 지시사항은 2 특이사항과 같은 크기.
            */}
          <div>
            <label className="label" htmlFor={`${uid}-due`}>3 완료예정일</label>
            <input id={`${uid}-due`} name="complete_by" type="date" defaultValue={value?.complete_by ?? ''}
                   className="input tnum w-full sm:w-48" />
          </div>
          <div>
            <label className="label" htmlFor={`${uid}-ins`}>3 생산팀 검토 &amp; 지시사항</label>
            <textarea id={`${uid}-ins`} name="instruction" defaultValue={value?.instruction ?? ''} rows={3}
                      className="input min-h-20 w-full py-2" />
          </div>

          <Msg state={state} />
          <button type="submit" disabled={pending} className="btn-primary">
            {pending ? '저장하는 중' : '저장'}
          </button>
        </form>
      </Dialog>
    </>
  );
}

/* ---------------------------------------------------------------------------
   이 지시를 열린 요청에 잇기 (0201 요청 대장). 이으면 작업 지시서 첫 장에 그 요청이 나간다.
--------------------------------------------------------------------------- */
export function LinkRequestForm({ woId, options }: { woId: string; options: { id: string; label: string }[] }) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(linkWorkOrder, {});
  const { open, setOpen } = useDialog(state);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-quiet">요청 잇기</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="요청 잇기">
        <form action={action} className="space-y-4">
          <input type="hidden" name="work_order_id" value={woId} />
          <div>
            <label className="label" htmlFor={`${uid}-req`}>열린 요청</label>
            <select id={`${uid}-req`} name="id" required className="input">
              <option value="">요청을 고르십시오</option>
              {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
            <InfoLine className="mt-1">
              이으면 작업 지시서 첫 장에 그 요청이 나갑니다. 새 요청이면 «작업요청 옮겨 적기» 로 적습니다.
            </InfoLine>
          </div>
          <Msg state={state} />
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
            <button type="submit" disabled={pending} className="btn-primary flex-1">{pending ? '잇는 중' : '요청에 잇는다'}</button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
