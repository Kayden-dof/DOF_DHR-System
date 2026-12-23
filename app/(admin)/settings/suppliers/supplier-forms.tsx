'use client';

import { useId } from 'react';
import { useActionState } from '@/components/keep-form';
import { isPastKST } from '@/lib/kst';
import { fmtDate } from '@/lib/fmt';
import { SUPPLIER_STATUS, type FormState } from '@/lib/forms';
import { Msg, Tag } from '@/components/ui';
import { InfoTip, InfoLine } from '@/components/info-tip';
import { Unblock } from '@/components/unblock';
import type { Fix } from '@/lib/unblock';
import { Dialog, useDialog } from '@/components/dialog';
import { useFormWindow, WindowClose } from '@/components/form-window';
import { saveSupplier, savePrice, saveShelfLife, approveSupplier } from './actions';

export interface SupplierRow {
  id: string; code: string; name: string; status: string;
  approved_until: string | null;
  contact_name: string | null; contact_phone: string | null; contact_email: string | null;
  biz_no: string | null; address: string | null; payment_terms: string | null; note: string | null;
  item_count: number; lot_count: number;
}

export interface ItemOption { id: string; code: string; name: string; usage_uom: string; type: string }

const statusOf = (c: string) => SUPPLIER_STATUS.find((s) => s.code === c);

