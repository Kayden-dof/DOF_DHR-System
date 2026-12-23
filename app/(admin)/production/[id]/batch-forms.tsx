'use client';

import Link from 'next/link';

import { useEffect, useState, useId } from 'react';
import { useActionState } from '@/components/keep-form';
import { PL_STATUS_LABEL, PL_MANUAL_STATUS, type FormState } from '@/lib/forms';
import { Msg, Caution } from '@/components/ui';
import { InfoTip } from '@/components/info-tip';
import { Unblock } from '@/components/unblock';
import type { Fix } from '@/lib/unblock';
import { findModel } from '@/lib/model-find';
import { Dialog, useDialog } from '@/components/dialog';
import {
  cutLot, setLotStatus, deleteLot, cancelWorkOrder, finishWorkOrder, retrievePrint, setWorkOrderNo, forceCorrectReason,
  setBatchNo, setIssuedAt, forceCorrectTimes, setEndOperation,
  recordNonconformity, recordWipNonconformity, endRecordForWorker, cancelNonconformity,
} from '../actions';
import { fixRecord } from '@/app/(work)/work/actions';
import { num, chem } from '@/lib/fmt';
import { nowLocalKST } from '@/lib/kst';

export interface LotRow {
  id: string; lot_no: string; item_code: string; item_name: string;
  qty_produced: number; qty_sample: number; qty_available: number;
  manufactured_on: string; expiry_date: string; status: string;
  location: string | null; shelf_months: number | null; shipped: number;
  rework: number; concession: number; scrap: number;
  /** 요청 대장으로 넘긴 수량 (0201 · v_lot_outflow 0206) */
  handed?: number;
  /** 이 제조번호를 가리키는 기록이 있는가 (0151). 없으면 지울 수 있다 */
  used?: boolean;
}
export interface FinOpt {
  id: string; code: string; name: string;
  /** 형명의 두께 구간. 체계가 정한다 (0075). 체계 밖 코드면 null */
  band: string | null;
  /** UDI-DI (GTIN-14 · 0158) */
  udi?: string | null;
}

