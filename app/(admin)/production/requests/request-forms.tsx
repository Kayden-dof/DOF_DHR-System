'use client';

/* ---------------------------------------------------------------------------
   요청 대장 폼 (0201 · 사용자 2026-12-03 «A F705 올리기»)

   F705 작업요청서 1 · 2번 칸(요청부서 · 요청자 · 목적 · 긴급 · 품목 다섯 줄 · 특이사항)을 종이 그대로 옮겨 적는다.
   3번 칸(완료예정일 · 지시사항)은 지시마다라 배치 화면의 «작업요청» 에서 적는다.
--------------------------------------------------------------------------- */
import { useEffect, useId } from 'react';
import { useActionState } from '@/components/keep-form';
import { useRouter } from 'next/navigation';
import type { FormState } from '@/lib/forms';
import { REQUEST_PURPOSES } from '@/lib/request-ledger';
import { Msg } from '@/components/ui';
import { Dialog, useDialog } from '@/components/dialog';
import { InfoLine } from '@/components/info-tip';
import {
  createRequest, updateRequest, linkWorkOrder, unlinkWorkOrder, addHandover, cancelHandover, closeRequest,
} from './actions';

export interface RequestValue {
  id: string; request_no: string; received_on: string;
  request_dept: string | null; requester: string | null; purpose: string | null; purpose_note: string | null;
  urgent: boolean; notes: string | null;
  lines: { product?: string; model?: string; qty?: string; due?: string; note?: string }[];
}
export interface WoOpt { id: string; label: string }
export interface LotOpt { id: string; label: string; mine: boolean }


/** F705 1 · 2번 칸과 접수일 */
function RequestFields({ value, today }: { value: RequestValue | null; today: string }) {
  const uid = useId();
  const lines = Array.from({ length: 5 }, (_, i) => value?.lines?.[i] ?? {});
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor={`${uid}-on`}>접수일</label>
          <input id={`${uid}-on`} name="received_on" type="date" required defaultValue={value?.received_on ?? today}
                 className="input tnum" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-dept`}>요청부서</label>
          <input id={`${uid}-dept`} name="request_dept" defaultValue={value?.request_dept ?? ''} autoComplete="off"
                 placeholder="예: 품질부서" className="input" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-who`}>담당자 (요청자)</label>
          <input id={`${uid}-who`} name="requester" defaultValue={value?.requester ?? ''} autoComplete="off" className="input" />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor={`${uid}-pp`}>작업목적</label>
          <select id={`${uid}-pp`} name="purpose" defaultValue={value?.purpose ?? ''} className="input">
            <option value="">고르지 않음</option>
            {REQUEST_PURPOSES.map((p) => <option key={p.code} value={p.code}>{p.label}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-ppn`}>기타 목적</label>
          <input id={`${uid}-ppn`} name="purpose_note" defaultValue={value?.purpose_note ?? ''} autoComplete="off"
                 placeholder="작업목적이 기타일 때" className="input" />
        </div>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" name="urgent" value="1" defaultChecked={!!value?.urgent} /> 긴급 생산
        </label>
      </div>
      <div>
        <span className="label">요청 품목 <span className="text-faint">(형명이 없으면 크기 · 개수를 비고에)</span></span>
        <div className="space-y-1.5">
          {lines.map((l, i) => (
            <div key={i} className="grid gap-1.5 sm:grid-cols-[1fr_9rem_5rem_7rem_1fr]">
              <input aria-label={`${i + 1}째 줄 제품명`} name={`product_${i}`} defaultValue={l.product ?? ''} placeholder="제품명" autoComplete="off" className="input" />
              <input aria-label={`${i + 1}째 줄 형명`} name={`model_${i}`} defaultValue={l.model ?? ''} placeholder="형명" autoComplete="off" className="input font-mono" />
              <input aria-label={`${i + 1}째 줄 수량`} name={`qty_${i}`} defaultValue={l.qty ?? ''} placeholder="수량" autoComplete="off" className="input tnum" />
              <input aria-label={`${i + 1}째 줄 납기`} name={`due_${i}`} defaultValue={l.due ?? ''} placeholder="납기" autoComplete="off" className="input tnum" />
              <input aria-label={`${i + 1}째 줄 비고`} name={`note_${i}`} defaultValue={l.note ?? ''} placeholder="비고 (예: 3x3 2개)" autoComplete="off" className="input" />
            </div>
          ))}
        </div>
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-notes`}>특이사항 및 요구사항</label>
        <textarea id={`${uid}-notes`} name="notes" rows={2} defaultValue={value?.notes ?? ''} className="input" />
      </div>
    </>
  );
}