function Fields({ s }: { s?: SupplierRow }) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {!s && (
        <div>
          <label className="label" htmlFor={`${uid}-code`}>공급자 코드</label>
          <input id={`${uid}-code`} name="code" required autoComplete="off" placeholder="SUP-001"
                 className="input font-mono" />
        </div>
      )}
      <div className={s ? 'lg:col-span-2' : ''}>
        <label className="label" htmlFor={`${uid}-name`}>상호</label>
        <input id={`${uid}-name`} name="name" required defaultValue={s?.name} autoComplete="off" className="input" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-status`}>승인 상태</label>
        <select id={`${uid}-status`} name="status" defaultValue={s?.status ?? 'PENDING'} className="input">
          {SUPPLIER_STATUS.map((x) => <option key={x.code} value={x.code}>{x.label}</option>)}
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-approved_until`}>승인 만료일</label>
        <input id={`${uid}-approved_until`} name="approved_until" type="date" defaultValue={s?.approved_until ?? ''}
               className="input tnum" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-contact_name`}>담당자</label>
        <input id={`${uid}-contact_name`} name="contact_name" defaultValue={s?.contact_name ?? ''} className="input" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-contact_phone`}>연락처</label>
        <input id={`${uid}-contact_phone`} name="contact_phone" defaultValue={s?.contact_phone ?? ''} className="input tnum" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-contact_email`}>이메일</label>
        <input id={`${uid}-contact_email`} name="contact_email" type="email" defaultValue={s?.contact_email ?? ''} className="input" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-biz_no`}>사업자번호</label>
        <input id={`${uid}-biz_no`} name="biz_no" defaultValue={s?.biz_no ?? ''} className="input tnum" />
      </div>
      <div className="lg:col-span-2">
        <label className="label" htmlFor={`${uid}-address`}>주소</label>
        <input id={`${uid}-address`} name="address" defaultValue={s?.address ?? ''} className="input" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-payment_terms`}>결제 조건</label>
        <input id={`${uid}-payment_terms`} name="payment_terms" defaultValue={s?.payment_terms ?? ''} className="input" />
      </div>
      <div className="lg:col-span-4">
        <label className="label" htmlFor={`${uid}-note`}>비고</label>
        <input id={`${uid}-note`} name="note" defaultValue={s?.note ?? ''} className="input" />
      </div>

      {/*
        * 왜 바꾸는가. 고칠 때만 묻는다 - 새로 등록하는 것은 만든 것 자체가
        * 사유다 (3차 검수 결함 7).
        *
        * 감사추적에 남는다. 비워 두어도 저장되지만, 나중에 "이 공급자는 왜
        * 정지되었나" 를 물었을 때 답이 없다.
        */}
      {s && (
        <div className="lg:col-span-4 has-tip">
          <label className="label" htmlFor={`why-${s.id}`}>변경 사유</label>
          <input id={`why-${s.id}`} name="change_reason" className="input"
                 placeholder="예: 정기 재평가 결과 · 실사 지적 · 계약 갱신" />
          <InfoTip label="변경 사유">
            감사추적에 함께 남습니다. 비워 두어도 저장됩니다.
          </InfoTip>
        </div>
      )}
    </div>
  );
}

export function NewSupplierForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(saveSupplier, {});
  const { open, setOpen } = useDialog(state);

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn-primary">공급자 등록</button>
      <Dialog open={open} onClose={() => setOpen(false)} wide title="공급자 등록">
        <form action={action}>
      <Fields />
      <InfoLine className="mt-3">
        미승인 공급자의 자재도 등록과 사용을 막지 않습니다. 작업 지시 발행 화면에서
        <b className="text-ink"> 경고로만 </b>표시합니다. 차단은 S01~S05 다섯 가지뿐입니다.
      </InfoLine>
      <Msg state={state} />
      <div className="mt-4 flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">등록</button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
      </div>
        </form>
      </Dialog>
    </>
  );
}

/*
 * 미승인 · 정지 공급자를 목록에서 바로 승인한다 (사용자 2026-11-25 «승인하는 버튼 어디있는데» · «생산 관리자도»).
 * 되돌리기는 «수정» 에서.
 */
function ApproveButton({ id }: { id: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(approveSupplier, {});
  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={id} />
      <button type="submit" disabled={pending} className="qd-text-action whitespace-nowrap font-semibold text-brand">
        {pending ? '승인하는 중' : '승인'}
      </button>
      {state.error && <span role="alert" className="ml-2 text-xs text-danger">{state.error}</span>}
    </form>
  );
}

export function SupplierRowView({ s, writable = true, canApprove = false }: {
  s: SupplierRow;
  /** 이 세션이 쓸 수 있는가. 못 쓰면 수정 단추를 그리지 않는다 */
  writable?: boolean;
  /** 생산관리자 · 시스템관리자 - 미승인 줄에 «승인» 단추 */
  canApprove?: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveSupplier, {});
  const { open, setOpen } = useDialog(state);
  const st = statusOf(s.status);
  /* 날짜는 글자끼리 견준다. Date 로 바꾸면 자정 언저리에 하루 어긋난다 (lib/kst) */
  const expired = isPastKST(s.approved_until);

  return (
    <>
      <tr>
        <td className="td font-mono font-semibold">{s.code}</td>
        <td className="td">{s.name}</td>
        <td className="td">
          <Tag tone={st?.tone ?? 'quiet'}>{st?.label ?? s.status}</Tag>
          {expired && <span className="ml-1.5"><Tag tone="danger">승인 만료</Tag></span>}
        </td>
        <td className="td tnum text-muted">{fmtDate(s.approved_until)}</td>
        <td className="td text-muted">
          {s.contact_name}
          {s.contact_phone ? ` · ${s.contact_phone}` : ''}
        </td>
        <td className="td tnum text-right text-muted">{s.lot_count || ''}</td>
        {writable && (
          <td className="td text-right">
            <span className="inline-flex items-center gap-3">
              {canApprove && s.status !== 'APPROVED' && <ApproveButton id={s.id} />}
              <button onClick={() => setOpen(true)} className="qd-text-action">
                고치기
              </button>
            </span>
          </td>
        )}
      </tr>
      <Dialog open={open} onClose={() => setOpen(false)} wide
              title="공급자 고치기"
              note={<><span className="font-mono">{s.code}</span> · {s.name}</>}>
        <form action={action}>
          <input type="hidden" name="id" value={s.id} />
          <Fields s={s} />
          <Msg state={state} />
          <div className="mt-3">
            <button type="submit" disabled={pending} className="btn-primary w-full">
              {pending ? '저장하는 중' : '저장'}
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

/* -------------------------------------------------------------------------- */

export function PriceForm({ items, suppliers, today }: {
  items: ItemOption[]; suppliers: SupplierRow[]; today: string;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(savePrice, {});
  useFormWindow(state);
  /*
   * 품목 · 공급자에 빈 선택지를 둔다 (UI/UX 검수 2026-11-11 «공급자 select 빈 선택지
   * 없음»). 전에는 첫 품목과 첫 공급자가 조용히 골라져, 단가만 적고 누르면 엉뚱한 짝에
   * 단가가 붙었다. 단가는 이력으로 남아 지워지지 않는다.
   */
  return (
    <form action={action}>
      {/*
        * 단가 · 적용일을 한 칸 안의 작은 격자로 묶어 두었더니, 나란히 선 두 판 안에서 그
        * 칸이 140px 로 줄어 적용일이 «2026» 까지만 보였다 (사용자 2026-11-25). 네 칸을 같은
        * 격자의 칸으로 두고 줄 바꿈은 입력칸 격자 규칙에 맡긴다.
        */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="label" htmlFor={`${uid}-item_id`}>품목</label>
          <select id={`${uid}-item_id`} name="item_id" required defaultValue="" className="input">
            <option value="">선택하십시오</option>
            {items.filter((i) => i.type !== 'FIN').map((i) => (
              <option key={i.id} value={i.id}>{i.code} · {i.name} ({i.usage_uom})</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-supplier_id`}>공급자</label>
          <select id={`${uid}-supplier_id`} name="supplier_id" required defaultValue="" className="input">
            <option value="">선택하십시오</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-price`}>단가</label>
          <input id={`${uid}-price`} name="price" type="number" step="any" min="0" required className="input tnum" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-effective_from`}>적용일</label>
          <input id={`${uid}-effective_from`} name="effective_from" type="date" defaultValue={today} required className="input tnum" />
        </div>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-muted">
        사용 단위 기준 공급가액입니다. 이전 단가는 이력으로 남고 지워지지 않습니다.
      </p>
      <Msg state={state} />
      <div className="mt-4 flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">단가 등록</button>
        <WindowClose />
      </div>
    </form>
  );
}