/* ---------------------------------------------------------------------------
   재단 분할

   한 배치는 하나의 두께 구간이므로 나올 수 있는 형명이 좁혀진다 (§3 ③).
   두께는 원재료가 정하고 재단에서는 가로x세로만 갈리므로, 이 배치에서 나올 수
   있는 형명은 62 개가 아니라 그 두께의 13 개다.

   그런데 목록은 62 개를 그대로 펼치고 있었다. 재단하는 사람이 두께가 다른
   형명을 고를 수 있고, 목록 첫 줄이 이 배치와 무관한 두께였다. 그래서 이
   배치의 두께 구간을 앞으로 모으고 첫 줄로 세운다.

   다른 두께를 지우지는 않는다. 차단은 S01~S05 뿐이고 (§2) 여기는 그 다섯이
   아니다. 원재료 로트에 두께가 안 적혀 있을 수도 있다. 고를 수는 있게 두되
   고른 것이 이 배치의 두께와 다르면 그 사실만 적는다 (§8.5).
--------------------------------------------------------------------------- */
export function CutForm({ woId, options, today, used, band, cutDate, fix, researchId = null }: {
  woId: string; options: FinOpt[]; today: string; used: Set<string>;
  /** 연구용 샘플 배치면 «연구용 샘플 (형명 없음)» 품목 id - options 끝에 들어 있고, 고르면 크기 메모를 받는다 (0197) */
  researchId?: string | null;
  /** 나눌 형명이 없을 때 만들러 가는 자리 (lib/unblock.ts) */
  fix?: Fix;
  /** 이 배치 원재료 로트의 두께 구간. 예 '1015' */
  band?: string | null;
  /** 재단 공정을 적은 날. 없으면 null - 그때만 오늘로 떨어진다 */
  cutDate?: string | null;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(cutLot, {});
  const [produced, setProduced] = useState('');
  const [sample, setSample] = useState('0');

  /*
   * 제출이 끝나면 칸을 비운다 (4차 감사 E3). 현장 화면과 같은 문제였다 -
   * 제어 입력이라 폼 자동 초기화가 듣지 않아, 형명만 바꾸고 다시 누르면 앞
   * 형명의 수량이 두 번째 제품 로트에 들어간다. qty_produced 는 사후 정정이
   * 불가능하고 그 숫자가 라벨요청서와 편철 표지에 찍힌다.
   */
  useEffect(() => {
    if (state.ok) { setProduced(''); setSample('0'); }
  }, [state]);
  const pool = options.filter((o) => !used.has(o.id));
  /* 연구용 샘플 품목은 두께 묶음에 섞지 않고 따로 둔다 (0197) */
  const rs = researchId ? pool.find((o) => o.id === researchId) : undefined;
  const models = rs ? pool.filter((o) => o.id !== rs.id) : pool;

  /*
   * 두께 구간은 형명 체계가 정한다 (0075). 전에는 여기서 뒤 네 자리를 잘라
   * 썼는데, 그러면 자리 수가 다른 제조소에서 이 화면만 조용히 틀린다.
   */
  const ofBand = band ? models.filter((o) => o.band === band) : [];
  const others = band ? models.filter((o) => o.band !== band) : models;

  const [itemId, setItemId] = useState('');
  /*
   * 형명 · UDI 를 넣으면 그 형명을 고른다 (사용자 2026-11-25 «형명은 입력하면 자동으로 배치되게»). 형명 코드,
   * UDI-DI, 라벨 바코드의 GS1 글((01)…) 모두 받는다. 맞는 형명이 없으면 알린다.
   */
  const [find, setFind] = useState('');
  /* 셈은 현장 재단 · 수주 등록 폼과 한 벌 (lib/model-find.ts) */
  const found = findModel(find, pool);
  useEffect(() => { if (found) setItemId(found.id); }, [found]);
  /*
   * 고르지 않으면 비워 둔다 - 목록 첫 형명이 말없이 제조번호를 받지 않게 (전수 감사 U-05). 고를 것이 하나뿐이거나
   * 이 배치 두께 구간의 형명이 하나뿐이면 그것을 골라 두고 그렇다고 적는다.
   */
  const lone = pool.length === 1 ? pool[0] : ofBand.length === 1 ? ofBand[0] : undefined;
  const picked = pool.find((o) => o.id === itemId) ?? lone;
  const isResearch = !!rs && picked?.id === rs.id;
  const offBand = !!band && !!picked && !isResearch && picked.band !== band;

  const avail = Math.max(0, Number(produced || 0) - Number(sample || 0));

  return (
    <form action={action} className="border-t border-line bg-canvas p-4">
      <input type="hidden" name="work_order_id" value={woId} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="sm:col-span-2 lg:col-span-5">
          <label className="label" htmlFor={`${uid}-find`}>형명 · UDI</label>
          <input id={`${uid}-find`} value={find} onChange={(e) => setFind(e.target.value)} autoComplete="off"
                 placeholder="형명(PD10182025)이나 UDI를 넣거나 라벨 바코드를 읽으십시오"
                 className="input font-mono" />
          {find.trim() && !found && (
            <p className="mt-1 text-xs text-danger">이 제품의 형명 · UDI 가 아닙니다. 아래에서 고르십시오.</p>
          )}
        </div>
        <div className="lg:col-span-2">
          <label className="label" htmlFor={`${uid}-item_id`}>형명</label>
          <select id={`${uid}-item_id`} name="item_id" required className="input"
                  value={picked?.id ?? ''} onChange={(e) => setItemId(e.target.value)}>
            {!lone && <option value="">선택하십시오</option>}
            {ofBand.length > 0 ? (
              <>
                <optgroup label={`이 배치의 두께 구간 ${band}`}>
                  {ofBand.map((o) => (
                    <option key={o.id} value={o.id}>{o.code} · {o.name}{o.udi ? ` · UDI ${o.udi}` : ''}</option>
                  ))}
                </optgroup>
                {others.length > 0 && (
                  <optgroup label="그 밖의 두께">
                    {others.map((o) => (
                      <option key={o.id} value={o.id}>{o.code} · {o.name}{o.udi ? ` · UDI ${o.udi}` : ''}</option>
                    ))}
                  </optgroup>
                )}
              </>
            ) : (
              models.map((o) => <option key={o.id} value={o.id}>{o.code} · {o.name}{o.udi ? ` · UDI ${o.udi}` : ''}</option>)
            )}
            {rs && (
              <optgroup label="연구용 샘플">
                <option value={rs.id}>{rs.name}</option>
              </optgroup>
            )}
          </select>
          {lone && !itemId && !found && (
            <p className="mt-1 text-xs text-muted">
              {pool.length === 1 ? '고를 형명이 하나라 골라 두었습니다' : `두께 구간 ${band} 의 형명이 하나라 골라 두었습니다`}
            </p>
          )}
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-qty_produced`}>생산 수량</label>
          <input id={`${uid}-qty_produced`} name="qty_produced" type="number" min={1} required value={produced}
                 onChange={(e) => setProduced(e.target.value)} className="input tnum" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-qty_sample`}>샘플 수량</label>
          <input id={`${uid}-qty_sample`} name="qty_sample" type="number" min={0} value={sample}
                 onChange={(e) => setSample(e.target.value)} className="input tnum" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-manufactured_on`}>제조일</label>
          <input id={`${uid}-manufactured_on`} name="manufactured_on" type="date"
                 defaultValue={cutDate ?? today} className="input tnum" />
          <p className="mt-1 text-xs leading-relaxed text-muted">
            {cutDate
              ? <>재단을 적은 날로 채웠습니다. 제조번호가 이 날짜로 만들어집니다.</>
              : <>재단 기록이 아직 없어 <b className="text-ink">오늘</b>로 두었습니다.
                 실제 재단한 날이 다르면 고치십시오.</>}
            {' '}<b className="text-ink">제조번호 · 제조일 · 유효기한은 붙고 나면 바꿀 수 없습니다.</b>
          </p>
        </div>
        {isResearch && (
          <div className="sm:col-span-2 lg:col-span-5 has-tip">
            <label className="label" htmlFor={`${uid}-size_note`}>크기 · 개수 메모</label>
            <input id={`${uid}-size_note`} name="size_note" required className="input"
                   placeholder="예: 3x3 2개, 4x6 1개" />
            <InfoTip label="크기 · 개수 메모">
              형명이 없는 크기를 이 로트 하나에 적습니다. 허가 형명과 같은 크기는 그 형명으로 재단하십시오.
            </InfoTip>
          </div>
        )}
      </div>

      {/* 두께가 다른 형명을 골랐다는 사실만 적는다. 막지 않는다 (§8.5) */}
      {offBand && (
        <Caution>
          이 배치의 원재료 두께 구간은 {band} 인데 고른 형명 {picked!.code} 의
          두께 구간은 {picked!.band ?? '알 수 없음'} 입니다.
        </Caution>
      )}

      <p className="mt-2 text-xs leading-relaxed text-muted">
        출하 가능 수량은 <b className="text-ink tnum">{avail}</b>개가 됩니다.
        완제품검사 샘플은 생산 수량에서 빠지며 회수되어도 복귀하지 않습니다.
        유효기한은 지금 시점의 사용기간으로 고정되고, 나중에 사용기간이 바뀌어도
        이 로트에는 소급되지 않습니다.
      </p>

      <Msg state={state} />
      {/* 되돌릴 수 없는 단추 옆 안내 (전수 감사 U-10) */}
      <p className="mt-3 text-xs leading-relaxed text-ink">
        누르면 바로 제조번호가 붙습니다. 형명 · 생산 수량 · 제조일은 붙은 뒤 고칠 수 없습니다.
      </p>
      <div className="mt-2">
        <button type="submit" disabled={pending || pool.length === 0} className="btn-primary">
          제조번호 부여
        </button>
        {pool.length === 0 && (
          <Unblock fix={fix} align="start" className="mt-2"
                   why="이 배치에 더 나눌 완제품 형명이 없습니다" todo="완제품 형명 만들기" />
        )}
      </div>
    </form>
  );
}

/*
 * 쓰지 않은 제조번호 지우기 (0151 · 사용자 2026-11-20 «잘못넣었으면 어떻게 삭제 하는데??»).
 * 그 번호로 적힌 기록(공정 · 인쇄 · 멸균 · 출고 · 부적합 …)이 하나도 없을 때만 보인다.
 * 되돌릴 수 없다 - 번호는 다시 쓰지 않는다. 그래서 무엇이 사라지는지 단추 옆에 적는다.
 */
const LOT_DELETE_WHY = ['형명을 잘못 고름', '수량을 잘못 적음', '두 번 부여함'];

export function LotDeleteForm({ lot, woId }: { lot: LotRow; woId: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(deleteLot, {});
  const { open, setOpen } = useDialog(state);
  const [why, setWhy] = useState('');

  return (
    <>
      <button onClick={() => setOpen(true)} className="qd-text-action">지우기</button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="제조번호 지우기"
        note={<><span className="font-mono">{lot.lot_no}</span> · {lot.item_code}</>}
      >
        <form action={action} className="space-y-3">
          <input type="hidden" name="id" value={lot.id} />
          <input type="hidden" name="work_order_id" value={woId} />
          <input type="hidden" name="reason" value={why} />
          <p className="rounded-md border border-warn/40 bg-warn-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
            이 제조번호로 적힌 기록이 없어 지울 수 있습니다. <b>지우면 되돌릴 수 없고, 이 번호는 다시 쓰지
            않습니다.</b> 지운 사실과 사유는 감사추적에 남습니다.
          </p>
          <div>
            <span className="label">지우는 까닭</span>
            <div className="grid gap-2 sm:grid-cols-3">
              {LOT_DELETE_WHY.map((w) => (
                <button key={w} type="button" onClick={() => setWhy(w)} data-on={why === w} className="tile">
                  <span className="text-sm font-semibold">{w}</span>
                </button>
              ))}
            </div>
          </div>
          <Msg state={state} />
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
            <button type="submit" disabled={pending || !why} className="btn-primary flex-1">
              {pending ? '지우는 중' : '지운다'}
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

export function LotStatusForm({ lot, woId }: { lot: LotRow; woId: string }) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(setLotStatus, {});
  const { open, setOpen } = useDialog(state);
  /* 상태를 바꾸면 사유를 받는다 (전수 감사 F-02) */
  const [status, setStatus] = useState(lot.status);
  const [why, setWhy] = useState('');
  const changed = status !== lot.status;
  /* 출고한 로트는 상태를 바꾸지 않는다 - 지금 상태만 낸다 (F-02) */
  const shipped = lot.status === 'SHIPPED';

  return (
    <>
      <button onClick={() => { setStatus(lot.status); setWhy(''); setOpen(true); }} className="qd-text-action">수정</button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="제품 로트 수정"
        note={<><span className="font-mono">{lot.lot_no}</span> · {lot.item_code}</>}
      >
        <form action={action} className="space-y-3">
          <input type="hidden" name="id" value={lot.id} />
          <input type="hidden" name="work_order_id" value={woId} />
          {/*
            * 손으로 고를 수 있는 상태만 낸다 (UI/UX 검수 2026-11-11).
            *
            * 전에는 모든 상태를 냈다. 그래서 승인자도 승인일도 없이 «출하 승인»
            * 이 되었다. 멸균 중 · 멸균 회수는 멸균 배치의 발송 · 회수가, 출하
            * 승인은 출하 화면의 승인 기록이, 출고 완료는 출고가 바꾼다. 지금
            * 상태는 그대로 둘 수 있게 함께 낸다. 액션도 같은 규칙으로 거른다.
            */}
          <div className="has-tip">
            <label className="label" htmlFor={`${uid}-status`}>상태</label>
            <select id={`${uid}-status`} name="status" value={status} onChange={(e) => setStatus(e.target.value)}
                    className="input">
              {/*
                * 재단 · 포장 · 폐기 사이에서만 오간다 (0202 · 감사 3-2 · 4-10). 멸균 중 · 회수 · 승인 · 출고 완료인
                * 로트를 «포장» 으로 되돌리면 멸균 목록에 다시 올랐다 - 그런 로트는 지금 상태와 폐기만 낸다.
                */}
              {Object.entries(PL_STATUS_LABEL)
                .filter(([c]) => c === lot.status
                  || (!shipped && PL_MANUAL_STATUS.includes(c)
                      && (c === 'DISPOSED' || PL_MANUAL_STATUS.includes(lot.status))))
                .map(([c, l]) => (
                  <option key={c} value={c}>{l}</option>
                ))}
            </select>
            <InfoTip label="상태">
              멸균 중 · 멸균 회수는 멸균 위탁의 발송 · 회수로, 출고 완료는 출고로만 바뀝니다. 출고한 로트는 상태를 바꾸지 않습니다.
            </InfoTip>
          </div>
          {changed && (
            <div>
              <label className="label" htmlFor={`${uid}-reason`}>사유</label>
              <input id={`${uid}-reason`} name="reason" value={why} onChange={(e) => setWhy(e.target.value)}
                     className="input" placeholder="예: 포장 손상으로 폐기" />
            </div>
          )}
          <div>
            <label className="label" htmlFor={`${uid}-location`}>보관 위치</label>
            <input id={`${uid}-location`} name="location" defaultValue={lot.location ?? ''} className="input" />
          </div>
          <Msg state={state} />
          <button type="submit" disabled={pending || (changed && !why.trim())} className="btn-primary w-full">
            {pending ? '저장하는 중' : '저장'}
          </button>
        </form>
      </Dialog>
    </>
  );
}

/* -------------------------------------------------------------------------- */

/** 지시서 번호를 종이 번호로 고친다 (0127). 사유는 감사추적에 남는다 */
export function WoNoForm({ id, current }: { id: string; current: string }) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(setWorkOrderNo, {});
  const [open, setOpen] = useState(false);

  if (!open || state.ok) {
    return (
      <>
        <button type="button" onClick={() => setOpen(true)} className="qd-text-action">고치기</button>
        {state.ok && <Msg state={state} />}
      </>
    );
  }
  return (
    <form action={action} className="mt-2 space-y-2">
      <input type="hidden" name="id" value={id} />
      <div>
        <label className="label" htmlFor={`${uid}-wo_no`}>종이에 적힌 지시서 번호</label>
        <input id={`${uid}-wo_no`} name="wo_no" required defaultValue={current}
               autoComplete="off" className="input font-mono" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-reason`}>사유</label>
        <input id={`${uid}-reason`} name="reason" required autoComplete="off"
               placeholder="종이 작업요청 및 지시서 번호에 맞춤" className="input" />
      </div>
      <Msg state={state} />
      <p className="text-xs leading-relaxed text-ink">
        저장하면 바로 바뀌고 감사추적에 남습니다. 이미 인쇄한 종이에는 옛 번호가 남습니다.
      </p>
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">저장</button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
      </div>
    </form>
  );
}

