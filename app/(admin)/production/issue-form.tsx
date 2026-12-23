'use client';

import Link from 'next/link';
import { useEffect, useState, useId } from 'react';
import { useActionState } from '@/components/keep-form';
import type { FormState } from '@/lib/forms';
import { Msg, Warnings } from '@/components/ui';
import { InfoTip, InfoLine } from '@/components/info-tip';
import Toasts from '@/components/toast';
import { Unblock } from '@/components/unblock';
import type { Fix } from '@/lib/unblock';
import { issueWorkOrder } from './actions';
import { previewIssue, type IssuePreview } from './preview';
import { num, chem } from '@/lib/fmt';

export interface DmOpt {
  id: string; revision: string; item_code: string; item_name: string;
  product_code: string | null; product_name: string | null;
  sheet_min: number | null; sheet_max: number | null;
  verified_at: Date | null; op_count: number;
  /** 지시를 낼 수 있는가 - 시행 중이고 그 제품의 현행 (0196 dm_is_current · 발행 트리거와 같은 판정) */
  issuable: boolean;
  /** 갈림 공정 이름. 갈림이 없으면 null (0101) */
  split_op: string | null;
  /** 장입 수량의 단위. 비면 숫자만 보여 준다 */
  load_unit: string | null;
  /** 공정 차례 - 연구용 샘플의 끝 공정 고르기 (0197) */
  ops: { id: string; seq: number; name: string }[];
  /** 재단 공정 (cut_operation_id) - 끝 공정 기본값 */
  cut_op: string | null;
}

/** 되돌릴 수 없는 고르기 옆 안내 (0197) */
const RND_NOTICE = '연구용 샘플은 발행 뒤 정식으로 바꿀 수 없습니다. 이 배치의 제품은 출고 · 재고 · 경영 현황에 들어가지 않습니다';
export interface RawLotOpt {
  id: string; lot_no: string; item_code: string; item_name: string;
  qty_available: string; thickness_band: string | null;
  supplier_name: string; supplier_status: string; expiry_date: string | null;
}
export interface UserOpt { id: string; full_name: string; roles: string[] }
export interface FinOpt { id: string; code: string; name: string }
/** 열린 주문 줄. dm_ids = 그 줄의 형명을 만드는 제품표준서들 (0159) */
export interface OrderLineOpt { id: string; label: string; dm_ids: string[] }
/**
 * 배치 계획에서 열었을 때 그 계획 (정밀 점검 E · 2026-11-27). 판 · 장수 · 예정 개수 · 주문 줄을 채워 열고,
 * 발행하면 그 계획에 지시를 잇는다. 전에는 지시 발행이 계획을 몰라 같은 값을 다시 고르고, 잇기를 잊으면
 * 덮인 개수 · 자재 소요를 계획과 지시로 두 번 셌다.
 */
export interface FromPlan {
  id: string; label: string; dm: string; sheets: number | null; units: number | null; line: string | null;
}
/** 요청 대장에서 열었을 때 그 요청 (0201). 발행하면 이 지시가 그 요청에 이어진다. purpose 는 고른 단추(연구용 · 정식) */
export interface FromRequest { id: string; request_no: string; who: string; purpose: 'STD' | 'RND'; due: string | null }