export function NewRequestForm({ today }: { today: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(createRequest, {});
  const { open, setOpen } = useDialog(state);
  const router = useRouter();
  useEffect(() => { if (state.ok && state.href) router.push(state.href); }, [state, router]);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-primary">요청 등록</button>
      <Dialog open={open} onClose={() => setOpen(false)} wide title="요청 등록" note="F705-01 작업요청 및 지시서">
        <form action={action} className="space-y-4">
          <InfoLine>
            종이 작업요청서의 1 · 2 를 옮겨 적습니다. 번호는 접수일로 붙고 바뀌지 않습니다. 배치는 등록한 뒤 이 요청에서 냅니다.
          </InfoLine>
          <RequestFields value={null} today={today} />
          <Msg state={state} />
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
            <button type="submit" disabled={pending} className="btn-primary flex-1">{pending ? '등록하는 중' : '요청을 등록한다'}</button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

/** printed: 이어진 지시 중 지시서를 인쇄한 수 · linked: 이어진 지시 수 */
export function EditRequestForm({ value, today, linked, printed }: {
  value: RequestValue; today: string; linked: number; printed: number;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(updateRequest, {});
  const { open, setOpen } = useDialog(state);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-quiet">요청 고치기</button>
      <Dialog open={open} onClose={() => setOpen(false)} wide title="요청 고치기"
              note={<span className="font-mono">{value.request_no}</span>}>
        <form action={action} className="space-y-4">
          <input type="hidden" name="id" value={value.id} />
          {printed > 0 && (
            <p className="qd-notice block" data-tone="warning" role="note">
              이어진 지시 {linked}건 중 인쇄한 {printed}건의 첫 장이 바뀝니다. 고친 뒤 그 지시서를 다시 인쇄하십시오.
            </p>
          )}
          <RequestFields value={value} today={today} />
          <Msg state={state} />
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
            <button type="submit" disabled={pending} className="btn-primary flex-1">{pending ? '고치는 중' : '요청을 고친다'}</button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

export function LinkForm({ id, options }: { id: string; options: WoOpt[] }) {
  const [state, action, pending] = useActionState<FormState, FormData>(linkWorkOrder, {});
  const { open, setOpen } = useDialog(state);
  const uid = useId();
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-quiet">배치 잇기</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="배치 잇기">
        <form action={action} className="space-y-4">
          <input type="hidden" name="id" value={id} />
          <div>
            <label className="label" htmlFor={`${uid}-wo`}>이미 낸 배치</label>
            <select id={`${uid}-wo`} name="work_order_id" required className="input" disabled={options.length === 0}>
              <option value="">{options.length === 0 ? '이을 수 있는 배치가 없습니다' : '배치를 고르십시오'}</option>
              {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
            <InfoLine className="mt-1">
              다른 요청에 이어지지 않은 배치만 나옵니다. 이으면 그 작업 지시서 첫 장에 이 요청이 나갑니다.
            </InfoLine>
          </div>
          <Msg state={state} />
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
            <button type="submit" disabled={pending || options.length === 0} className="btn-primary flex-1">
              {pending ? '잇는 중' : '배치를 잇는다'}
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

export function UnlinkForm({ id, linkId, batchNo }: { id: string; linkId: string; batchNo: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(unlinkWorkOrder, {});
  const { open, setOpen } = useDialog(state);
  const uid = useId();
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="qd-text-action">이음 풀기</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="이음 풀기" note={<span className="font-mono">{batchNo}</span>}>
        <form action={action} className="space-y-4">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="link_id" value={linkId} />
          <div>
            <label className="label" htmlFor={`${uid}-why`}>사유</label>
            <input id={`${uid}-why`} name="reason" required className="input" placeholder="예: 다른 요청의 배치" />
            <p className="mt-1 text-xs leading-relaxed text-muted">풀면 그 작업 지시서 첫 장에서 이 요청이 빠집니다.</p>
          </div>
          <Msg state={state} />
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
            <button type="submit" disabled={pending} className="btn-primary flex-1">{pending ? '푸는 중' : '이음을 푼다'}</button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

export function HandoverForm({ id, lots, today, receiver }: {
  id: string; lots: LotOpt[]; today: string; receiver: string | null;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(addHandover, {});
  const { open, setOpen } = useDialog(state);
  const uid = useId();
  const mine = lots.filter((l) => l.mine);
  const other = lots.filter((l) => !l.mine);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-quiet">인계 더하기</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="인계 더하기">
        <form action={action} className="space-y-4">
          <input type="hidden" name="id" value={id} />
          <div>
            <label className="label" htmlFor={`${uid}-lot`}>제품 로트</label>
            <select id={`${uid}-lot`} name="product_lot_id" required className="input" disabled={lots.length === 0}>
              <option value="">{lots.length === 0 ? '인계할 수 있는 로트가 없습니다' : '로트를 고르십시오'}</option>
              {mine.length > 0 && (
                <optgroup label="이 요청에 이어진 배치">
                  {mine.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
                </optgroup>
              )}
              {other.length > 0 && (
                <optgroup label="요청 형명의 다른 로트">
                  {other.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
                </optgroup>
              )}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label" htmlFor={`${uid}-qty`}>수량 (개)</label>
              <input id={`${uid}-qty`} name="qty" type="number" min={1} step={1} required className="input tnum" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-to`}>받은 사람</label>
              <input id={`${uid}-to`} name="receiver" required defaultValue={receiver ?? ''} autoComplete="off" className="input" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-on`}>인계일</label>
              <input id={`${uid}-on`} name="handed_on" type="date" required defaultValue={today} className="input tnum" />
            </div>
          </div>
          <div>
            <label className="label" htmlFor={`${uid}-note`}>메모</label>
            <input id={`${uid}-note`} name="note" autoComplete="off" className="input" />
          </div>
          <p className="qd-notice block" data-tone="warning" role="note">인계하면 그 로트의 남은 수량이 줄어듭니다.</p>
          <Msg state={state} />
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
            <button type="submit" disabled={pending || lots.length === 0} className="btn-primary flex-1">
              {pending ? '적는 중' : '인계를 적는다'}
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

export function CancelHandoverForm({ id, handoverId, label }: { id: string; handoverId: string; label: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(cancelHandover, {});
  const { open, setOpen } = useDialog(state);
  const uid = useId();
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="qd-text-action">취소</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="인계 취소" note={label}>
        <form action={action} className="space-y-4">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="handover_id" value={handoverId} />
          <div>
            <label className="label" htmlFor={`${uid}-why`}>사유</label>
            <input id={`${uid}-why`} name="reason" required className="input" placeholder="예: 수량을 잘못 적음" />
            <p className="mt-1 text-xs leading-relaxed text-muted">취소하면 그 로트의 남은 수량이 돌아옵니다. 인계 기록은 취소된 채 남습니다.</p>
          </div>
          <Msg state={state} />
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
            <button type="submit" disabled={pending} className="btn-primary flex-1">{pending ? '취소하는 중' : '인계를 취소한다'}</button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

export function CloseForm({ id, cancel = false }: { id: string; cancel?: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(closeRequest, {});
  const { open, setOpen } = useDialog(state);
  const uid = useId();
  const title = cancel ? '요청 취소' : '요청 닫기';
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-ghost">{title}</button>
      <Dialog open={open} onClose={() => setOpen(false)} title={title}>
        <form action={action} className="space-y-4">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="status" value={cancel ? 'CANCELLED' : 'DONE'} />
          <div>
            <label className="label" htmlFor={`${uid}-why`}>{cancel ? '취소 사유' : '메모'}</label>
            <input id={`${uid}-why`} name="reason" required={cancel} className="input"
                   placeholder={cancel ? '예: 요청 철회' : '예: 20개 인계로 마침'} />
          </div>
          <p className="qd-notice block" data-tone="warning" role="note">
            {cancel ? '취소한 요청은 다시 열 수 없습니다.' : '닫은 요청은 다시 열 수 없고, 배치를 잇거나 인계를 더할 수 없습니다.'}
          </p>
          <Msg state={state} />
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
            <button type="submit" disabled={pending} className="btn-primary flex-1">
              {pending ? '닫는 중' : cancel ? '요청을 취소한다' : '요청을 닫는다'}
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