/** 배치번호를 종이 번호로 고친다 (0131). 기록이 있으면 사유가 있어야 바뀐다 */
export function BatchNoForm({ id, current }: { id: string; current: string }) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(setBatchNo, {});
  const [open, setOpen] = useState(false);

  if (!open || state.ok) {
    return (
      <>
        <button type="button" onClick={() => setOpen(true)} className="qd-text-action">고치기</button>
        {state.ok && <Msg state={state} />}
      </>
    );
  }
  return (
    <form action={action} className="mt-2 space-y-2">
      <input type="hidden" name="id" value={id} />
      <div>
        <label className="label" htmlFor={`${uid}-batch_no`}>종이에 적힌 배치번호</label>
        <input id={`${uid}-batch_no`} name="batch_no" required defaultValue={current}
               autoComplete="off" className="input font-mono" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-reason`}>사유</label>
        <input id={`${uid}-reason`} name="reason" required autoComplete="off"
               placeholder="종이 제조기록서 배치번호에 맞춤" className="input" />
      </div>
      <Msg state={state} />
      <p className="text-xs leading-relaxed text-ink">
        저장하면 바로 바뀌고 감사추적에 남습니다. 이미 인쇄한 종이에는 옛 번호가 남습니다.
      </p>
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">저장</button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
      </div>
    </form>
  );
}

/*
 * 발행 일시 (0141). 늦게 옮겨 적어 입력한 때가 발행일로 들어간 지시서를 종이
 * 지시서의 날짜에 맞춘다. 시스템관리자만 보인다.
 */
export function IssuedAtForm({ id, current }: {
  id: string;
  /** 지금 값. datetime-local 꼴 (YYYY-MM-DDTHH:MM:SS, 한국 시각) */
  current: string;
}) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(setIssuedAt, {});
  const [open, setOpen] = useState(false);

  if (!open || state.ok) {
    return (
      <>
        <button type="button" onClick={() => setOpen(true)} className="qd-text-action">고치기</button>
        {state.ok && <Msg state={state} />}
      </>
    );
  }
  return (
    <form action={action} className="mt-2 space-y-2">
      <input type="hidden" name="id" value={id} />
      <div>
        <label className="label" htmlFor={`${uid}-at`}>종이 지시서의 발행 일시</label>
        <input id={`${uid}-at`} name="issued_at" type="datetime-local" step={1} required
               defaultValue={current} className="input tnum" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-reason`}>사유</label>
        <input id={`${uid}-reason`} name="reason" required autoComplete="off"
               placeholder="종이 작업지시서 승인일에 맞춤" className="input" />
      </div>
      <Caution>
        발행 일시만 바뀌고, 이전 값과 사유가 감사추적에 남습니다.
        이미 적힌 작업일보다 늦은 날로는 고칠 수 없습니다.
        이미 인쇄한 지시서는 바뀌지 않으며, 다시 인쇄하면 고친 일시로 나옵니다.
      </Caution>
      <Msg state={state} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">저장</button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
      </div>
    </form>
  );
}