/* ---------------------------------------------------------------------------
   작업 지시 발행

   관리자가 책상에서 쓰는 화면이다. 키보드 입력을 그대로 둔다.
   장입 장수를 넣으면 자재 구성표로 소요량을 미리 계산해 보여 준다. 이 값이
   작업 지시서에 인쇄된다. 경고는 표시만 하고 발행을 막지 않는다 (§2).
--------------------------------------------------------------------------- */
export default function IssueForm({ masters, rawLots, finished, users, today, fixes, me, orderLines = [], fromPlan = null, fromRequest = null, openRequests = [] }: {
  /** 요청 대장에서 열었으면 그 요청 (0201) */
  fromRequest?: FromRequest | null;
  /** 연구용 샘플로 바로 낼 때 고를 열린 요청 (0201 · 사용자 2026-12-03) */
  openRequests?: { id: string; label: string; due: string | null }[];
  masters: DmOpt[]; rawLots: RawLotOpt[]; finished: FinOpt[];
  /** 배치 계획에서 열었으면 그 계획 - 값을 채워 펼친 채로 연다 */
  fromPlan?: FromPlan | null;
  /** 이 배치로 채울 수 있는 열린 주문 줄 (0159 · 고르기는 권고) */
  orderLines?: OrderLineOpt[];
  users: UserOpt[]; today: string;
  /** 발행이 막혔을 때 푸는 자리. 서버가 권한을 보고 정한다 (lib/unblock.ts) */
  fixes?: { dmr: Fix; material: Fix };
  /** 로그인한 사람. 생산 서명란의 처음 값 (UI/UX 검수 2026-11-11) */
  me?: string;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(issueWorkOrder, {});
  const [open, setOpen] = useState(!!fromPlan || !!fromRequest);
  /*
   * null 은 «아직 손대지 않음», '' 는 «선택하십시오 를 고름» 이다 (UI/UX 검수
   * 2026-11-11). 둘을 가르지 않으면 사람이 비운 칸에 처음 값이 다시 들어선다.
   */
  const [dm, setDm] = useState<string | null>(fromPlan?.dm ?? null);
  const [lot, setLot] = useState<string | null>(null);
  const [sheets, setSheets] = useState(fromPlan?.sheets ?? 20);
  const [prod, setProd] = useState<string | null>(null);
  const [qa, setQa] = useState<string | null>(null);
  const [pv, setPv] = useState<IssuePreview>({});

  /*
   * 예정 형명. 한 배치에서 여러 규격이 나온다 (§3 ③). 두께는 원재료가 정하므로
   * 배치 하나가 두께 구간 하나에 묶이고 그 안에서 크기별로 갈린다.
   *
   * 어디까지나 예정이다. 실제 형명과 수량은 재단에서 정해지고, 달라도 시스템이
   * 고치지 않는다 (§7). 두 값이 나란히 남는다.
   */
  /* 예정 생산 수량. 형명이 아니라 개수만 받는다 (§3 ① 형명은 재단에서 정해진다) */
  const [units, setUnits] = useState(fromPlan?.units ? String(fromPlan.units) : '');
  /* 한 번에 낼 배치 수 (사용자 2026-12-16 · 서버 MAX_BATCHES 와 같은 1~10). 지시서 하나에 배치 하나는 그대로 */
  const [count, setCount] = useState(1);
  /* 시작일 (사용자 2026-12-16). 적으면 발행과 함께 배치 계획이 일정에 들어간다. 계획에서 열었으면 받지 않는다 */
  const [startOn, setStartOn] = useState('');
  const plannedUnits = Number(units) || 0;

  /* 현행 판만 고른다 - 작성 중 · 시행 전 · 지난 개정은 DB 가 발행을 거부한다 (0061 · 0196) */
  const ready = masters.filter((m) => m.verified_at && m.issuable);
  /*
   * 고를 것이 하나뿐일 때만 미리 고른다 (UI/UX 검수 2026-11-11). 여럿이면 목록
   * 첫 줄이 말없이 들어서지 않게 «선택하십시오» 로 둔다.
   */
  const dmSel = dm === null
    ? (ready.length === 1 ? ready[0] : undefined)
    : ready.find((m) => m.id === dm);
  /* 고른 제품표준서가 정한 장입 범위. 고르기 전에는 울타리만 안다 (0069) */
  /*
   * 이 제품 형명의 열린 주문 줄 (0159 · 사용자 2026-11-25 «작업지시서는 주문 줄을 고르는걸 권고 하는쪽으로»).
   * 고르지 않아도 발행된다 - 내부에서 내는 배치다.
   */
  const fit = orderLines.filter((l) => !!dmSel && l.dm_ids.includes(dmSel.id));

  /*
   * 용도 (0197 · 사용자 2026-12-01). 연구용 샘플은 끝 공정을 고르고(기본 재단 공정) 주문 줄에 걸지 않는다.
   * 주문 줄에 이어진 계획에서 열었으면 연구용으로 낼 수 없다 - DB 가 거부한다.
   */
  const [purpose, setPurpose] = useState<'STD' | 'RND'>(fromRequest?.purpose ?? 'STD');
  const rnd = purpose === 'RND';
  /* 작업 요청 (F705 첫 장 · 사용자 2026-12-16 «작업 지시서 발행할때 나한테 요청을 해») */
  const [reqMode, setReqMode] = useState<'new' | 'pick' | 'none'>(
    fromRequest || openRequests.length > 0 ? 'pick' : 'new');
  const [reqPurpose, setReqPurpose] = useState('SALES');
  /*
   * 완료예정일은 고른 요청의 납기로 채운다 (0229 · 사용자 2026-12-22). 사람이 고치면 그 값이 이긴다 - null 은
   * «아직 손대지 않음». 이미 지난 납기는 넣지 않는다 - 발행일보다 이른 완료예정일은 DB 가 거부한다.
   */
  const [reqSel, setReqSel] = useState('');
  const [completeBy, setCompleteBy] = useState<string | null>(null);
  const reqDue = fromRequest ? fromRequest.due
    : reqMode === 'pick' ? (openRequests.find((o) => o.id === reqSel)?.due ?? null) : null;
  useEffect(() => {
    if (rnd && reqMode === 'none') setReqMode(openRequests.length > 0 ? 'pick' : 'new');
  }, [rnd, reqMode, openRequests.length]);
  const [endOp, setEndOp] = useState<string | null>(null);
  const dmOps = dmSel?.ops ?? [];
  const endSel = endOp && dmOps.some((o) => o.id === endOp)
    ? endOp
    : (dmSel?.cut_op ?? dmOps[dmOps.length - 1]?.id ?? '');
  const planLinked = !!fromPlan?.line;
  const lo = dmSel?.sheet_min ?? 1;
  const hi = dmSel?.sheet_max ?? null;

  /*
   * 원재료 로트는 유효기한이 이른 것부터 (UI/UX 검수 2026-11-11 · FEFO). 목록은
   * 서버가 그 차례로 준다. 처음 값은 기한이 지나지 않은 첫 로트이고, 지난 것만
   * 남았으면 아무것도 고르지 않는다 - 기한 지난 로트가 말없이 들어서지 않게.
   * 지난 로트를 고르는 것은 막지 않고 그 자리에서 알린다.
   */
  const expired = (l: RawLotOpt) => !!l.expiry_date && !!today && l.expiry_date < today;
  const lotSel = lot === null
    ? rawLots.find((l) => !expired(l))
    : rawLots.find((l) => l.id === lot);
  // 여러 건이면 장입 합계가 로트 잔여를 넘을 때 미리 알린다 - 서버도 같은 판정으로 거부한다.
  const over = count > 1 && !!lotSel && count * sheets > Number(lotSel.qty_available);

  // 발행자는 아무나 고를 수 없다. 지시서에는 생산과 품질 두 사람의 서명란이
  // 나가므로, 그 역할을 가진 사람이 먼저 나와야 한다. 다만 목록을 잘라 내지는
  // 않는다. 역할이 아직 부여되지 않은 초기에 발행이 통째로 막히면 곤란하다.
  const prodOpts = byRole(users, ['PROD_MGR', 'SYS_ADMIN']);
  const qaOpts = byRole(users, ['QP']);
  /*
   * 생산 서명란은 지금 발행하는 사람이 처음 값이다 (UI/UX 검수 2026-11-11).
   * 전에는 이름 차례로 첫 생산관리자가 들어서, 남의 이름으로 발행되기 쉬웠다.
   * 품질 서명란은 품질책임자가 한 명일 때만 미리 고른다.
   */
  const prodId = prod ?? (me && users.some((u) => u.id === me) ? me
    : prodOpts.length === 1 ? prodOpts[0].id : '');
  const qaId = qa ?? (qaOpts.length === 1 ? qaOpts[0].id : '');

  useEffect(() => {
    if (!dmSel || !lotSel) return;
    const id = setTimeout(() => {
      previewIssue(dmSel.id, lotSel.id, sheets, plannedUnits).then(setPv);
    }, 200);
    return () => clearTimeout(id);
  }, [dmSel?.id, lotSel?.id, sheets]);

  useEffect(() => { if (state.ok) setOpen(false); }, [state.ok]);

  if (!open) {
    /*
     * 막힌 까닭은 단추 «왼쪽»에 둔다 (사용자 2026-11-10 «화면 위치 통일성»). 아래에 두면
     * 화면 머리가 아래 끝에 맞춰 서므로 이 화면만 단추가 제목 높이로 올라갔다.
     */
    return (
      <div className="flex flex-row-reverse flex-wrap items-end gap-x-4 gap-y-2">
        <button onClick={() => setOpen(true)} className="btn-primary"
                disabled={ready.length === 0 || rawLots.length === 0}>
          작업 지시 발행
        </button>
        {/*
          * 방금 발행한 지시서로 가는 길 (UI/UX 검수 2026-11-11). 여는 것은
          * 미리보기이고, 인쇄 회차는 그 화면의 인쇄 단추가 남긴다.
          */}
        {/*
          * 착수 묶음 (사용자 2026-12-15 «작업지시서랑 같이 · 일정표도 같이 · 한번에»). 지시서 ·
          * 빈 제조기록서 · 일정표를 한 문서로 연다. 지시서만 따로 뽑는 길도 남겨 둔다.
          */}
        {state.ok && state.href && (
          <>
            <Link href={`${state.href}/start`} className="btn-ghost">지시서 · 빈 기록서 · 일정표 인쇄</Link>
            <Link href={state.href} className="btn-quiet">지시서만</Link>
          </>
        )}
      {/*
        * 결과는 화면 오른쪽 위에 띄운다. 여기 아래에 붙이면 뒤 내용이 밀린다
        * (사용자 지시 2026-09-08).
        */}
      <Toasts states={[state]} />
        {/*
          * 막혔으면 까닭마다 푸는 자리로 가는 단추를 붙인다 (사용자 요청 2026-11-07).
          * 둘 다 비었으면 둘 다 적는다 - 하나를 풀고 와서 또 막히지 않게.
          */}
        {(ready.length === 0 || rawLots.length === 0) && (
          <div className="flex flex-col items-end gap-1">
            {ready.length === 0 && (
              <Unblock fix={fixes?.dmr}
                       why={masters.length === 0
                         ? '등록된 제품표준서가 없습니다.'
                         : '시행 중인 현행 제품표준서가 없습니다.'}
                       todo={masters.length === 0 ? '제품표준서 등록하기' : '제품표준서 서면 확인하기'} />
            )}
            {rawLots.length === 0 && (
              <Unblock fix={fixes?.material} why="사용할 수 있는 원재료 로트가 없습니다"
                       todo="원재료 입고 등록하기" />
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <form action={action} className="card w-full py-4">
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-semibold text-ink">작업 지시 발행</h3>
        <InfoTip label="작업 지시 발행">
          지시서번호와 배치번호는 채번 규칙이 만듭니다. 지시서번호(WO-YYMMDD)는 발행한 날, 배치번호(BYYMMDD)는
          그 배치가 시작하는 날(시작일, 계획에서 내면 계획 시작일, 비우면 오늘)입니다. 원재료 로트는 배치당 하나입니다.
        </InfoTip>
      </div>
      {fromRequest && (
        <>
          <input type="hidden" name="request_id" value={fromRequest.id} />
          <input type="hidden" name="req_mode" value="pick" />
          <p className="qd-notice mt-2 block" data-tone="neutral" role="note">
            요청 <b className="font-mono">{fromRequest.request_no}</b>{fromRequest.who ? ` (${fromRequest.who})` : ''} 으로
            발행합니다. 발행하면 이 지시가 그 요청에 이어지고, 작업 지시서 첫 장에 그 요청이 나갑니다.
          </p>
        </>
      )}
      {fromPlan && (
        <>
          <input type="hidden" name="plan_id" value={fromPlan.id} />
          <p className="qd-notice mt-2 block" data-tone="neutral" role="note">
            배치 계획 <b className="font-mono">{fromPlan.label}</b> 로 발행합니다. 판 · 장수 · 예정 생산 수량 · 주문 줄을
            그 계획에서 채웠습니다. 발행하면 이 지시가 그 계획에 이어집니다.
          </p>
        </>
      )}

      <div className="mt-3 grid gap-3 lg:grid-cols-3">
        <div>
          <label className="label" htmlFor={`${uid}-device_master_id`}>제품표준서</label>
          <select id={`${uid}-device_master_id`} name="device_master_id" required value={dmSel?.id ?? ''}
                  onChange={(e) => setDm(e.target.value)} className="input">
            {ready.length > 1 && <option value="">선택하십시오</option>}
            {ready.map((m) => (
              <option key={m.id} value={m.id}>
                {m.product_code ?? m.item_code} {m.revision} · 공정 {m.op_count}
              </option>
            ))}
          </select>
        </div>
        <div className="lg:col-span-2 has-tip">
          <label className="label" htmlFor={`${uid}-material_lot_id`}>원재료 로트</label>
          <select id={`${uid}-material_lot_id`} name="material_lot_id" required value={lotSel?.id ?? ''}
                  onChange={(e) => setLot(e.target.value)} className="input">
            <option value="">선택하십시오</option>
            {rawLots.map((l) => (
              <option key={l.id} value={l.id}>
                {l.lot_no} · {l.item_name} · 잔여 {num(l.qty_available)}
                {l.thickness_band ? ` · 두께 ${l.thickness_band}` : ''}
                {l.expiry_date ? ` · 기한 ${l.expiry_date}${expired(l) ? ' (지남)' : ''}` : ''}
              </option>
            ))}
          </select>
          {/* 기한 지난 로트를 골라도 막지 않는다. 그 사실만 알린다 (§2) */}
          {lotSel && expired(lotSel) && (
            <p className="mt-1 text-xs font-semibold text-warn">
              유효기한이 지난 로트입니다 ({lotSel.expiry_date}). 써도 되는지 서면으로 다시 확인하십시오.
            </p>
          )}
          <InfoTip label="원재료 로트">유효기한이 이른 로트부터 놓았습니다.</InfoTip>
        </div>

        {/*
          * 범위는 제품표준서가 정한다 (M5-1 · §2.0). 전에는 1~30 이 이 화면과
          * 표 정의 두 곳에 박혀 있었다. 다른 품목을 올리려면 개발자를 불러야
          * 했다.
          *
          * 화면이 막는 것은 예의이고 실제 차단은 DB 다 (0069).
          */}
        <div>
          <label className="label" htmlFor={`${uid}-sheet_count`}>
            장입 수량{dmSel?.load_unit ? ` (${dmSel.load_unit})` : ''}{' '}
            <span className="text-faint">
              ({lo}
              {hi === null ? '장 이상' : `~${hi}`})
            </span>
          </label>
          <input id={`${uid}-sheet_count`} name="sheet_count" type="number" min={lo} max={hi ?? undefined} required
                 value={sheets} onChange={(e) => setSheets(Number(e.target.value))}
                 className="input tnum" />
        </div>
        <div className="has-tip">
          <label className="label" htmlFor={`${uid}-batch_count`}>한 번에 낼 배치 수</label>
          <input id={`${uid}-batch_count`} name="batch_count" type="number" min={1} max={10} required
                 value={fromPlan || rnd ? 1 : count}
                 disabled={!!fromPlan || rnd}
                 onChange={(e) => setCount(Math.min(10, Math.max(1, Math.trunc(Number(e.target.value)) || 1)))}
                 className="input tnum" />
          <InfoTip label="한 번에 낼 배치 수">
            같은 판 · 원재료 로트 · 장입 수량 · 발행자로 지시서를 여러 건 냅니다. 지시서 하나에 배치 하나는 그대로입니다.
            배치 계획에서 열었거나 연구용 샘플이면 1건씩 냅니다.
          </InfoTip>
          {count > 1 && !fromPlan && !rnd && (
            <p className={over ? 'mt-1 text-xs tnum font-semibold text-warn' : 'mt-1 text-xs tnum text-muted'}>
              지시서 {count}건 · 배치 {count}개 · 장입 합계 {count * sheets}{dmSel?.load_unit ?? ''}
              {lotSel ? ` (로트 잔여 ${num(lotSel.qty_available)})` : ''}
              {over ? ' · 잔여보다 많아 발행되지 않습니다' : ''}
            </p>
          )}
        </div>
        <div className="has-tip">
          {/*
            * 예정 생산 수량. 형명이 아니라 개수만 받는다.
            *
            * 형명은 재단에서 정해진다 (§3 ①). 착수 전에 발행하는 종이에 형명을
            * 적으면 작업자가 재료가 허락하는 대로 자르는 대신 그 수에 맞추려
            * 하게 된다 (사용자 지적).
            *
            * 개수는 필요하다. 포장재가 제품 1개당 기준이라 (PER_UNIT) 이 값이
            * 없으면 지시서에 소요량이 서지 않는다. 비워 두면 "재단 후 확정"
            * 으로 인쇄되고 그것도 정상이다.
            */}
          <label className="label">예정 생산 수량</label>
          <input
            aria-label="예정 생산 수량" name="planned_units"
            type="number"
            min={1}
            inputMode="numeric"
            value={units}
            onChange={(e) => setUnits(e.target.value)}
            placeholder="예: 204"
            className="input tnum"
          />
          <InfoTip label="예정 생산 수량">
            포장재 소요량 계산에 씁니다. 비워 두면
            {dmSel?.split_op ? ` ${dmSel.split_op} 후 확정` : ' 나중에 확정'}으로 인쇄됩니다.{' '}
            어떤 형명이 몇 개 나올지는 {dmSel?.split_op ?? '제조번호 부여'}에서 정해집니다.
            지시서에는 개수만 나가고, 형명별 수량은 그 기록에 남습니다.
          </InfoTip>
        </div>
        {!fromPlan && (
          <>
            <div className="has-tip">
              <label className="label" htmlFor={`${uid}-start_on`}>시작일</label>
              <input id={`${uid}-start_on`} name="start_on" type="date"
                     value={startOn} onChange={(e) => setStartOn(e.target.value)}
                     className="input tnum" />
              <InfoTip label="시작일">
                배치번호의 날짜가 됩니다 (예: 12-16 발행 · 12-17 시작 → WO-261216-01 · B261217-01).
                적으면 발행과 함께 이 지시에 이은 배치 계획이 생산 &gt; 일정에 들어가고, 착수 묶음에 일정표가 붙습니다.
                비워 두면 계획 없이 발행하고 배치번호는 오늘 날짜입니다.
              </InfoTip>
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-start_time`}>시작 시각</label>
              <input id={`${uid}-start_time`} name="start_time" type="time" defaultValue="09:00"
                     required={!!startOn} disabled={!startOn}
                     className="input tnum" />
            </div>
            <div className="has-tip">
              <label className="label" htmlFor={`${uid}-gap_days`}>배치 간격 (일)</label>
              <input id={`${uid}-gap_days`} name="gap_days" type="number" min={0} max={60} defaultValue={7}
                     required={!!startOn && count > 1 && !rnd}
                     disabled={!startOn || count < 2 || rnd}
                     className="input tnum" />
              <InfoTip label="배치 간격 (일)">
                여러 건을 낼 때 둘째 배치부터 앞 배치 시작일에서 며칠 뒤에 시작하는지입니다. 겹침은 생산 &gt; 일정에서 봅니다.
              </InfoTip>
            </div>
          </>
        )}
        <div className="lg:col-span-3">
          <p className="label">용도</p>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <label className="flex items-center gap-2">
              <input type="radio" name="purpose" value="STD" checked={!rnd} onChange={() => setPurpose('STD')} /> 정식
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="purpose" value="RND" checked={rnd} disabled={planLinked}
                     onChange={() => setPurpose('RND')} /> 연구용 샘플
            </label>
          </div>
          {planLinked && (
            <p className="mt-1 text-xs text-muted">주문 줄에 이어진 배치 계획이라 연구용 샘플로 낼 수 없습니다.</p>
          )}
          {/*
            * 작업 요청 (F705 첫 장 · 사용자 2026-12-16 «이거 왜 자꾸 비어.. 작업 지시서 발행할때 나한테 요청을 해»).
            * 여기서 적거나, 열린 요청을 고르거나, 요청서 없이(정식만) 낸다. 요청 대장에서 열었으면 위에서 이미 싣는다.
            * 연구용 샘플은 요청 없이 내지 못한다 - 서버도 빈 요청을 거부한다.
            */}
          {!fromRequest && (
            <div className="mt-3 rounded-lg border border-line p-3">
              <p className="label">작업 요청 (F705 첫 장)</p>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
                <label className="flex items-center gap-2">
                  <input type="radio" name="req_mode" value="new" checked={reqMode === 'new'}
                         onChange={() => setReqMode('new')} /> 여기서 적기
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="req_mode" value="pick" checked={reqMode === 'pick'}
                         disabled={openRequests.length === 0}
                         onChange={() => setReqMode('pick')} /> 열린 요청 고르기{openRequests.length === 0 ? ' (없음)' : ''}
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="req_mode" value="none" checked={reqMode === 'none'} disabled={rnd}
                         onChange={() => setReqMode('none')} /> 요청서 없이
                </label>
              </div>
              {reqMode === 'pick' && (
                <div className="mt-2 max-w-md">
                  <label className="label" htmlFor={`${uid}-request_id`}>요청 (F705)</label>
                  <select id={`${uid}-request_id`} name="request_id" required value={reqSel}
                          onChange={(e) => { setReqSel(e.target.value); setCompleteBy(null); }} className="input">
                    <option value="">요청을 고르십시오</option>
                    {openRequests.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                </div>
              )}
              {reqMode === 'new' && (
                <div className="mt-2 grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="label" htmlFor={`${uid}-request_dept`}>요청부서</label>
                    <input id={`${uid}-request_dept`} name="request_dept" required placeholder="예: 영업팀" className="input" />
                  </div>
                  <div>
                    <label className="label" htmlFor={`${uid}-requester`}>담당자</label>
                    <input id={`${uid}-requester`} name="requester" required className="input" />
                  </div>
                  <div>
                    <p className="label">작업구분</p>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="urgent" value="1" /> 긴급 생산
                    </label>
                  </div>
                  <div className="sm:col-span-3">
                    <p className="label">작업목적</p>
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                      {([['SALES', '영업/주문'], ['PLAN', '재고/생산 계획'], ['RND', '연구/개발'], ['OTHER', '기타']] as const).map(([v, l]) => (
                        <label key={v} className="flex items-center gap-2">
                          <input type="radio" name="req_purpose" value={v} checked={reqPurpose === v}
                                 onChange={() => setReqPurpose(v)} /> {l}
                        </label>
                      ))}
                      {reqPurpose === 'OTHER' && (
                        <input name="req_purpose_note" aria-label="기타 작업목적" className="input max-w-xs" />
                      )}
                    </div>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="label" htmlFor={`${uid}-req_notes`}>특이사항 및 요구사항</label>
                    <textarea id={`${uid}-req_notes`} name="req_notes" rows={2} className="input" />
                  </div>
                  <p className="sm:col-span-3 text-xs text-muted">
                    품목 줄은 이 배치의 제품 · 예정 생산 수량 · 완료예정일로 채워 요청 대장에 함께 남습니다.
                  </p>
                </div>
              )}
            </div>
          )}
          {(reqMode !== 'none' || fromRequest) && (
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <div>
                <label className="label" htmlFor={`${uid}-complete_by`}>완료예정일</label>
                <input id={`${uid}-complete_by`} type="date" name="complete_by" min={startOn || today}
                       value={completeBy ?? (reqDue && reqDue >= today ? reqDue : '')}
                       onChange={(e) => setCompleteBy(e.target.value)} className="input" />
                {reqDue && (
                  <p className="mt-1 text-xs text-muted">요청 납기 {reqDue}{reqDue < today ? ' (지남)' : ' · 비우면 이 날짜로 들어갑니다'}</p>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="label" htmlFor={`${uid}-instruction`}>생산팀 검토 &amp; 지시사항</label>
                <input id={`${uid}-instruction`} name="instruction" className="input" />
              </div>
            </div>
          )}
          {rnd && (
            <div className="mt-2 max-w-md has-tip">
              <label className="label" htmlFor={`${uid}-end_operation_id`}>끝 공정</label>
              <select id={`${uid}-end_operation_id`} name="end_operation_id" required value={endSel}
                      onChange={(e) => setEndOp(e.target.value)} className="input">
                {dmOps.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.seq}. {chem(o.name)}{o.id === dmSel?.cut_op ? ' · 기본' : ''}
                  </option>
                ))}
              </select>
              <InfoTip label="끝 공정">
                이 공정 뒤 공정은 기록하지 않습니다. 발행 뒤에도 배치 화면에서 사유와 함께 바꿀 수 있습니다.
                멸균 위탁까지 보내려면 마지막 공정을 끝으로 고르십시오.
              </InfoTip>
            </div>
          )}
        </div>
        {!rnd && (
        <div className="lg:col-span-3 has-tip">
          <p className="label">주문 줄 <span className="text-faint">(권고)</span></p>
          {!dmSel ? (
            <p className="text-xs text-muted">제품표준서를 고르면 그 제품 형명의 열린 주문 줄이 나옵니다.</p>
          ) : fit.length === 0 ? (
            <p className="text-xs text-muted">이 제품 형명의 열린 주문이 없습니다. 내부 발행으로 남습니다.</p>
          ) : (
            <>
              <div className="grid gap-1 sm:grid-cols-2">
                {fit.map((l) => (
                  <label key={l.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="so_line" value={l.id} defaultChecked={l.id === fromPlan?.line} /> {l.label}
                  </label>
                ))}
              </div>
              <InfoTip label="주문 줄">이 배치로 채울 주문 줄을 고릅니다. 고르지 않으면 내부 발행으로 남습니다.</InfoTip>
            </>
          )}
        </div>
        )}

        <div>
          <label className="label" htmlFor={`${uid}-issued_by_prod`}>생산 서명란</label>
          <select id={`${uid}-issued_by_prod`} name="issued_by_prod" required value={prodId}
                  onChange={(e) => setProd(e.target.value)} className="input">
            <option value="">선택하십시오</option>
            <IssuerOptions users={users} roles={['PROD_MGR', 'SYS_ADMIN']} />
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-issued_by_qa`}>품질 서명란</label>
          <select id={`${uid}-issued_by_qa`} name="issued_by_qa" required value={qaId}
                  onChange={(e) => setQa(e.target.value)} className="input">
            <option value="">선택하십시오</option>
            <IssuerOptions users={users} roles={['QP']} />
          </select>
        </div>
      </div>

      {/*
        * 고르는 사람이 한 명이라는 사실을 화면이 숨기지 않는다 (감사 지적 6).
        *
        * 전에는 "발행자" 라고만 적혀 있어, 두 사람이 시스템에서 각자 확인한
        * 것처럼 읽혔다. 실제로는 지금 로그인한 한 사람이 이름 둘을 고르는
        * 것이고, 두 번째 사람의 인증은 없다. 확인은 종이 위 서명에서
        * 일어나므로 여기서 정하는 것은 서명란에 인쇄될 이름이다.
        *
        * 시스템이 보증하는 것처럼 읽히면 그것이 더 위험하다.
        */}
      <p className="mt-2 text-xs leading-relaxed text-muted">
        여기서 고른 두 이름이 지시서 서명란에 인쇄됩니다. 확인은 인쇄물에 직접
        서명하는 것으로 이루어집니다. 시스템은 두 사람이 확인했는지를 알지
        못하며, 이름을 종이에 옮길 뿐입니다.
      </p>

      {prodId !== '' && prodId === qaId && (
        <p className="mt-2 rounded-md bg-danger-bg px-3 py-2 text-xs text-danger">
          생산과 품질 서명란이 같은 사람입니다. 서로 다른 사람이어야 저장됩니다.
        </p>
      )}

      {pv.warnings && pv.warnings.length > 0 && (
        <div className="mt-3"><Warnings items={pv.warnings} /></div>
      )}

      {pv.requirements && pv.requirements.length > 0 && (
        <div className="mt-3 rounded-md border border-line bg-canvas p-3">
          <p className="text-xs font-semibold text-ink">
            장입 {sheets}{dmSel?.load_unit ?? ''} 기준 소요량 (작업 지시서에 인쇄됩니다)
          </p>
          <div className="mt-2 overflow-x-auto">
            <table className="qd-table qd-table--hangul" data-grow="2">
              <thead>
                <tr>
                  <th className="th">공정</th>
                  <th className="th">자재</th>
                  <th className="th">기준</th>
                  <th className="th text-right">소요량</th>
                  <th className="th text-right">재고</th>
                  <th className="th">가장 이른 유효기한</th>
                </tr>
              </thead>
              <tbody>
                {pv.requirements.map((r, i) => {
                  /*
                   * 연구용 샘플은 끝 공정 뒤를 하지 않고(0197 wo_op_in_scope), 재고에서 빠지지 않는 연구용 로트로
                   * 투입한다(0198) - 준비 카드(lib/prep-stock prepShort)와 같은 규칙으로 «모자람» 을 짚지 않는다 (연결 감사 1-7)
                   */
                  const endSeq = dmOps.find((o) => o.id === endSel)?.seq ?? Infinity;
                  const past = rnd && r.operation_seq > endSeq;
                  return (
                  <tr key={i} className={past ? 'opacity-50' : undefined}>
                    <td className="td text-muted">{chem(r.operation_name)}</td>
                    <td className="td ">
                      <span className="font-mono">{r.item_code}</span> {r.item_name}
                    </td>
                    <td className="td text-muted">
                      {r.basis === 'PER_UNIT' ? '제품 개수 기준' : '장입 구간 기준'}
                    </td>
                    <td className="td tnum text-right font-semibold">
                      {r.required === null
                        ? <span className="text-warn">구간 없음</span>
                        : `${num(r.required)} ${r.usage_uom}`}
                    </td>
                    {/*
                      * 모자라면 짚기만 한다. 막지 않는다 (§2 "경고만") - 오늘
                      * 들어올 수도 있고, 무엇이 충분한지는 시스템이 정할 일이
                      * 아니다.
                      */}
                    <td className="td tnum text-right ">
                      {past ? <span className="text-faint">끝 공정 뒤 · 하지 않음</span>
                        : rnd ? <span className="text-muted">연구용 · 재고에서 안 빠짐</span>
                        : (() => {
                        const have = Number(r.on_hand ?? 0);
                        const need = r.required === null ? null : Number(r.required);
                        const short = need !== null && have < need;
                        return (
                          <span className={short ? 'font-semibold text-danger' : 'text-muted'}>
                            {have} {r.usage_uom}
                          </span>
                        );
                      })()}
                    </td>
                    {/*
                      * "2통 있음" 은 안심을 준다. 그 2통이 이 공정에 닿기 전에
                      * 만료되면 없는 것과 같은데 수량으로는 보이지 않는다.
                      */}
                    <td className="td ">
                      {r.soonest ? (
                        <span className={r.soonest < r.use_by
                          ? 'font-semibold text-danger' : 'text-muted'}>
                          <span className="tnum">{r.soonest}</span>
                          {r.soonest < r.use_by && ' · 그 전에 만료'}
                        </span>
                      ) : <span className="text-faint">-</span>}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <InfoLine className="mt-2">
            <b className="text-ink">재고</b>는 지금 쓸 수 있는 양이고,{' '}
            <b className="text-ink">가장 이른 유효기한</b>은 이 공정에 닿을 무렵
            (오늘 + 보통 일차)과 견준 값입니다. 모자라도 발행은 됩니다.
            <br />
            제품 개수 기준 자재는 {dmSel?.split_op ? `${dmSel.split_op} 후` : '나중에'} 수량이
            정해지므로 여기서는 계산하지 않습니다.
            지시서에는 예정이, 기록서에는 실제가 나옵니다.
          </InfoLine>
        </div>
      )}

      <Msg state={state} />

      {/* 되돌릴 수 없는 고르기는 단추 옆에 안내한다 */}
      {rnd && <p className="qd-notice mt-3 block" data-tone="warning" role="note">{RND_NOTICE}</p>}
      <p className="mt-3 text-xs leading-relaxed text-ink">
        발행하면 지시서 번호 · 배치번호가 붙고 현장 화면에 바로 나옵니다.
        잘못 발행했으면 배치 화면의 «작업 지시 취소…» 로 취소하고, 그 번호는 다시 쓰지 않습니다.
      </p>
      <div className="mt-4 flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? '발행 중' : rnd ? '연구용 샘플로 발행' : '발행'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
      </div>
    </form>
  );
}

/* -------------------------------------------------------------------------- */

/** 해당 역할을 가진 사람을 앞으로 뺀다. */
function byRole(users: UserOpt[], roles: string[]) {
  return users.filter((u) => u.roles.some((r) => roles.includes(r)));
}

/**
 * 발행자 선택지.
 *
 * 역할을 가진 사람을 먼저 보여 주고, 나머지는 "그 외"로 내린다. 잘라 내지
 * 않는 이유는 §2 때문이다. 차단은 다섯 개뿐이고 나머지는 표시로 처리한다.
 * 역할을 아직 안 넣은 상태에서 발행이 막히면 그건 설계 오류다.
 */
function IssuerOptions({ users, roles }: { users: UserOpt[]; roles: string[] }) {
  const has = byRole(users, roles);
  const rest = users.filter((u) => !has.includes(u));
  const label = roles.includes('QP') ? '품질책임자' : '생산관리자';

  return (
    <>
      {has.length > 0 && (
        <optgroup label={label}>
          {has.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
        </optgroup>
      )}
      {rest.length > 0 && (
        <optgroup label={has.length > 0 ? '그 외' : `${label} 역할 없음`}>
          {rest.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
        </optgroup>
      )}
    </>
  );
}