export function ShelfLifeForm({ items, today, fix, pick }: {
  items: ItemOption[]; today: string;
  /** 완제품 형명이 없을 때 만들러 가는 자리 (lib/unblock.ts) */
  fix?: Fix;
  /** 미리 고를 형명. 품목 고치기 창의 «사용기간 이력으로 바꾸기» 가 실어 보낸다 (?shelf=) */
  pick?: string;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(saveShelfLife, {});
  useFormWindow(state);
  const fin = items.filter((i) => i.type === 'FIN');
  return (
    <form action={action}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="label" htmlFor={`${uid}-item_id`}>완제품 형명</label>
          {/*
            * 빈 선택지 (UI/UX 검수 2026-11-11). 첫 형명이 조용히 골라지면 보고서 번호와
            * 함께 엉뚱한 형명의 사용기간이 바뀐다. 품목 화면에서 넘어왔으면 그 형명이 골라져 있다.
            */}
          <select id={`${uid}-item_id`} name="item_id" required className="input"
                  defaultValue={pick && fin.some((i) => i.id === pick) ? pick : ''}>
            <option value="">선택하십시오</option>
            {fin.map((i) => <option key={i.id} value={i.id}>{i.code} · {i.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-months`}>사용기간(개월)</label>
          <input id={`${uid}-months`} name="months" type="number" min="1" required className="input tnum" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-effective_from`}>적용일</label>
          <input id={`${uid}-effective_from`} name="effective_from" type="date" defaultValue={today} required className="input tnum" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-study_report_no`}>안정성 시험 보고서</label>
          <input id={`${uid}-study_report_no`} name="study_report_no" required autoComplete="off"
                 placeholder="STB-2026-001" className="input font-mono" />
        </div>
        {/*
          * 시험 일자 (7차 감사 2026-09-16).
          *
          * 동작은 처음부터 이 값을 읽어 넣고 있었는데 **칸이 없었다.** 그래서
          * 사용기간 연장의 근거 날짜가 어느 행에도 들어간 적이 없다.
          * 보고서 번호가 서면을 가리키는 고리라면 (§11) 이 날짜는 그 서면이
          * 언제 것인지를 말한다.
          *
          * 비워 두어도 된다. 서면에 날짜가 없는 경우까지 막지 않는다 (§2).
          */}
        <div>
          <label className="label" htmlFor={`${uid}-study_date`}>시험 일자</label>
          <input id={`${uid}-study_date`} name="study_date" type="date"
                 className="input tnum" />
        </div>
      </div>
      <p className="mt-3 rounded-md bg-warn-bg px-3 py-2 text-xs leading-relaxed text-ink">
        <b>이미 만들어진 제품 로트의 유효기한은 바뀌지 않습니다.</b> 유효기한은 로트 생성
        시점 값으로 고정되고 참조한 이력 행도 함께 남습니다. 여기서 등록한 값은
        <b> 이후에 제조번호가 붙는 로트부터 </b>적용됩니다.
      </p>
      <Msg state={state} />
      <div className="mt-4 flex gap-2">
        <button type="submit" disabled={pending || fin.length === 0} className="btn-primary">
          사용기간 등록
        </button>
        <WindowClose />
      </div>
      {fin.length === 0 && (
        <Unblock fix={fix} align="start" className="mt-2"
                 why="사용기간을 붙일 완제품 형명이 없습니다" todo="완제품 형명 만들기" />
      )}
    </form>
  );
}