/*
 * 강제 정정 (0131). 잠긴 기록의 작업일 · 시작 · 종료 시각을 종이 기록에 맞춘다.
 * 비운 칸은 그대로 둔다. 시스템관리자만 보인다.
 */
export function ForceTimesForm({ recordId, woId, workDate, started, ended }: {
  recordId: string; woId: string; workDate: string; started: string; ended: string;
}) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(forceCorrectTimes, {});
  const [open, setOpen] = useState(false);

  if (!open || state.ok) {
    return (
      <>
        <button type="button" onClick={() => setOpen(true)} className="qd-text-action">시각 강제 정정</button>
        {state.ok && <Msg state={state} />}
      </>
    );
  }
  return (
    <form action={action} className="mt-2 space-y-2">
      <input type="hidden" name="process_record_id" value={recordId} />
      <input type="hidden" name="work_order_id" value={woId} />
      <div className="grid gap-2 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor={`${uid}-wd`}>작업일</label>
          <input id={`${uid}-wd`} name="work_date" type="date" defaultValue={workDate} className="input tnum" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-st`}>시작</label>
          <input id={`${uid}-st`} name="started_at" type="datetime-local" defaultValue={started} className="input tnum" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-en`}>종료</label>
          <input id={`${uid}-en`} name="ended_at" type="datetime-local" defaultValue={ended} className="input tnum" />
        </div>
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-why`}>사유</label>
        <input id={`${uid}-why`} name="why" required autoComplete="off"
               placeholder="종이 제조기록서 시각에 맞춤" className="input" />
      </div>
      {/*
        * 저장 단추 옆 안내 (UI/UX 검수 2026-11-11). 전에는 칸만 있고 무엇이 바뀌는지,
        * 남는지, 되돌릴 수 있는지를 말하지 않았다. 잠긴 기록을 고치는 자리다.
        */}
      <Caution>
        잠긴 기록의 작업일 · 시작 · 종료 가운데 적은 칸만 바뀌고, 잠금은 그대로입니다.
        이전 값 · 새 값 · 사유가 정정 내역으로 이 기록 아래에 남습니다.
        <b> 저장하면 되돌릴 수 없습니다.</b> 이미 인쇄한 종이는 바뀌지 않습니다.
      </Caution>
      <Msg state={state} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">저장</button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
      </div>
    </form>
  );
}

/*
 * 마감 전 기록의 일차 · 작업일 · 시각 고치기 (0139 · 사용자 2026-11-20).
 * 생산관리자 · 시스템관리자가 누구의 기록이든 고친다 (현장 화면은 본인 것만).
 * 손댄 칸만 보낸다 - 손대지 않은 시각을 분 단위로 다시 보내면 초가 지워져 고친 것으로 남는다.
 */
export function FixRecordForm({ recordId, woId, dayNo, workDate, started, ended }: {
  recordId: string; woId: string; dayNo: number; workDate: string; started: string; ended: string;
}) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(fixRecord, {});
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(String(dayNo));
  const [wd, setWd] = useState(workDate);
  const [st, setSt] = useState(started);
  const [en, setEn] = useState(ended);

  if (!open || state.ok) {
    return (
      <>
        <button type="button" onClick={() => setOpen(true)} className="qd-text-action">일차 · 시각 고치기</button>
        {state.ok && <Msg state={state} />}
      </>
    );
  }
  return (
    <form action={action} className="mt-2 space-y-2">
      <input type="hidden" name="process_record_id" value={recordId} />
      <input type="hidden" name="work_order_id" value={woId} />
      <input type="hidden" name="day_no" value={day !== String(dayNo) ? day : ''} />
      <input type="hidden" name="work_date" value={wd !== workDate ? wd : ''} />
      <input type="hidden" name="started_at" value={st !== started ? st : ''} />
      <input type="hidden" name="ended_at" value={en !== ended ? en : ''} />
      <div className="grid gap-2 sm:grid-cols-4">
        <div>
          <label className="label" htmlFor={`${uid}-day`}>일차</label>
          <input id={`${uid}-day`} type="number" min={1} step={1} value={day}
                 onChange={(e) => setDay(e.target.value)} className="input tnum" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-wd`}>작업일</label>
          <input id={`${uid}-wd`} type="date" value={wd} onChange={(e) => setWd(e.target.value)} className="input tnum" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-st`}>시작</label>
          <input id={`${uid}-st`} type="datetime-local" value={st} onChange={(e) => setSt(e.target.value)} className="input tnum" />
        </div>
        {ended && (
          <div>
            <label className="label" htmlFor={`${uid}-en`}>종료</label>
            <input id={`${uid}-en`} type="datetime-local" value={en} onChange={(e) => setEn(e.target.value)} className="input tnum" />
          </div>
        )}
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-why`}>사유</label>
        <input id={`${uid}-why`} name="why" required autoComplete="off"
               placeholder="종이 기록서에 맞춤" className="input" />
      </div>
      <Caution>
        바꾼 칸마다 이전 값 · 새 값 · 사유가 이 기록 아래에 남고 지워지지 않습니다.
        마감한 일차로는 옮길 수 없고, 작업 지시 발행일보다 앞선 날짜는 받지 않습니다.
      </Caution>
      <Msg state={state} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">저장</button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
      </div>
    </form>
  );
}

/*
 * 강제 정정 (0128). 일차를 마감해 잠긴 기록의 자재 미사용 사유를 고친다.
 * 잠금은 그대로이고, 이 칸 하나만 사유와 함께 바뀐다. 시스템관리자만 보인다.
 */
export function ForceReasonForm({ recordId, woId, current }: {
  recordId: string; woId: string; current: string;
}) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(forceCorrectReason, {});
  const [open, setOpen] = useState(false);

  if (!open || state.ok) {
    return (
      <>
        <button type="button" onClick={() => setOpen(true)} className="qd-text-action">사유 강제 정정</button>
        {state.ok && <Msg state={state} />}
      </>
    );
  }
  return (
    <form action={action} className="mt-2 w-72 space-y-2 rounded-md border border-warn/40 bg-warn-bg p-3">
      <input type="hidden" name="process_record_id" value={recordId} />
      <input type="hidden" name="work_order_id" value={woId} />
      <Caution>잠긴 기록입니다. 잠금은 그대로 두고 이 칸만 고치며, 정정 내역이 남습니다.</Caution>
      <div>
        <label className="label" htmlFor={`${uid}-value`}>자재 미사용 사유</label>
        <input id={`${uid}-value`} name="value" required defaultValue={current}
               autoComplete="off" className="input" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-why`}>정정 사유</label>
        <input id={`${uid}-why`} name="why" required autoComplete="off"
               placeholder="종이 제조기록서 대조" className="input" />
      </div>
      <Msg state={state} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">정정</button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
      </div>
    </form>
  );
}

export function CancelForm({ id, loaded = 0, lotNo, unit = '장', started = false }: {
  id: string;
  /** 이 지시가 원재료 로트에서 장입한 양 (0193 wo_loaded) */
  loaded?: number;
  lotNo?: string;
  /** 장입 단위 (판의 load_unit) */
  unit?: string;
  /** 공정 기록이 있는가 - 있으면 되돌릴 장수를 0 에서 연다 */
  started?: boolean;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(cancelWorkOrder, {});
  const [open, setOpen] = useState(false);

  if (!open) {
    /* 여는 단추와 닫는 단추가 같은 «취소» 로 반대 뜻이었다 (전수 감사 U-06) */
    return <button onClick={() => setOpen(true)} className="btn-danger">작업 지시 취소…</button>;
  }

  return (
    <form action={action} className="w-full rounded-md border border-danger/30 bg-danger-bg p-3">
      <input type="hidden" name="id" value={id} />
      <p className="text-sm font-semibold text-ink">작업 지시를 취소합니다</p>
      <Caution>
        지시서번호와 배치번호는 소멸하며 재사용하지 않습니다. 번호가 비는 것이 정상이고,
        취소 기록이 그 설명이 됩니다.
      </Caution>
      <div className="mt-2">
        <label className="label" htmlFor={`${uid}-cancelled_reason`}>취소 사유</label>
        <input id={`${uid}-cancelled_reason`} name="cancelled_reason" required autoComplete="off" className="input" />
      </div>
      {loaded > 0 && (
        <div className="mt-2">
          <label className="label" htmlFor={`${uid}-unload`}>재고로 되돌릴 장수 ({unit})</label>
          <input id={`${uid}-unload`} name="unload" type="number" min={0} max={loaded} step={1}
                 defaultValue={started ? 0 : loaded} className="input tnum" />
          <p className="mt-1 text-xs leading-relaxed text-muted">
            장입한 원재료 <b className="tnum text-ink">{loaded}</b>{unit}
            {lotNo && <> (로트 <span className="font-mono">{lotNo}</span>)</>} 가운데 뜯지 않고 남은 것만 적으십시오.
            적은 만큼 그 로트 재고로 돌아가고, 0 이면 재고는 그대로입니다.
            {started && ' 공정 기록이 있는 지시입니다.'}
          </p>
        </div>
      )}
      <Msg state={state} />
      <div className="mt-3 flex gap-2">
        <button type="submit" disabled={pending} className="btn-danger">
          이 작업 지시를 취소한다
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost">
          닫기
        </button>
      </div>
    </form>
  );
}

/*
 * 배치 종료 (UI/UX 검수 2026-11-11 · 2026-11-25).
 *
 * 전에는 «종료하고 편철 표지를 출력하시겠습니까?» 라고 물었다. 종료는 표지를
 * 내지 않고, 되돌리는 자리도 없다. 무엇이 사라지는지와 아직 남은 것을 묻는
 * 자리에 적는다. 남은 것이 있어도 막지 않는다 - 알린다.
 *
 * 머리줄 아래로 노란 띠가 펼쳐지던 것을 확인 창으로 옮겼다 (사용자 2026-11-25 «디자인이 좀 별로»).
 * 되돌릴 수 없는 일이라 그 일 하나만 보이는 자리에서 묻는다 - 로트 수정 · 회수와 같은 Dialog.
 * 창 안의 차례: 지금 상태(남은 것 / 남은 것 없음) → 종료하면 바뀌는 것 → 단추.
 */
export function FinishForm({ id, batchNo, remaining = [], pages = 0, lots = 0, packs = true }: {
  id: string;
  batchNo: string;
  /** 종료 때 재단 완료 로트를 포장 완료로 올리는가 - 재단에서 끝난 연구용 샘플은 아니다 (0197 wo_packs_on_finish) */
  packs?: boolean;
  /** 편철 전에 남은 것 (진행 중 공정 · 남은 로트 · 기록서 미발행 · 제조번호 전). 사실만 센 것 */
  remaining?: string[];
  /** 발행된 기록서 장수 · 제품 로트 수 - 남은 것이 없을 때 무엇을 닫는지 보인다 */
  pages?: number;
  lots?: number;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(finishWorkOrder, {});
  const { open, setOpen } = useDialog(state);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-ghost">배치 종료</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="배치 종료"
              note={<span className="font-mono">{batchNo}</span>}>
        <form action={action} className="space-y-4">
          <input type="hidden" name="id" value={id} />

          {remaining.length > 0 ? (
            <div className="rounded-md border border-warn/40 bg-warn-bg px-3 py-2.5">
              <p className="text-sm font-semibold text-ink">아직 남은 것이 있습니다</p>
              <ul className="mt-1.5 space-y-0.5 text-sm leading-relaxed text-ink">
                {remaining.map((r) => <li key={r}>· {r}</li>)}
              </ul>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">
                막지는 않습니다. 남은 채로 종료하면 편철 표지에 미완료로 찍힙니다.
              </p>
            </div>
          ) : (
            <p className="rounded-md bg-surface-sub px-3 py-2.5 text-sm leading-relaxed text-ink">
              남은 공정 · 미발행 기록서가 없습니다. 기록서 <b className="tnum">{pages}</b>장 · 제품 로트{' '}
              <b className="tnum">{lots}</b>건을 닫습니다.
            </p>
          )}

          <div>
            <p className="text-sm font-semibold text-ink">종료하면 되돌릴 수 없습니다</p>
            <ul className="mt-1 space-y-0.5 text-sm leading-relaxed text-muted">
              <li>· 번호 정정 · 제조번호 부여 · 배치 취소를 더 할 수 없습니다.</li>
              {packs
                ? <li>· 재단 완료인 제품 로트는 포장 완료가 되어 멸균 위탁으로 보낼 수 있습니다.</li>
                : <li>· 연구용 샘플 배치라 제품 로트는 재단 완료 그대로 둡니다.</li>}
              <li>· 다음은 이 화면 아래 «배치 종료와 편철» 의 편철 표지 인쇄입니다.</li>
            </ul>
          </div>

          <Msg state={state} />
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
            <button type="submit" disabled={pending} className="btn-primary flex-1">
              {pending ? '종료하는 중' : '배치를 종료한다'}
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

/* ---------------------------------------------------------------------------
   연구용 샘플 배치의 끝 공정 바꾸기 (0197 · 사용자 2026-12-01 «상황에 따라 끝단을 지정할수 있도록»)

   사유는 감사추적에 남는다. 이미 기록된 공정보다 앞으로 당기기 · 다른 판의 공정 · 종료 뒤는 DB 가 막는다.
--------------------------------------------------------------------------- */
export function EndOperationForm({ id, ops, current }: {
  id: string;
  ops: { id: string; seq: number; name: string }[];
  current: string | null;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(setEndOperation, {});
  const { open, setOpen } = useDialog(state);
  const uid = useId();

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-quiet">끝 공정 바꾸기</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="끝 공정 바꾸기">
        <form action={action} className="space-y-4">
          <input type="hidden" name="id" value={id} />
          <div className="has-tip">
            <label className="label" htmlFor={`${uid}-end`}>끝 공정</label>
            <select id={`${uid}-end`} name="end_operation_id" required defaultValue={current ?? ''} className="input">
              {ops.map((o) => <option key={o.id} value={o.id}>{o.seq}. {chem(o.name)}</option>)}
            </select>
            <InfoTip label="끝 공정">
              이미 기록한 공정보다 앞으로는 당길 수 없습니다. 멸균 위탁까지 보내려면 마지막 공정을 끝으로 고르십시오.
            </InfoTip>
          </div>
          <div>
            <label className="label" htmlFor={`${uid}-reason`}>사유</label>
            <input id={`${uid}-reason`} name="reason" required className="input" placeholder="예: 포장 상태까지 보기로 함" />
          </div>
          <Msg state={state} />
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
            <button type="submit" disabled={pending} className="btn-primary flex-1">
              {pending ? '바꾸는 중' : '끝 공정을 바꾼다'}
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

/* ---------------------------------------------------------------------------
   기록서 인쇄로 가는 길

   여는 것은 미리보기다 (2026-09-16). 잠그는 것은 그 화면의 인쇄 단추이고,
   잠긴다는 말도 그 단추 옆에 있다 (print-frame barRight · locks).

   전에는 여기서 한 번 더 묻고 «열면 잠깁니다» 라고 적었다. 여는 것만으로
   잠기던 때의 말이 남아 있었다 (UI/UX 검수 2026-11-11) - 틀린 경고는 한 번
   더 누르게 하면서, 정작 잠그는 자리에서는 아무 말도 하지 않았다.
--------------------------------------------------------------------------- */
export function DayPrintLink({
  href, locked,
}: { href: string; locked: boolean }) {
  if (!locked) return <Link href={href} className="btn-ghost">인쇄</Link>;
  /*
   * 재발행 옆 회수 안내 (UI/UX 검수 2026-11-11). 같은 기록의 종이가 두 장 도는 것이
   * 가장 위험한데, 재발행 단추는 앞 종이를 거둬들이라는 말을 하지 않았다.
   */
  /*
   * 안내는 줄마다 되풀이하지 않고 판 머리 설명에 한 번 (사용자 2026-11-27 «배치 정렬 좀») - 단추 밑에 두면 그
   * 칸만 높아져 줄이 어긋났고, 옆에 두면 표가 넘쳤다. 단추에 올려도 같은 말이 뜬다.
   */
  return (
    <Link href={href} className="btn-ghost" title="앞 종이는 회수해 아래 인쇄 이력에 적습니다">재발행</Link>
  );
}

/* ---------------------------------------------------------------------------
   인쇄물 회수 기록

   되돌릴 수 없다. 이미 회수로 적힌 것을 안 한 것으로 만들 수 없고 사유도
   고쳐 쓸 수 없다. 그래서 한 번 더 묻는다.
--------------------------------------------------------------------------- */
export function RetrieveForm({ id, woId, label }: { id: string; woId: string; label: string }) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(retrievePrint, {});
  const { open, setOpen } = useDialog(state);

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn-quiet">
        회수 기록
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="인쇄물 회수"
        note={<span className="font-mono">{label}</span>}
      >
        <form action={action} className="space-y-3">
          <input type="hidden" name="print_id" value={id} />
          <input type="hidden" name="work_order_id" value={woId} />
          <div>
            <label className="label" htmlFor={`${uid}-reason`}>회수 사유</label>
            <select id={`${uid}-reason`} name="reason" required className="input">
              <option value="">선택하십시오</option>
              <option>재발행으로 앞 종이 회수</option>
              <option>오출력 회수</option>
              <option>파손 · 오염으로 회수</option>
              <option>기타 회수</option>
            </select>
          </div>
          <p className="text-xs leading-relaxed text-muted">
            회수는 되돌릴 수 없습니다. 이미 회수로 기록된 인쇄물은 다시 기록되지 않습니다.
          </p>
          <Msg state={state} />
          <button type="submit" disabled={pending} className="btn-danger w-full">
            {pending ? '기록하는 중' : '회수로 기록한다'}
          </button>
        </form>
      </Dialog>
    </>
  );
}

/* ---------------------------------------------------------------------------
   자리에 없는 사람의 공정을 대신 마감한다 (0085 의 짝)

   현장 화면은 본인 기록만 보여 준다. 작업자가 공정을 열어 둔 채 나가면
   그 묶음은 잠기지 않고 (0085), 생산관리자가 종이를 뽑을 수 없다. 그때
   여는 문이 여기 하나다.

   왜 대신 마감하는지를 반드시 받는다. 그 문장이 audit_log.reason 에 남아
   나중에 "이 종료 시각은 누가 찍었나" 에 답한다.
--------------------------------------------------------------------------- */
export function EndForWorkerForm({ recordId, woId, label, takesRework = false }: {
  recordId: string; woId: string; label: string;
  /** 재포장 수량을 받는 공정 (현장 마감과 같다) */
  takesRework?: boolean;
}) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(endRecordForWorker, {});
  const { open, setOpen } = useDialog(state);
  /* 종료 일시는 현장 마감과 같이 사람이 적는다 (0194 · 정밀 점검 H). 처음 값은 연 때의 지금 */
  const [now] = useState(() => nowLocalKST());

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn-quiet mt-1">
        대신 마감
      </button>
      <Dialog open={open} onClose={() => setOpen(false)}
              title="자리에 없는 사람의 공정을 대신 마감" note={label}>
        <form action={action} className="space-y-3">
          <input type="hidden" name="process_record_id" value={recordId} />
          <input type="hidden" name="work_order_id" value={woId} />
          <div className="has-tip">
            <label className="label" htmlFor={`${uid}-end`}>종료 일시</label>
            <input id={`${uid}-end`} name="ended_at" type="datetime-local" required
                   defaultValue={now} max={now} className="input tnum" />
            <InfoTip label="종료 일시">
              제조기록서에 적힌 종료 일시를 넣습니다. 끝난 날이 작업일보다 뒤면 현장 마감처럼 그 날의 일차로 옮깁니다.
            </InfoTip>
          </div>
          {takesRework && (
            <div>
              <label className="label" htmlFor={`${uid}-rework`}>
                재포장 수량 <span className="text-faint">(없으면 비워 둡니다)</span>
              </label>
              <input id={`${uid}-rework`} name="rework_qty" type="number" min={0} step={1}
                     className="input tnum" />
            </div>
          )}
          <div className="has-tip">
            <label className="label" htmlFor={`${uid}-reason`}>왜 대신 마감하는가</label>
            <input id={`${uid}-reason`} name="reason" required autoComplete="off"
                   placeholder="예: 작업자 조퇴 · 종료 시각 15:40 으로 구두 확인"
                   className="input" />
            <InfoTip label="왜 대신 마감하는가">
              누가 왜 대신 마감했는지가 감사추적에 남습니다.
            </InfoTip>
          </div>
          <div className="has-tip">
            <label className="label" htmlFor={`${uid}-nomat`}>
              자재 해당없음 사유 <span className="text-faint">(필요할 때만)</span>
            </label>
            <input id={`${uid}-nomat`} name="no_material_reason" autoComplete="off"
                   placeholder="자재 구성표 항목이 기록되지 않았다면 그 사유" className="input" />
            <InfoTip label="자재 해당없음 사유">
              자재가 빠져 있으면 S05 가 마감을 거부합니다. 그때 이 칸을 채웁니다.
            </InfoTip>
          </div>
          <Msg state={state} />
          <button type="submit" disabled={pending} className="btn-primary w-full">
            {pending ? '마감하는 중' : '대신 마감한다'}
          </button>
        </form>
      </Dialog>
    </>
  );
}

/* ---------------------------------------------------------------------------
   제품 부적합 기록

   한 개체는 셋 중 하나로만 끝난다. 그래서 결말을 먼저 고르게 한다 - 수량을
   먼저 적게 하면 그 수가 무엇의 수인지가 흐려진다.

     재작업  다시 해서 제품이 된 수량
     특채    부적합인 채로 내보낸 수량. 서면 승인자가 필요하다
     불량    끝내 제품이 되지 못한 수량. 출하 가능 수량이 그만큼 준다

   시스템은 무엇이 부적합인지 정하지 않는다. 서면으로 정해진 결과를 적을 뿐이다.
--------------------------------------------------------------------------- */
const NC_OUTCOMES = [
  { code: 'REWORK',     label: '재작업', note: '다시 해서 제품이 됨' },
  { code: 'CONCESSION', label: '특채',   note: '부적합인 채로 내보냄' },
  { code: 'SCRAP',      label: '불량',   note: '끝내 제품이 안 됨' },
] as const;

const NC_REASONS = [
  '외관 불량', '치수 이탈', '포장 손상', '라벨 오류', '멸균 부적합', '기타',
];

export interface OpOpt { id: string; code: string; name: string; after_cutting: boolean }

/** 이 로트에 적은 (취소하지 않은) 제품 부적합 기록 (0218) */
export interface NcRec {
  id: string; product_lot_id: string; outcome: 'REWORK' | 'CONCESSION' | 'SCRAP';
  qty: number; reason_code: string; found_at: string;
}

/* 적은 부적합 한 줄과 그 취소 (0218 · 전수 감사 F-03). 취소는 되돌릴 수 없어 단추 옆에 늘 적어 둔다 */
function NcCancelRow({ rec, woId }: { rec: NcRec; woId: string }) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(cancelNonconformity, {});
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState('');
  const label = NC_OUTCOMES.find((o) => o.code === rec.outcome)?.label ?? rec.outcome;
  return (
    <li className="py-2">
      <div className="flex items-center gap-3 text-sm">
        <span className="font-semibold">{label}</span>
        <span className="tnum">{num(rec.qty)}개</span>
        <span className="text-muted">{rec.reason_code}</span>
        <span className="tnum text-xs text-faint">{rec.found_at}</span>
        <button type="button" onClick={() => setOpen((v) => !v)} className="qd-text-action ml-auto">
          {open ? '닫기' : '취소'}
        </button>
      </div>
      {open && (
        <form action={action} className="mt-2 space-y-2">
          <input type="hidden" name="id" value={rec.id} />
          <input type="hidden" name="work_order_id" value={woId} />
          <label className="label" htmlFor={`${uid}-why`}>취소 사유</label>
          <input id={`${uid}-why`} name="reason" value={why} onChange={(e) => setWhy(e.target.value)}
                 className="input" placeholder="예: 수량을 잘못 적음" />
          <p className="text-xs text-muted">
            취소는 되돌릴 수 없습니다.{rec.outcome === 'SCRAP' ? ' 불량으로 뺀 수량이 이 제조번호에 돌아갑니다.' : ''}
          </p>
          <Msg state={state} />
          <button type="submit" disabled={pending || !why.trim()} className="btn-danger w-full">
            {pending ? '취소하는 중' : '이 기록을 취소한다'}
          </button>
        </form>
      )}
    </li>
  );
}

export function NonconformityForm({ lot, woId, today, ops, records = [] }: {
  lot: LotRow; woId: string; today: string;
  /** 이 배치의 공정. 재단 이후 것만 고를 수 있다 */
  ops: OpOpt[];
  /** 이 로트에 이미 적은 부적합 (0218) - 잘못 적었으면 여기서 취소한다 */
  records?: NcRec[];
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(
    recordNonconformity, {});
  const { open, setOpen } = useDialog(state);
  const [outcome, setOutcome] = useState<'REWORK' | 'CONCESSION' | 'SCRAP'>('SCRAP');

  return (
    <>
      <button onClick={() => setOpen(true)} className="qd-text-action">
        부적합
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} wide
              title="제품 부적합 기록"
              note={<><span className="font-mono">{lot.lot_no}</span> · {lot.item_code} ·
                {' '}출하 가능 <span className="tnum">{num(lot.qty_available)}</span>개</>}>
        {records.length > 0 && (
          <div className="mb-4">
            <span className="label">적은 부적합</span>
            <ul className="divide-y divide-line-soft border-t border-line-soft">
              {records.map((r) => <NcCancelRow key={r.id} rec={r} woId={woId} />)}
            </ul>
          </div>
        )}
        <form action={action} className="space-y-4">
          <input type="hidden" name="product_lot_id" value={lot.id} />
          <input type="hidden" name="work_order_id" value={woId} />
          <input type="hidden" name="outcome" value={outcome} />

          <div>
            <span className="label">결말</span>
            <div className="grid gap-2 sm:grid-cols-3">
              {NC_OUTCOMES.map((o) => (
                <button key={o.code} type="button" onClick={() => setOutcome(o.code)}
                        data-on={outcome === o.code}
                        className="tile items-center py-2.5 text-center">
                  <span className="text-sm font-semibold">{o.label}</span>
                  <span className="text-xs text-muted">{o.note}</span>
                </button>
              ))}
            </div>
          </div>

          {/*
            * 어디서 발견했나. 별도의 위치 코드를 만들지 않고 공정을 그대로
            * 쓴다 - dmr_operation 이 이미 모든 단계를 가지고 있고, 같은 것에
            * 이름이 둘이면 반드시 어긋난다.
            */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="label" htmlFor={`${uid}-operation_id`}>발견 공정</label>
              <select id={`${uid}-operation_id`} name="operation_id" required className="input">
                <option value="">선택하십시오</option>
                {ops.filter((o) => o.after_cutting).map((o) => (
                  <option key={o.id} value={o.id}>{chem(o.name)} ({o.code})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-qty`}>수량</label>
              <input id={`${uid}-qty`} name="qty" type="number" min={1}
                     max={outcome === 'SCRAP' ? lot.qty_available : undefined}
                     required className="input tnum" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-reason_code`}>사유</label>
              <select id={`${uid}-reason_code`} name="reason_code" required className="input">
                <option value="">선택하십시오</option>
                {NC_REASONS.map((r) => <option key={r}>{r}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor={`${uid}-found_at`}>발견일</label>
              <input id={`${uid}-found_at`} name="found_at" type="date" defaultValue={today} className="input tnum" />
            </div>
          </div>

          <div>
            <label className="label" htmlFor={`${uid}-reason_detail`}>상세 (선택)</label>
            <input id={`${uid}-reason_detail`} name="reason_detail" autoComplete="off" className="input" />
          </div>

          {/* 특채는 서면 승인 사항이다. 승인자 없이는 기록되지 않는다 */}
          {outcome === 'CONCESSION' && (
            <div className="grid gap-3 rounded-md border border-warn/30 bg-warn-bg p-3 sm:grid-cols-2">
              {/*
                * 특채 기록지 문서 코드. 이 값이 없으면 특채로 잡지 않는다.
                * 정본은 품질팀이 발행한 기록지이고 여기 적는 것은 그 종이를
                * 가리키는 표지다. 성적서 번호와 같은 자리다 (§2 S02).
                */}
              <div className="sm:col-span-2">
                <label className="label" htmlFor={`${uid}-concession_doc_no`}>특채 기록지 문서 코드 (필수)</label>
                <input id={`${uid}-concession_doc_no`} name="concession_doc_no" required autoComplete="off"
                       placeholder="QC-CON-2026-004" className="input font-mono" />
              </div>
              <div>
                <label className="label" htmlFor={`${uid}-approved_by`}>서면 승인자 (필수)</label>
                <input id={`${uid}-approved_by`} name="approved_by" required autoComplete="off"
                       placeholder="품질책임자 이름" className="input" />
              </div>
              <div>
                <label className="label" htmlFor={`${uid}-approved_on`}>승인일 (필수)</label>
                <input id={`${uid}-approved_on`} name="approved_on" type="date" required defaultValue={today}
                       className="input tnum" />
              </div>
              <p className="text-xs leading-relaxed text-ink sm:col-span-2">
                특채는 부적합인 채로 내보내는 결정입니다. 품질팀에서 특채 기록지를 받고
                그 문서 코드를 적어야 특채로 잡힙니다. 코드 없이는 기록되지 않습니다.
                이 기록지는 배치 묶음에 함께 철합니다.
              </p>
            </div>
          )}

          <p className="text-xs leading-relaxed text-muted">
            {outcome === 'SCRAP'
              ? '불량으로 적은 수량만큼 이 제조번호의 출하 가능 수량이 줄어듭니다. 잘못 적었으면 «적은 부적합»에서 취소합니다.'
              : '재작업과 특채는 제품으로 나가므로 출하 가능 수량이 줄지 않습니다.'}
            {' '}무엇이 부적합인지는 서면으로 정하고, 시스템은 그 결과를 적습니다.
          </p>

          <Msg state={state} />
          <button type="submit" disabled={pending} className="btn-primary w-full">
            {pending ? '기록하는 중' : '기록한다'}
          </button>
        </form>
      </Dialog>
    </>
  );
}

/* ---------------------------------------------------------------------------
   재단 전 부적합

   단위가 장이다. 재단 전에는 아직 제품이 없으므로 개로 셀 수 없고, 한 장에서
   여러 개가 나오므로 나중에 개로 환산할 수도 없다. 그래서 제품 부적합과 표를
   나누고 화면도 나눈다 (0047).

   어디서 발견했는지는 공정으로 받는다. 별도의 위치 코드를 만들지 않는다 -
   dmr_operation 이 이미 모든 단계를 가지고 있다. 여기 목록에는 재단 이전
   공정만 오고, 재단 이후를 고르면 DB 가 거부한다.

   장입 장수는 줄지 않는다. 발행 시점에 장입하기로 한 수이고 이미 일어난 일이다.
--------------------------------------------------------------------------- */
export function WipNonconformityForm({ woId, today, ops, sheets }: {
  woId: string; today: string; ops: OpOpt[]; sheets: number;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(
    recordWipNonconformity, {});
  const { open, setOpen } = useDialog(state);
  const [outcome, setOutcome] = useState<'REWORK' | 'CONCESSION' | 'SCRAP'>('SCRAP');

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn-ghost">
        반제품 부적합
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} wide
              title="반제품 부적합 기록"
              note={<>장입 <span className="tnum">{sheets}</span>장 · 단위는 <b>장</b>입니다.
                제품 로트가 갈린 뒤의 부적합은 제품 로트에 적습니다.</>}>
        <form action={action} className="space-y-4">
          <input type="hidden" name="work_order_id" value={woId} />
          <input type="hidden" name="outcome" value={outcome} />

          <div>
            <span className="label">결말</span>
            <div className="grid gap-2 sm:grid-cols-3">
              {NC_OUTCOMES.map((o) => (
                <button key={o.code} type="button" onClick={() => setOutcome(o.code)}
                        data-on={outcome === o.code}
                        className="tile items-center py-2.5 text-center">
                  <span className="text-sm font-semibold">{o.label}</span>
                  <span className="text-xs text-muted">{o.note}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="label" htmlFor={`${uid}-operation_id`}>발견 공정</label>
              <select id={`${uid}-operation_id`} name="operation_id" required className="input">
                <option value="">선택하십시오</option>
                {ops.filter((o) => !o.after_cutting).map((o) => (
                  <option key={o.id} value={o.id}>{chem(o.name)} ({o.code})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-sheets`}>장수</label>
              <input id={`${uid}-sheets`} name="sheets" type="number" min={1} required className="input tnum" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-reason_code`}>사유</label>
              <select id={`${uid}-reason_code`} name="reason_code" required className="input">
                <option value="">선택하십시오</option>
                {NC_REASONS.map((r) => <option key={r}>{r}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor={`${uid}-found_at`}>발견일</label>
              <input id={`${uid}-found_at`} name="found_at" type="date" defaultValue={today} className="input tnum" />
            </div>
          </div>

          <div>
            <label className="label" htmlFor={`${uid}-reason_detail`}>상세 (선택)</label>
            <input id={`${uid}-reason_detail`} name="reason_detail" autoComplete="off" className="input" />
          </div>

          {outcome === 'CONCESSION' && (
            <div className="grid gap-3 rounded-md border border-warn/30 bg-warn-bg p-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="label" htmlFor={`${uid}-concession_doc_no`}>특채 기록지 문서 코드 (필수)</label>
                <input id={`${uid}-concession_doc_no`} name="concession_doc_no" required autoComplete="off"
                       placeholder="QC-CON-2026-004" className="input font-mono" />
              </div>
              <div>
                <label className="label" htmlFor={`${uid}-approved_by`}>서면 승인자 (필수)</label>
                <input id={`${uid}-approved_by`} name="approved_by" required autoComplete="off" className="input" />
              </div>
              <div>
                <label className="label" htmlFor={`${uid}-approved_on`}>승인일 (필수)</label>
                <input id={`${uid}-approved_on`} name="approved_on" type="date" required defaultValue={today}
                       className="input tnum" />
              </div>
            </div>
          )}

          <p className="text-xs leading-relaxed text-muted">
            장입 수량은 줄지 않습니다. 발행 시점에 장입하기로 한 수이고 이미 일어난
            일입니다. 버린 사실을 따로 적을 뿐입니다.
          </p>

          <Msg state={state} />
          <button type="submit" disabled={pending} className="btn-primary w-full">
            {pending ? '기록하는 중' : '기록한다'}
          </button>
        </form>
      </Dialog>
    </>
  );
}
