'use client';

import { useActionState, useState, useId, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import type { FormState } from '@/lib/forms';
import { Msg, Tag } from '@/components/ui';
import { InfoTip } from '@/components/info-tip';
import { Dialog, useDialog } from '@/components/dialog';
import { Unblock } from '@/components/unblock';
import type { Fix } from '@/lib/unblock';
import {
  createDeviceMaster, verifyDeviceMaster, addOperation, addBom, addTier, setExpectedUnits, setProductCode,
  addOperationsBulk, copyDmr, createProduct, addSampleTier, setSampleBasis,
  setTypicalDay, setDmrNote, setDmrLimits, setEffectiveFrom,
  updateOperation, updateBom, updateTier, setTierMax, bulkBom, deleteOperation,
} from './actions';
import { linkOperation } from '../../equipment/actions';
import { num, chem } from '@/lib/fmt';

export interface OperationRow {
  id: string; seq: number; code: string; name: string; after_cutting: boolean;
  /** 형명이 갈리는 공정 (0138). 표시가 없으면 제품 로트 단위 공정 바로 앞 */
  splits_models: boolean;
  /** 이 공정에서 재작업(재포장) 수량을 적는가 (6차 감사 N6) */
  takes_rework: boolean;
  typical_day: number | null;
  bom: BomRow[];
}
export interface BomRow {
  id: string; component_item_id: string; item_code: string; item_name: string;
  usage_uom: string; basis: string; qty_per_unit: string | null;
  tiers: Tier[];
}
/** 장입 구간. qty_max 는 작업표준서가 범위로 준 양의 위쪽 끝 (0128) */
export interface Tier {
  id: string; min_sheets: number; max_sheets: number | null; qty: string; qty_max: string | null;
}
/** "292~293" · "292" */
export const tierQty = (t: Pick<Tier, 'qty' | 'qty_max'>) =>
  t.qty_max != null && Number(t.qty_max) > Number(t.qty)
    ? `${num(t.qty)}~${num(t.qty_max)}` : `${num(t.qty)}`;
export interface ItemOption { id: string; code: string; name: string; usage_uom: string; type: string }

/** 제품마다 가장 나중 개정. 새 개정 칸을 미리 채우는 데 쓴다 (UI/UX 검수 2026-11-11) */
export interface PrevRevision {
  /** 제품의 열쇠. 제품 코드가 없으면 대표 형명 (workbench keyOf 와 같다) */
  key: string;
  product_code: string | null; product_name: string | null;
  license_no: string | null; item_id: string; revision: string;
}

/*
 * 만든 개정 · 제품을 바로 연다 (UI/UX 검수 2026-11-11 «새 개정 추가 뒤 현행본을 엶»).
 * 전에는 창이 닫힌 뒤 화면이 그 제품의 현행본을 열어, 방금 만든 개정을 표에서 다시
 * 찾아 눌러야 했다. 서버가 돌려준 ?dm= 를 지금 화면 주소에 붙인다 - 설정 > 제품표준서와
 * 생산 > 제품이 같은 폼을 쓰므로 주소를 폼이 정하지 않는다.
 */
function useOpenMade(state: FormState, openAt?: string) {
  const router = useRouter();
  const pathname = usePathname();
  const base = openAt ?? pathname;
  useEffect(() => {
    if (state.ok && state.href?.startsWith('?dm=')) router.push(`${base}${state.href}`);
  }, [state, router, base]);
}

/* -------------------------------------------------------------------------- */

export function NewDeviceMaster({ items, fix, quiet, products = [], current }: {
  items: ItemOption[];
  /** 완제품 형명이 없을 때 만들러 가는 자리 (lib/unblock.ts) */
  fix?: Fix;
  /** 화면 머리에 주 동작이 따로 있을 때 (생산 > 제품의 «제품 등록») 보조 단추로 선다 */
  quiet?: boolean;
  /** 이미 있는 제품과 그 가장 나중 개정. 고르면 제품 칸을 채운다 */
  products?: PrevRevision[];
  /** 지금 보고 있는 제품의 열쇠. 창을 열면 그 제품으로 시작한다 */
  current?: string;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(createDeviceMaster, {});
  const { open, setOpen } = useDialog(state);
  useOpenMade(state);
  const fin = items.filter((i) => i.type === 'FIN');

  /*
   * 제품 코드 · 제품명을 다시 치지 않게 한다 (UI/UX 검수 2026-11-11). 새 개정은 대개
   * 이미 있는 제품의 다음 판이다. 제품을 고르면 직전 개정의 제품 코드 · 제품명 ·
   * 허가 번호 · 대표 형명을 채우고, 고친 값이 있으면 고친 대로 들어간다. 개정 표기는
   * 서면에서 옮길 값이라 채우지 않고 직전 표기만 옆에 적는다.
   */
  const [fromKey, setFromKey] = useState(
    current && products.some((p) => p.key === current) ? current : '');
  const from = products.find((p) => p.key === fromKey) ?? null;

  return (
    <>
      {/*
        * 화면 머리 오른쪽에 선다 (사용자 2026-11-10 «화면 위치 통일성»). 전에는 본문 맨 위
        * 왼쪽에 따로 서서, 다른 설정 화면(품목 등록 · 새 계정 등록 · 공급자 등록)과 자리가
        * 달랐다. 막힌 까닭은 단추 왼쪽에 둔다 - 아래에 두면 단추가 위로 올라간다.
        */}
      <div className="flex flex-row-reverse flex-wrap items-end gap-x-4 gap-y-2">
        <button onClick={() => {
                  /* 열 때마다 지금 보는 제품으로 다시 시작한다. 화면을 옮겨도 폼은 남아 있다 */
                  setFromKey(current && products.some((p) => p.key === current) ? current : '');
                  setOpen(true);
                }}
                className={quiet ? 'btn-ghost' : 'btn-primary'}
                disabled={fin.length === 0}>제품표준서 개정 추가</button>
        {fin.length === 0 && (
          <Unblock fix={fix} why="완제품 형명이 없어 대상 형명을 고를 수 없습니다."
                   todo="완제품 형명 만들기" />
        )}
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} wide title="제품표준서 개정 추가">
        <form action={action}>
      <h3 className="mb-3 text-sm font-semibold text-ink">새 개정</h3>

      {/* 어느 제품의 다음 판인가 (UI/UX 검수 2026-11-11). 고르면 아래 칸이 채워진다 */}
      {products.length > 0 && (
        <div className="mb-3">
          <label className="label" htmlFor={`${uid}-from`}>어느 제품의 개정인가</label>
          <select id={`${uid}-from`} value={fromKey} onChange={(e) => setFromKey(e.target.value)}
                  className="input">
            <option value="">새 제품 (직접 적기)</option>
            {products.map((p) => (
              <option key={p.key} value={p.key}>
                {p.key}{p.product_name ? ` · ${p.product_name}` : ''} (직전 {p.revision})
              </option>
            ))}
          </select>
          {from && (
            <p className="mt-1 text-xs leading-relaxed text-faint">
              직전 개정 <span className="font-mono text-ink">{from.revision}</span> 의 제품 코드 ·
              제품명 · 허가 번호 · 대표 형명을 채웠습니다. 서면과 다르면 고치십시오.
            </p>
          )}
        </div>
      )}

      {/*
        * 제품이 먼저다.
        *
        * 전에는 "대상 형명"(PD05050510)만 묻고 제품 코드는 만든 뒤 따로 넣게
        * 되어 있었다. 그런데 제품은 DX2401 이고 형명은 그 아래 규격이다
        * (62종). 묻는 순서가 뒤집혀 있었다 (사용자 지적 2026-09-01).
        *
        * 고른 제품이 바뀌면 칸을 새로 그려 채운 값을 바꾼다 (key).
        */}
      <div key={fromKey} className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={`${uid}-product_code`}>제품 코드</label>
          <input id={`${uid}-product_code`} name="product_code" required autoComplete="off"
                 defaultValue={from?.product_code ?? ''} className="input font-mono" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-product_name`}>제품명</label>
          <input id={`${uid}-product_name`} name="product_name" autoComplete="off"
                 defaultValue={from?.product_name ?? ''} className="input" />
        </div>
        {/*
          * 허가(인증 · 신고) 번호 (0095). 서면 허가증에 적힌 번호를 그대로
          * 옮긴다. 갈래를 고르게 하지 않는다 - 그것은 나라와 등급이 정하고,
          * 목록을 내놓는 순간 그 목록이 분류 체계가 된다.
          */}
        <div className="sm:col-span-2">
          <label className="label" htmlFor={`${uid}-license_no`}>
            허가 번호 <span className="text-faint">(인증 · 신고 번호)</span>
          </label>
          <input id={`${uid}-license_no`} name="license_no" autoComplete="off"
                 defaultValue={from?.license_no ?? ''} className="input font-mono" />
          <p className="mt-1 text-xs leading-relaxed text-faint">
            서면 허가증에 적힌 번호를 그대로 옮겨 적습니다.{' '}
            <b className="text-ink">라벨요청서와 편철 표지에 인쇄됩니다.</b>{' '}
            변경허가가 나면 새 개정본으로 등록하십시오 - 지시가 나간 뒤에는
            바꿀 수 없습니다.
          </p>
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor={`${uid}-revision`}>개정 표기</label>
          <input id={`${uid}-revision`} name="revision" required placeholder="Rev.02" autoComplete="off"
                 className="input font-mono" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-effective_from`}>시행일</label>
          <input id={`${uid}-effective_from`} name="effective_from" type="date" className="input tnum" />
        </div>
        <div key={fromKey}>
          <label className="label" htmlFor={`${uid}-item_id`}>
            대표 형명 <span className="text-faint">(채번 · 소요량 기준)</span>
          </label>
          {/*
            * 빈 선택지를 둔다 (UI/UX 검수 2026-11-11). 전에는 첫 형명이 조용히 골라져,
            * 고르지 않고 누르면 엉뚱한 형명에 개정이 붙었다. 제품을 고르면 직전 개정의
            * 대표 형명이 골라진다.
            */}
          <select id={`${uid}-item_id`} name="item_id" required className="input"
                  defaultValue={from && fin.some((i) => i.id === from.item_id) ? from.item_id : ''}>
            <option value="">선택하십시오</option>
            {fin.map((i) => <option key={i.id} value={i.id}>{i.code} · {i.name}</option>)}
          </select>
        </div>
      </div>

      <div className="mt-3">
        <label className="label" htmlFor={`${uid}-note`}>
          개정 사유 <span className="text-faint">(비고)</span>
        </label>
        <input id={`${uid}-note`} name="note" autoComplete="off" maxLength={300} className="input"
               placeholder="서면 제품표준서에 적힌 개정 사유를 그대로 옮깁니다" />
      </div>

      <p className="mt-3 rounded-md bg-canvas px-3 py-2 text-xs leading-relaxed text-muted">
        서면 제품표준서가 정본입니다. 여기에는 개정 표기와 공정 · 자재 구성표,
        그리고 서면에 적힌 개정 사유만 옮겨 기재합니다. 서면 원본은 담지 않고 개정번호로 가리킵니다.
        <br />
        <b className="text-ink">대표 형명</b>은 채번과 소요량 계산이 매이는 자리입니다.
        제품 하나에 형명이 여럿이어도 제품표준서는 제품 코드로 관리합니다.
      </p>
      <Msg state={state} />
      <div className="mt-4 flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">추가</button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
      </div>
        </form>
      </Dialog>
    </>
  );
}

export function VerifyForm({
  id, verified, sheet,
}: {
  id: string;
  verified: boolean;
  /** 대조할 항목. 화면에 옮겨 적힌 값 그대로 */
  sheet?: VerifySheet;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(verifyDeviceMaster, {});
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<Record<string, boolean>>({});

  if (verified) return null;

  const rows = sheet ? verifyRows(sheet) : [];
  const left = rows.filter((r) => !done[r.key]).length;
  const all = rows.length > 0 && left === 0;

  return (
    <div className="rounded-md border border-warn/30 bg-warn-bg p-3">
      <p className="text-sm leading-relaxed text-ink">
        <b>아직 서면 대조 확인 전입니다.</b> 확인 전에는 작업 지시 발행에서 선택할 수 없습니다.
        공정과 자재 구성표를 모두 넣은 뒤, 서면 제품표준서와 한 항목씩 대조하고 확인하십시오.
      </p>
      <button onClick={() => setOpen(true)} className="btn-ghost mt-3">
        서면 대조 확인
      </button>
      <Msg state={state} />

      {/*
        * 대조는 제품당 한 번뿐이다. 그 한 번에 옮겨 적은 값을 항목별로 짚게
        * 한다 (사용자 요청). 한 판에 몰아서 "확인했습니다" 를 누르면 실제로는
        * 아무것도 대조하지 않고 누르게 된다.
        *
        * 마지막 항목까지 짚어야 확인 단추가 열린다. 남은 개수를 계속 보여 주어
        * 어디까지 왔는지 알게 한다.
        */}
      {open && (
        <div role="dialog" aria-modal="true" aria-label="서면 대조 확인"
             className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/45 p-4 backdrop-blur-sm">
          {/* 떠 있는 상자라 면(흰 바탕) · 테두리 · 그림자를 함께 준다. card-raised 만으로는
              면이 없어 뒤 화면이 비쳐 읽기 어려웠다 (사용자 2026-11-09 «팝업에 배경이 있어야») */}
          <div className="qd-panel qd-panel--box card-raised my-6 w-full max-w-3xl overflow-hidden shadow-[var(--sh-3)]">
            <header className="section-head">
              <div>
                <h3 className="text-lg font-semibold text-ink">서면 제품표준서와 대조</h3>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">
                  아래는 이 화면에 기재된 값입니다. 서면과 한 항목씩 견주고 같으면
                  확인하십시오. 다르면 닫고 수정한 뒤 다시 확인하십시오.
                </p>
              </div>
              <span className={`ml-auto shrink-0 tnum text-xs font-semibold ${
                all ? 'text-ok' : 'text-warn'}`}>
                {all ? '전부 대조함' : `남은 ${left}`}
              </span>
            </header>

            <ul className="max-h-[55vh] divide-y divide-line-soft overflow-y-auto">
              {rows.map((r) => (
                <li key={r.key}>
                  <label className="flex cursor-pointer items-start gap-3 px-4 py-2.5 hover:bg-canvas">
                    <input
                      type="checkbox"
                      checked={!!done[r.key]}
                      onChange={(e) =>
                        setDone((d) => ({ ...d, [r.key]: e.target.checked }))}
                      className="mt-0.5 size-4 shrink-0 accent-brand"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="text-xs font-semibold tracking-wide text-muted">
                        {r.group}
                      </span>
                      <span className="block text-sm leading-relaxed text-ink">{r.label}</span>
                      {r.value && (
                        <span className="mt-0.5 block font-mono text-xs text-body">{r.value}</span>
                      )}
                    </span>
                  </label>
                </li>
              ))}
            </ul>

            <form action={action}
                  className="flex flex-wrap items-center gap-2 border-t border-line bg-canvas px-4 py-3">
              <input type="hidden" name="id" value={id} />
              <span className="min-w-0 flex-1 text-xs leading-relaxed text-muted">
                {all
                  ? <>전부 대조했습니다. 확인자로 기록되고 이 개정이 <b className="text-ink">발효(ACTIVE)</b>되어,
                     시행일부터 작업 지시를 발행할 수 있습니다. 되돌릴 수 없습니다.</>
                  : '남은 항목을 모두 확인해야 확인할 수 있습니다.'}
              </span>
              <button type="submit" disabled={!all || pending}
                      className="btn-primary">
                {pending ? '기록 중' : '서면 확인 완료했습니다'}
              </button>
              <button type="button" onClick={() => setOpen(false)}
                      className="btn-ghost">닫기</button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------------------
   대조 목록 만들기

   화면에 옮겨 적힌 값을 그대로 줄로 편다. 사람이 서면을 보며 하나씩 견주는
   단위와 같아야 하므로, 공정은 공정마다 · 자재는 자재마다 한 줄이다.
--------------------------------------------------------------------------- */

export interface VerifySheet {
  productCode: string | null; productName: string | null;
  itemCode: string; revision: string; effectiveFrom: string | null;
  expectedUnits: number | null;
  operations: OperationRow[];
  equipmentByOp: Record<string, string[]>;
}

function verifyRows(s: VerifySheet) {
  const rows: { key: string; group: string; label: string; value?: string }[] = [];

  rows.push({ key: 'product', group: '제품',
    label: '제품 코드와 제품명이 서면과 같습니까?',
    value: `${s.productCode ?? '(비어 있음)'} · ${s.productName ?? '(비어 있음)'}` });
  rows.push({ key: 'item', group: '제품',
    label: '대표 형명(규격)이 서면과 같습니까?', value: s.itemCode });
  rows.push({ key: 'rev', group: '제품',
    label: '개정 표기와 시행일이 서면과 같습니까?',
    value: `${s.revision} · ${s.effectiveFrom || '시행일 없음'}` });
  rows.push({ key: 'units', group: '제품',
    label: '배치당 예상 생산수량이 서면과 같습니까?',
    value: s.expectedUnits === null ? '(비어 있음)' : `${s.expectedUnits}개` });

  rows.push({ key: 'op-count', group: '공정',
    label: `공정 수가 서면과 같습니까? 빠진 공정이 없습니까?`,
    value: `${s.operations.length}개` });

  for (const op of s.operations) {
    const eq = s.equipmentByOp[op.id] ?? [];
    rows.push({
      key: `op-${op.id}`, group: `공정 ${op.seq}`,
      label: `${chem(op.name)} · 순서 · 코드 · 기록 단위 · 설비가 서면과 같습니까?`,
      value: [op.code, op.after_cutting ? '제품 로트 단위' : '배치 단위',
              ...(op.splits_models ? ['형명 갈림'] : []),
              eq.length ? eq.join(' · ') : '설비 없음'].join(' · '),
    });
    for (const b of op.bom) {
      rows.push({
        key: `bom-${b.id}`, group: `공정 ${op.seq} 자재`,
        label: `${b.item_name} · 소요량 기준과 수량이 서면과 같습니까?`,
        value: b.basis === 'PER_UNIT'
          ? `제품 1개당 ${num(b.qty_per_unit)} ${b.usage_uom}`
          : b.tiers.length
            ? b.tiers.map((t) =>
                `${t.min_sheets}~${t.max_sheets ?? ''} ${tierQty(t)} ${b.usage_uom}`).join(' / ')
            : '장입 구간 미등록',
      });
    }
  }

  return rows;
}

/* -------------------------------------------------------------------------- */

export function AddOperationForm({ dm, nextSeq }: { dm: string; nextSeq: number }) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(addOperation, {});
  return (
    <form action={action} className="border-t border-line bg-canvas p-4">
      <input type="hidden" name="device_master_id" value={dm} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <div>
          <label className="label" htmlFor={`${uid}-seq`}>순번</label>
          <input id={`${uid}-seq`} name="seq" type="number" min="1" defaultValue={nextSeq} required className="input tnum" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-typical_day`}>보통 일차</label>
          <input id={`${uid}-typical_day`} name="typical_day" type="number" min="1" placeholder="비워도 됨"
                 className="input tnum" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-code`}>공정 코드</label>
          <input id={`${uid}-code`} name="code" required autoComplete="off"
                 className="input font-mono" />
        </div>
        <div className="lg:col-span-2">
          <label className="label" htmlFor={`${uid}-name`}>공정명</label>
          <input id={`${uid}-name`} name="name" required autoComplete="off" className="input" />
        </div>
        <label className="flex items-center gap-2 self-end pb-2 text-sm text-ink">
          <input type="checkbox" name="after_cutting" className="size-4 accent-brand" />
          제품 로트 단위 공정
        </label>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" name="splits_models" className="size-4 accent-brand" />
          형명이 갈리는 공정
        </label>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" name="takes_rework" className="size-4 accent-brand" />
          재작업 수량을 적는다
        </label>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">
        제품 로트 단위 공정은 기록이 <b className="text-ink">제품 로트</b>에 붙고, 그 앞은
        <b className="text-ink"> 배치</b>에 붙습니다. <b className="text-ink">갈라지는 공정
        자체는 배치 단위</b>입니다 - 자르는 일은 아직 배치 하나로 일어납니다.
        형명이 갈리는 공정을 표시하면 현장이 그 공정에서 형명별 수량을 적습니다. 표시하지
        않으면 제품 로트 단위 공정 바로 앞 공정이 갈림입니다.
        보통 일차는 참고값이며 실제 기록 일차를 제약하지 않습니다.
      </p>
      <Msg state={state} />
      <div className="mt-3">
        <button type="submit" disabled={pending} className="btn-ghost">공정 추가</button>
      </div>
    </form>
  );
}

export function AddBomForm({ dm, op, items, fix }: {
  dm: string; op: OperationRow; items: ItemOption[];
  /** 고를 자재가 없을 때 품목을 등록하러 가는 자리 */
  fix?: Fix;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(addBom, {});
  const [basis, setBasis] = useState('SHEET_TIER');
  const used = new Set(op.bom.map((b) => b.component_item_id));
  const pool = items.filter((i) => i.type !== 'FIN' && i.type !== 'RAW' && !used.has(i.id));

  return (
    <form action={action} className="grid gap-3 border-t border-line bg-canvas p-3 sm:grid-cols-4">
      <input type="hidden" name="device_master_id" value={dm} />
      <input type="hidden" name="operation_id" value={op.id} />
      <div className="sm:col-span-2">
        <label className="label" htmlFor={`${uid}-component_item_id`}>자재</label>
        {/* 빈 선택지 (UI/UX 검수 2026-11-11). 첫 자재가 조용히 구성표에 들어가지 않게 한다 */}
        <select id={`${uid}-component_item_id`} name="component_item_id" required defaultValue=""
                className="input">
          <option value="">선택하십시오</option>
          {pool.map((i) => (
            <option key={i.id} value={i.id}>{i.code} · {i.name} ({i.usage_uom})</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-basis`}>소요량 기준</label>
        <select id={`${uid}-basis`} name="basis" value={basis} onChange={(e) => setBasis(e.target.value)}
                className="input">
          <option value="SHEET_TIER">장입 구간 기준</option>
          <option value="PER_UNIT">제품 개수 기준</option>
        </select>
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-qty_per_unit`}>
          {basis === 'PER_UNIT' ? '제품 1개당' : '구간별로 따로 입력'}
        </label>
        <input id={`${uid}-qty_per_unit`} name="qty_per_unit" type="number" step="any" min="0"
               disabled={basis !== 'PER_UNIT'}
               className="input tnum" />
      </div>
      <div className="sm:col-span-4">
        <Msg state={state} />
        <button type="submit" disabled={pending || pool.length === 0}
                className="btn-ghost mt-2">
          자재 추가
        </button>
        {pool.length === 0 && (
          <Unblock fix={fix} align="start" className="mt-2"
                   why="이 공정에 더 넣을 수 있는 자재 품목이 없습니다."
                   todo="자재 품목 등록하기" />
        )}
      </div>
    </form>
  );
}

/* ---------------------------------------------------------------------------
   적어 넣은 것을 고치는 자리 (5차 감사 A3)

   전에는 추가만 되었다. 오기가 나면 개정본을 새로 만들어 처음부터 다시 넣는
   수밖에 없었다. 0084 는 발행 전이면 열어 두었는데 화면이 문을 안 냈다.

   발행 뒤에는 이 폼들이 아예 나오지 않는다 (editable). DB 도 같은 것을
   막는다 (0089) - 응용에서만 막은 건 검증이 아니다 (§1-2).
--------------------------------------------------------------------------- */
/*
 * 공정 지우기 (0124). 되돌릴 수 없으므로 한 번 더 묻는다. 함께 지워지는 것을
 * 그 자리에서 말한다 - 자재 구성표와 설비 연결이 따라간다.
 */
function DeleteOperationForm({ dm, op }: { dm: string; op: OperationRow }) {
  const [state, action, pending] = useActionState<FormState, FormData>(deleteOperation, {});
  const { open, setOpen } = useDialog(state);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
              className="qd-text-action qd-text-action--danger">
        공정 지우기
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="공정 지우기"
              note={<><code className="font-mono">{op.code}</code> {chem(op.name)}</>}>
        <form action={action}>
          <input type="hidden" name="id" value={op.id} />
          <input type="hidden" name="device_master_id" value={dm} />
          <p className="text-sm leading-relaxed text-ink">
            이 공정과 함께 자재 구성표 {op.bom.length}종과 설비 연결이 지워집니다.
            되돌릴 수 없고, 지운 내용은 감사추적에 남습니다.
          </p>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            서면 대조를 마친 표준서라면 대조 확인이 풀립니다. 다시 대조해야 작업 지시에서 고를 수 있습니다.
          </p>
          <Msg state={state} />
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">
              그만두기
            </button>
            <button type="submit" disabled={pending} className="btn-danger">
              {pending ? '지우는 중' : '지우기'}
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

export function EditOperationForm({ dm, op, extra }: {
  dm: string; op: OperationRow;
  /** 같은 줄에 나란히 서는 다른 동작 (공정 지우기) */
  extra?: React.ReactNode;
}) {
  const uid = useId();
  const [show, setShow] = useState(false);
  const [state, action, pending] = useActionState<FormState, FormData>(updateOperation, {});

  /*
   * 고치기와 지우기는 한 줄에 같은 모양(글귀)으로 선다 (사용자 2026-11-09 «디자인 통일성»).
   * 전에는 고치기가 상자 단추, 지우기가 글귀로 따로 한 줄씩이었다. 지우기는 위험색만 다르다.
   */
  if (!show) {
    return (
      <div className="flex items-center gap-4 border-b border-line-soft px-4 py-2.5">
        <button type="button" onClick={() => setShow(true)} className="qd-text-action">
          공정 고치기
        </button>
        {extra}
      </div>
    );
  }

  return (
    <form action={action} className="border-b border-line-soft px-4 py-3">
      <input type="hidden" name="device_master_id" value={dm} />
      <input type="hidden" name="id" value={op.id} />
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-20">
          <label className="label" htmlFor={`${uid}-seq`}>순번</label>
          <input id={`${uid}-seq`} name="seq" type="number" min="1" required
                 defaultValue={op.seq} className="input tnum" />
        </div>
        <div className="w-44">
          <label className="label" htmlFor={`${uid}-code`}>공정 코드</label>
          <input id={`${uid}-code`} name="code" required autoComplete="off"
                 defaultValue={op.code} className="input font-mono" />
        </div>
        <div className="min-w-44 flex-1">
          <label className="label" htmlFor={`${uid}-name`}>공정 이름</label>
          <input id={`${uid}-name`} name="name" required autoComplete="off"
                 defaultValue={op.name} className="input" />
        </div>
        <div className="w-24">
          <label className="label" htmlFor={`${uid}-day`}>보통 일차</label>
          <input id={`${uid}-day`} name="typical_day" type="number" min="1"
                 defaultValue={op.typical_day ?? ''} placeholder="비움"
                 className="input tnum" />
        </div>
        <label className="flex h-[var(--tap)] items-center gap-1.5 text-sm text-ink">
          <input type="checkbox" name="after_cutting" defaultChecked={op.after_cutting} />
          제품 로트 단위
        </label>
        <label className="flex h-[var(--tap)] items-center gap-1.5 text-sm text-ink">
          <input type="checkbox" name="splits_models" defaultChecked={op.splits_models} />
          형명 갈림
        </label>
        <label className="flex h-[var(--tap)] items-center gap-1.5 text-sm text-ink">
          <input type="checkbox" name="takes_rework" defaultChecked={op.takes_rework} />
          재작업 수량
        </label>
        <button type="submit" disabled={pending} className="btn-quiet">
          {pending ? '고치는 중' : '고친다'}
        </button>
        <button type="button" onClick={() => setShow(false)}
                className="btn-ghost">취소</button>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-faint">
        공정 코드와 이름, 보통 일차는 작업 지시서에 인쇄됩니다. 제품 로트 단위로 바꾸면
        그 공정의 기록이 제품 로트에 붙습니다. <b className="text-ink">형명 갈림</b>을 켜면
        현장이 이 공정에서 형명별 수량을 적고, 다른 공정의 표시는 꺼집니다.
        <b className="text-ink"> 재작업 수량</b>을
        켜면 현장 마감 화면에 그 칸이 납니다 - 제조기록서에 인쇄됩니다.
      </p>
      <Msg state={state} />
    </form>
  );
}

export function EditBomForm({ dm, bom }: { dm: string; bom: BomRow }) {
  const uid = useId();
  const [show, setShow] = useState(false);
  const [basis, setBasis] = useState(bom.basis);
  const [state, action, pending] = useActionState<FormState, FormData>(updateBom, {});

  if (!show) {
    return (
      <div className="px-3 pb-2">
        <button type="button" onClick={() => setShow(true)} className="btn-quiet">
          자재 고치기
        </button>
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-wrap items-end gap-2 px-3 pb-3">
      <input type="hidden" name="device_master_id" value={dm} />
      <input type="hidden" name="id" value={bom.id} />
      <div className="w-40">
        <label className="label" htmlFor={`${uid}-basis`}>기준</label>
        <select id={`${uid}-basis`} name="basis" value={basis}
                onChange={(e) => setBasis(e.target.value as BomRow['basis'])}
                className="input">
          <option value="SHEET_TIER">장입 구간 기준</option>
          <option value="PER_UNIT">제품 개수 기준</option>
        </select>
      </div>
      {basis === 'PER_UNIT' && (
        <div className="w-32">
          <label className="label" htmlFor={`${uid}-per`}>1개당 소요량</label>
          <input id={`${uid}-per`} name="qty_per_unit" type="number" step="any" min="0.0001"
                 required defaultValue={bom.qty_per_unit ?? ''}
                 className="input tnum" />
        </div>
      )}
      <button type="submit" disabled={pending} className="btn-quiet">
        {pending ? '고치는 중' : '고친다'}
      </button>
      <button type="button" onClick={() => setShow(false)}
              className="btn-ghost">취소</button>
      <div className="w-full"><Msg state={state} /></div>
    </form>
  );
}

export function EditTierForm({ dm, tier }: { dm: string; tier: Tier }) {
  const uid = useId();
  const [show, setShow] = useState(false);
  const [state, action, pending] = useActionState<FormState, FormData>(updateTier, {});

  if (!show) {
    return (
      <button type="button" onClick={() => setShow(true)}
              className="qd-text-action">고치기</button>
    );
  }

  return (
    <form action={action} className="flex flex-wrap items-end gap-1.5">
      <input type="hidden" name="device_master_id" value={dm} />
      <input type="hidden" name="id" value={tier.id} />
      <div className="w-20">
        <label className="label" htmlFor={`${uid}-min`}>하한</label>
        <input id={`${uid}-min`} name="min_sheets" type="number" min="1" required
               defaultValue={tier.min_sheets} className="input tnum" />
      </div>
      <div className="w-20">
        <label className="label" htmlFor={`${uid}-max`}>상한</label>
        <input id={`${uid}-max`} name="max_sheets" type="number" min="1" placeholder="없음"
               defaultValue={tier.max_sheets ?? ''} className="input tnum" />
      </div>
      <div className="w-24">
        <label className="label" htmlFor={`${uid}-q`}>소요량</label>
        <input id={`${uid}-q`} name="qty" type="number" step="any" min="0.0001" required
               defaultValue={Number(tier.qty)} className="input tnum" />
      </div>
      <div className="w-24">
        <label className="label" htmlFor={`${uid}-qm`}>소요량 상한</label>
        <input id={`${uid}-qm`} name="qty_max" type="number" step="any" min="0.0001" placeholder="없음"
               defaultValue={tier.qty_max != null ? Number(tier.qty_max) : ''}
               className="input tnum" />
      </div>
      <button type="submit" disabled={pending} className="qd-text-action">
        {pending ? '중' : '고친다'}
      </button>
      <button type="button" onClick={() => setShow(false)}
              className="qd-text-action">취소</button>
      <div className="w-full"><Msg state={state} /></div>
    </form>
  );
}

/* -------------------------------------------------------------------------- */

/*
 * 지시가 나간 개정본에서 비어 있던 소요량 상한만 적는다 (0128).
 * 작업표준서가 "292 ~ 293 g" 으로 준 양을 처음 옮길 때 하한만 들어간 경우다.
 */
export function TierRangeForm({ dm, tier, uom }: { dm: string; tier: Tier; uom: string }) {
  const uid = useId();
  const [show, setShow] = useState(false);
  const [state, action, pending] = useActionState<FormState, FormData>(setTierMax, {});

  if (!show) {
    return (
      <button type="button" onClick={() => setShow(true)}
              className="qd-text-action">범위 적기</button>
    );
  }
  return (
    <form action={action} className="flex flex-wrap items-end justify-end gap-1.5">
      <input type="hidden" name="device_master_id" value={dm} />
      <input type="hidden" name="id" value={tier.id} />
      <input type="hidden" name="qty" value={Number(tier.qty)} />
      <div className="w-28 text-left">
        <label className="label" htmlFor={`${uid}-qm`}>
          {num(tier.qty)} ~ ({uom})
        </label>
        <input id={`${uid}-qm`} name="qty_max" type="number" step="any" required
               min={Number(tier.qty)} className="input tnum" />
      </div>
      <button type="submit" disabled={pending} className="qd-text-action">
        {pending ? '중' : '적기'}
      </button>
      <button type="button" onClick={() => setShow(false)}
              className="qd-text-action">취소</button>
      <div className="w-full"><Msg state={state} /></div>
    </form>
  );
}

/* -------------------------------------------------------------------------- */

export function AddTierForm({ dm, bom }: { dm: string; bom: BomRow }) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(addTier, {});
  const last = bom.tiers.at(-1);
  const nextMin = last?.max_sheets ? last.max_sheets + 1 : 1;

  return (
    <form action={action} className="flex flex-wrap items-end gap-2 px-3 pb-3">
      <input type="hidden" name="device_master_id" value={dm} />
      <input type="hidden" name="dmr_bom_id" value={bom.id} />
      <div className="w-24">
        <label className="label" htmlFor={`${uid}-min_sheets`}>장입 하한</label>
        <input id={`${uid}-min_sheets`} name="min_sheets" type="number" min="1" defaultValue={nextMin} required
               className="input tnum" />
      </div>
      <div className="w-24">
        <label className="label" htmlFor={`${uid}-max_sheets`}>상한</label>
        <input id={`${uid}-max_sheets`} name="max_sheets" type="number" min="1" placeholder="없음"
               className="input tnum" />
      </div>
      <div className="w-28">
        <label className="label" htmlFor={`${uid}-qty`}>소요량</label>
        <input id={`${uid}-qty`} name="qty" type="number" step="any" min="0.0001" required
               className="input tnum" />
      </div>
      <div className="w-28">
        <label className="label" htmlFor={`${uid}-qty_max`}>소요량 상한</label>
        <input id={`${uid}-qty_max`} name="qty_max" type="number" step="any" min="0.0001" placeholder="없음"
               className="input tnum" />
      </div>
      <button type="submit" disabled={pending} className="btn-quiet">
        구간 추가
      </button>
      <div className="w-full"><Msg state={state} /></div>
    </form>
  );
}

/* -------------------------------------------------------------------------- */

type EquipOption = { id: string; code: string; name: string; linked: boolean };

/*
 * 이 공정에서 쓰는 설비 (사용자 2026-11-09 «공정 순서에서 설비를 리스트로 골라 연동»).
 *
 * 걸린 설비는 목록으로 보이고, 목록에서 골라 «걸기» 를 누르면 붙는다. 전에는 칩만
 * 있었고 설비가 하나도 없으면 칸 자체가 숨어서 어디서 거는지 보이지 않았다.
 *
 * 떼도 지워지지 않는다 (§10) - 현장 타일에서 빠질 뿐이다. 발행 여부와 무관하게
 * 고칠 수 있다. 화면이 무엇을 보여 줄지에 대한 설정이지 기록이 아니다.
 */
function OperationEquipment({ op, equipment }: { op: OperationRow; equipment: EquipOption[] }) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(linkOperation, {});
  const linked = equipment.filter((e) => e.linked);
  const free = equipment.filter((e) => !e.linked);

  return (
    <div className="border-b border-line-soft px-4 py-3">
      <p className="label mb-2">이 공정에서 쓰는 설비</p>
      {equipment.length === 0 ? (
        <p className="text-xs leading-relaxed text-faint">
          등록된 설비가 없습니다. <Link href="/equipment" className="qd-text-action">설비</Link> 화면에서
          등록하면 여기서 골라 걸 수 있습니다.
        </p>
      ) : (
        <>
          {linked.length === 0 ? (
            <p className="mb-2 text-xs text-faint">걸린 설비가 없습니다.</p>
          ) : (
            <ul className="mb-2 divide-y divide-line-soft rounded-md border border-line bg-surface">
              {linked.map((e) => (
                <li key={e.id} className="flex items-center gap-3 px-3 py-2">
                  <code className="font-mono text-sm">{e.code}</code>
                  <span className="text-sm text-ink">{e.name}</span>
                  <form action={action} className="ml-auto">
                    <input type="hidden" name="equipment_id" value={e.id} />
                    <input type="hidden" name="operation_id" value={op.id} />
                    <input type="hidden" name="on" value="0" />
                    <button type="submit" disabled={pending} className="qd-text-action">떼기</button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          {free.length > 0 && (
            <form action={action} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="operation_id" value={op.id} />
              <input type="hidden" name="on" value="1" />
              <label htmlFor={`${uid}-equipment_id`} className="sr-only">걸 설비</label>
              <select id={`${uid}-equipment_id`} name="equipment_id" required defaultValue=""
                      className="input w-auto min-w-64">
                <option value="" disabled>설비 고르기</option>
                {free.map((e) => (
                  <option key={e.id} value={e.id}>{e.code} {e.name}</option>
                ))}
              </select>
              <button type="submit" disabled={pending} className="btn-ghost">걸기</button>
            </form>
          )}
          {state.error && <p role="alert" className="mt-2 text-xs text-danger">{state.error}</p>}
        </>
      )}
    </div>
  );
}

export function OperationCard({ dm, op, items, editable, rangeable = false, equipment = [], bomFix }: {
  dm: string; op: OperationRow; items: ItemOption[]; editable: boolean;
  /** 지시가 나간 뒤에도 비어 있는 소요량 상한은 적을 수 있다 (0128) */
  rangeable?: boolean;
  /** 자재 구성표에 넣을 품목이 없을 때 가는 자리 */
  bomFix?: Fix;
  /** 걸 수 있는 설비 전체와 이 공정에 걸렸는지. 펼친 공정에서 목록으로 골라 건다 */
  equipment?: EquipOption[];
}) {
  const [open, setOpen] = useState(false);
  const linkedCodes = equipment.filter((e) => e.linked).map((e) => e.code);

  return (
    <div className="border-b border-line last:border-0">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-canvas"
      >
        <span className="w-7 shrink-0 text-center text-sm font-semibold tnum text-faint">{op.seq}</span>
        <code className="font-mono text-sm text-muted">{op.code}</code>
        <span className="text-sm font-semibold text-ink">{chem(op.name)}</span>
        <Tag tone={op.after_cutting ? 'brand' : 'quiet'}>
          {op.after_cutting ? '제품 로트 단위' : '배치 단위'}
        </Tag>
        {op.splits_models && <Tag tone="brand">형명 갈림</Tag>}
        {/* 참고값이라 조용히 둔다. 적히지 않았으면 아무것도 나오지 않는다 */}
        {op.typical_day !== null && (
          <span className="tnum text-sm text-faint">보통 {op.typical_day}일차</span>
        )}
        <span className="ml-auto text-sm text-muted">
          자재 {op.bom.length}종
          {linkedCodes.length > 0 &&
            ` · 설비 ${linkedCodes.length > 3 ? `${linkedCodes.length}대` : linkedCodes.join(' · ')}`}
          {' '}{open ? '접기' : '펼치기'}
        </span>
      </button>

      {open && (
        <div className="bg-canvas/50">
          {editable && (
            <EditOperationForm dm={dm} op={op} extra={<DeleteOperationForm dm={dm} op={op} />} />
          )}

          {/*
            * 보통 몇 일차. 실제 일차는 현장이 정하므로 여기 값은 계획을 돕는
            * 참고값이고, 어긋나도 검토 지원에 올리지 않는다.
            */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line-soft px-4 py-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="label mb-0">보통 일차</span>
              <InfoTip label="보통 일차">
                공정 목록과 작업 지시서에 함께 나옵니다. 실제 기록 일차를 막지 않습니다.
              </InfoTip>
            </span>
            <TypicalDayForm id={op.id} dm={dm} value={op.typical_day} />
          </div>

          <OperationEquipment op={op} equipment={equipment} />
          {op.bom.length === 0 ? (
            <p className="px-4 py-3 text-xs text-faint">등록된 자재가 없습니다.</p>
          ) : (
            <div className="space-y-2 px-4 py-3">
              {op.bom.map((b) => (
                <div key={b.id} className="rounded-md border border-line bg-surface">
                  <div className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <code className="font-mono text-xs font-semibold">{b.item_code}</code>
                    <span className="text-sm text-ink">{b.item_name}</span>
                    <Tag tone={b.basis === 'PER_UNIT' ? 'info' : 'quiet'}>
                      {b.basis === 'PER_UNIT'
                        ? `제품 1개당 ${num(b.qty_per_unit)} ${b.usage_uom}`
                        : '장입 구간 기준'}
                    </Tag>
                  </div>
                  {editable && <EditBomForm dm={dm} bom={b} />}
                  {b.basis === 'SHEET_TIER' && (
                    <>
                      {b.tiers.length > 0 && (
                        <table className="qd-table qd-table--hangul">
                          <thead>
                            <tr>
                              <th className="th">장입 구간</th>
                              <th className="th text-right">소요량</th>
                              {(editable || rangeable) && <th className="th" />}
                            </tr>
                          </thead>
                          <tbody>
                            {b.tiers.map((tr) => (
                              <tr key={tr.id}>
                                <td className="td tnum ">
                                  {tr.min_sheets} ~ {tr.max_sheets ?? '제한 없음'}
                                </td>
                                <td className="td tnum text-right ">
                                  {tierQty(tr)} {b.usage_uom}
                                </td>
                                {editable ? (
                                  <td className="td text-right">
                                    <EditTierForm dm={dm} tier={tr} />
                                  </td>
                                ) : rangeable && (
                                  <td className="td text-right">
                                    {tr.qty_max == null && (
                                      <TierRangeForm dm={dm} tier={tr} uom={b.usage_uom} />
                                    )}
                                  </td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                      {editable && <AddTierForm dm={dm} bom={b} />}
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
          {editable && <AddBomForm dm={dm} op={op} items={items} fix={bomFix} />}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------------------
   배치당 예상 생산수량

   계획 참고값이다. 실제 수량은 재단에서 정해지고, 배치별 계획은 예정 형명이
   맡는다. 이 값은 그 계획을 세울 때의 출발점이라 발행 후에도 고칠 수 있다.
--------------------------------------------------------------------------- */
/* ---------------------------------------------------------------------------
   배치 장입 범위 · 멸균 발송 박스 (M5-1 · §2.0)

   전에는 `check (sheet_count between 1 and 30)` 으로 표 정의에 박혀 있었다.
   30 은 DX2401 의 값이지 프로그램의 성질이 아니다.

   DDL 에는 "0장이나 음수는 자료가 될 수 없다" 는 바깥 울타리만 남기고, 실제
   범위는 여기서 정한다. 상한을 비우면 상한이 없다.
--------------------------------------------------------------------------- */
export function DmrLimitsForm({
  id, sheetMin, sheetMax, boxQty, loadUnit, usableW, usableH, rawItemId, rawItems,
}: {
  id: string; sheetMin: number | null; sheetMax: number | null; boxQty: number | null;
  /** 한 장에서 쓸 수 있는 크기 (cm). 둘 다 비면 정하지 않은 것 */
  usableW: number | null; usableH: number | null;
  rawItemId: string | null;
  rawItems: { id: string; code: string; name: string }[];
  /** 장입 수량의 단위 (0101). 비면 숫자만 보여 준다 */
  loadUnit: string | null;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(setDmrLimits, {});

  return (
    <form action={action}
          className="flex flex-wrap items-end gap-2 border-t border-line-soft px-4 py-3">
      <input type="hidden" name="id" value={id} />
      <div className="w-28">
        <label className="label" htmlFor={`${uid}-sheet_min`}>장입 하한</label>
        <input id={`${uid}-sheet_min`} name="sheet_min" type="number" min={1} defaultValue={sheetMin ?? ''}
               placeholder="1" className="input tnum" />
      </div>
      <div className="w-28">
        <label className="label" htmlFor={`${uid}-sheet_max`}>장입 상한</label>
        <input id={`${uid}-sheet_max`} name="sheet_max" type="number" min={1} defaultValue={sheetMax ?? ''}
               placeholder="없음" className="input tnum" />
      </div>
      <div className="w-28">
        <label className="label" htmlFor={`${uid}-load_unit`}>장입 단위</label>
        {/*
          * 장입 수량의 단위 (0101). `장` 은 이 제조소의 값이지 프로그램의
          * 성질이 아니다 - 액상이면 L, 분말이면 kg 다. 비우면 화면과 종이가
          * 숫자만 보여 준다. 지어낸 단위를 붙이는 것보다 낫다 (§2.0).
          */}
        <input id={`${uid}-load_unit`} name="load_unit" defaultValue={loadUnit ?? ''}
               autoComplete="off" placeholder="장" className="input" />
      </div>

      <div className="w-36">
        <label className="label" htmlFor={`${uid}-steril_box_qty`}>멸균 박스 한 개 수량</label>
        <input id={`${uid}-steril_box_qty`} name="steril_box_qty" type="number" min={1} defaultValue={boxQty ?? ''}
               placeholder="없음" className="input tnum" />
      </div>
      <div className="w-28">
        <label className="label" htmlFor={`${uid}-usable_w`}>유효 가로 (cm)</label>
        <input id={`${uid}-usable_w`} name="usable_w" type="number" min={0.1} step={0.1}
               defaultValue={usableW ?? ''} placeholder="없음" className="input tnum" />
      </div>
      <div className="w-28">
        <label className="label" htmlFor={`${uid}-usable_h`}>유효 세로 (cm)</label>
        <input id={`${uid}-usable_h`} name="usable_h" type="number" min={0.1} step={0.1}
               defaultValue={usableH ?? ''} placeholder="없음" className="input tnum" />
      </div>
      <div className="w-64">
        <label className="label" htmlFor={`${uid}-raw_item_id`}>원료 품목</label>
        <select key={rawItemId ?? ''} id={`${uid}-raw_item_id`} name="raw_item_id"
                defaultValue={rawItemId ?? ''}
                className="input">
          <option value="">정하지 않음</option>
          {rawItems.map((i) => <option key={i.id} value={i.id}>{i.code} · {i.name}</option>)}
        </select>
      </div>
      <button type="submit" disabled={pending} className="btn-ghost">
        장입 범위 저장
      </button>
      <span className="pb-2 text-xs leading-relaxed text-faint">
        범위를 벗어난 장수로는 발행되지 않습니다. 상한을 비우면 상한이 없습니다. 유효 가로 · 세로는 둘 다 넣거나 둘 다 비웁니다.
      </span>
      <Msg state={state} className="w-full" />
    </form>
  );
}

export function ExpectedUnitsForm({ id, value }: { id: string; value: number | null }) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(setExpectedUnits, {});

  return (
    <form action={action}
          className="flex flex-wrap items-end gap-2 border-t border-line-soft px-4 py-3">
      <input type="hidden" name="id" value={id} />
      <div className="w-52 has-tip">
        <label className="label" htmlFor={`${uid}-expected_units`}>배치당 예상 생산수량 (계획 참고값)</label>
        <input id={`${uid}-expected_units`} name="expected_units" type="number" min={1}
               defaultValue={value ?? ''} placeholder="예: 204"
               className="input tnum" />
        <InfoTip label="배치당 예상 생산수량 (계획 참고값)">
          실제 수량은 제조번호가 붙을 때 정해집니다. 발행을 제약하지 않습니다.
        </InfoTip>
      </div>
      <button type="submit" disabled={pending} className="btn-ghost">
        예상 수량 저장
      </button>
      <Msg state={state} className="w-full" />
    </form>
  );
}

/* ---------------------------------------------------------------------------
   보통 몇 일차

   공정을 늘어놓는 자리마다 작게 함께 나온다. 실제 일차를 제약하지 않는
   참고값이라 폼도 작게 둔다.
--------------------------------------------------------------------------- */
export function TypicalDayForm({ id, dm, value }: {
  id: string; dm: string; value: number | null;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(setTypicalDay, {});
  return (
    <form action={action} className="inline-flex items-center gap-1.5">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="device_master_id" value={dm} />
      <input name="typical_day" type="number" min="1" defaultValue={value ?? ''}
             placeholder="일차" aria-label="보통 일차"
             className="input w-16 tnum" />
      <button type="submit" disabled={pending} className="qd-text-action">
        저장
      </button>
      {state.error && <span className="text-xs text-danger">{state.error}</span>}
    </form>
  );
}

/* ---------------------------------------------------------------------------
   완제품검사 시료 채취 기준

   생산 수량 구간별 시료 수다. 시약의 장입 구간(SHEET_TIER)과 같은 모양이며,
   같은 이유로 비례하지 않는다. 근거 문구를 함께 받아 화면과 현장에 같이 내보낸다
   - 숫자만 있으면 검토자가 그 숫자를 확인할 방법이 없다 (§6).
--------------------------------------------------------------------------- */
export interface SampleTier {
  id: string; min_qty: number; max_qty: number | null; sample_qty: number;
}

export function SamplePlanForm({ id, tiers, basis }: {
  id: string; tiers: SampleTier[]; basis: string | null;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [tState, tAction, tPending] = useActionState<FormState, FormData>(addSampleTier, {});
  const [bState, bAction, bPending] = useActionState<FormState, FormData>(setSampleBasis, {});

  return (
    <div className="border-t border-line-soft px-4 py-3">
      <div className="flex items-center gap-1.5">
        <span className="label mb-0">완제품검사 시료 채취 기준</span>
        <InfoTip label="완제품검사 시료 채취 기준">
          생산 수량 구간별 시료 수입니다. 현장의 제조번호 부여 화면이 이 표를 보고
          안내합니다.
        </InfoTip>
      </div>

      {tiers.length > 0 && (
        <table className="qd-table qd-table--hangul mt-2 max-w-md" data-grow="0">
          <thead>
            <tr>
              <th className="th">생산 수량</th>
              <th className="th text-right">시료 수</th>
            </tr>
          </thead>
          <tbody>
            {tiers.map((t) => (
              <tr key={t.id}>
                <td className="td tnum">
                  {num(t.min_qty)} ~ {num(t.max_qty)}
                  {t.max_qty === null && <span className="text-faint"> (상한 없음)</span>}
                </td>
                <td className="td tnum text-right font-semibold">{num(t.sample_qty)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <form action={tAction} className="mt-2 flex flex-wrap items-end gap-2">
        <input type="hidden" name="id" value={id} />
        <div className="w-24">
          <label className="label" htmlFor={`${uid}-min_qty`}>구간 시작</label>
          <input id={`${uid}-min_qty`} name="min_qty" type="number" min={1} required placeholder="1"
                 className="input tnum" />
        </div>
        <div className="w-24">
          <label className="label" htmlFor={`${uid}-max_qty`}>구간 끝</label>
          <input id={`${uid}-max_qty`} name="max_qty" type="number" min={1} placeholder="비우면 무제한"
                 className="input tnum" />
        </div>
        <div className="w-24">
          <label className="label" htmlFor={`${uid}-sample_qty`}>시료 수</label>
          <input id={`${uid}-sample_qty`} name="sample_qty" type="number" min={0} required placeholder="예: 3"
                 className="input tnum" />
        </div>
        <button type="submit" disabled={tPending} className="btn-ghost">
          구간 추가
        </button>
        <span className="pb-2 text-xs leading-relaxed text-faint">
          같은 시작값을 다시 입력하면 그 구간이 갱신됩니다.
        </span>
        <Msg state={tState} className="w-full" />
      </form>

      <form action={bAction} className="mt-2 flex flex-wrap items-end gap-2">
        <input type="hidden" name="id" value={id} />
        <div className="min-w-0 flex-1">
          <label className="label" htmlFor={`${uid}-sample_basis`}>근거</label>
          <input id={`${uid}-sample_basis`} name="sample_basis" defaultValue={basis ?? ''}
                 placeholder="예: 검사기준서 문서번호와 표 번호"
                 className="input" />
        </div>
        <button type="submit" disabled={bPending} className="btn-ghost">
          근거 저장
        </button>
        <Msg state={bState} className="w-full" />
      </form>

      {tiers.length === 0 && (
        <p className="mt-2 text-xs leading-relaxed text-muted">
          등록된 구간이 없으면 현장에 아무것도 안내하지 않습니다.
          잘못된 수를 안내하는 것보다 안내하지 않는 편이 낫습니다.
        </p>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------------------
   제품 코드 · 제품명

   최상위 관리 코드다 (DX2401). 완제품 형명(PD05050510)은 그 아래의 규격이므로
   화면과 인쇄물의 "제품" 자리에는 이 값이 나가야 한다.
--------------------------------------------------------------------------- */
/* ---------------------------------------------------------------------------
   개정 사유 (비고)

   개정 표기(Rev.03)만으로는 무엇이 왜 바뀌었는지 알 수 없다. 나중에 이력을
   훑어도 번호만 나란히 있을 뿐이라, 서면 제품표준서 두 벌을 꺼내 견줘야 한다.

   서면에 적힌 개정 사유를 한 줄로 옮긴다. 시스템이 무엇이 바뀌었는지 계산하지
   않는다 (§1). 서명이 든 값이 아니므로 나중에 고칠 수 있고, 고친 사실은
   감사추적에 남는다.
--------------------------------------------------------------------------- */
/*
 * 시행일 (UI/UX 검수 2026-11-11). 작업 지시가 나가기 전에만 그린다 (workbench).
 * 무엇이 바뀌는지 단추 옆에 적는다 - 비어 있던 날을 정하면 대조가 남고, 정해 둔
 * 날을 바꾸면 대조가 풀린다 (0134).
 */
export function EffectiveFromForm({ id, value, verified }: {
  id: string; value: string | null; verified: boolean;
}) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(setEffectiveFrom, {});
  return (
    <form action={action}
          className="flex flex-wrap items-end gap-2 border-t border-line-soft px-4 py-3">
      <input type="hidden" name="id" value={id} />
      <div className="w-44">
        <label className="label" htmlFor={`${uid}-effective_from`}>시행일</label>
        <input id={`${uid}-effective_from`} name="effective_from" type="date"
               defaultValue={value ?? ''} className="input tnum" />
      </div>
      <button type="submit" disabled={pending} className="btn-ghost">
        시행일 저장
      </button>
      <span className="pb-2 text-xs leading-relaxed text-faint">
        서면 제품표준서의 시행일을 옮겨 적습니다. 그날부터 작업 지시를 낼 수 있고,
        지시가 나간 뒤에는 바꿀 수 없습니다.
        {verified && value && <b className="text-warn"> 정해 둔 날을 바꾸면 서면 대조 확인이 풀립니다.</b>}
      </span>
      <Msg state={state} className="w-full" />
    </form>
  );
}

export function DmrNoteForm({ id, note }: { id: string; note: string | null }) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(setDmrNote, {});

  return (
    <form action={action}
          className="flex flex-wrap items-end gap-2 border-t border-line-soft px-4 py-3">
      <input type="hidden" name="id" value={id} />
      <div className="min-w-[18rem] flex-1 has-tip">
        <label className="label" htmlFor={`${uid}-note`}>개정 사유 (비고)</label>
        <input id={`${uid}-note`} name="note" defaultValue={note ?? ''} autoComplete="off" maxLength={300}
               placeholder="예: WS-05 세척 시간 변경 · 형명 12종 추가"
               className="input" />
        <InfoTip label="개정 사유 (비고)">서면 제품표준서에 적힌 사유를 그대로 옮깁니다.</InfoTip>
      </div>
      <button type="submit" disabled={pending} className="btn-ghost">
        사유 저장
      </button>
      <Msg state={state} className="w-full" />
    </form>
  );
}

export function ProductCodeForm({ id, code, name, itemCode, license }: {
  id: string; code: string | null; name: string | null; itemCode: string;
  /** 서면 허가증의 번호. 라벨요청서와 편철 표지에 인쇄된다 (0095) */
  license: string | null;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(setProductCode, {});

  return (
    <form action={action}
          className="flex flex-wrap items-end gap-2 border-t border-line-soft px-4 py-3">
      <input type="hidden" name="id" value={id} />
      <div className="w-40">
        <label className="label" htmlFor={`${uid}-product_code`}>제품 코드 (관리 코드)</label>
        <input id={`${uid}-product_code`} name="product_code" defaultValue={code ?? ''}
               autoComplete="off" className="input font-mono" />
      </div>
      <div className="w-56">
        <label className="label" htmlFor={`${uid}-product_name`}>제품명</label>
        <input id={`${uid}-product_name`} name="product_name" defaultValue={name ?? ''}
               autoComplete="off" className="input" />
      </div>
      <div className="w-52">
        <label className="label" htmlFor={`${uid}-license_no`}>
          허가 번호 <span className="text-faint">(인증 · 신고 번호)</span>
        </label>
        <input id={`${uid}-license_no`} name="license_no" defaultValue={license ?? ''}
               autoComplete="off" className="input font-mono" />
      </div>
      <button type="submit" disabled={pending} className="btn-ghost">
        제품 표기 저장
      </button>
      <span className="pb-2 text-xs leading-relaxed text-faint">
        최상위 관리 코드입니다. 형명 <span className="font-mono">{itemCode}</span> 은
        그 아래의 규격이며, 비우면 형명이 대신 나옵니다. 허가 번호는 라벨요청서와
        편철 표지에 인쇄되며, 지시가 나간 뒤에는 바꿀 수 없습니다.
      </span>
      <Msg state={state} className="w-full" />
    </form>
  );
}

/* ---------------------------------------------------------------------------
   공정 흐름 세트 넣기

   새 제품을 처음부터 등록할 때 쓴다. 공정을 하나씩 폼으로 넣으면 열두 번을
   눌러야 하고, 그러다 순번이나 재단 이후 여부를 빠뜨린다.

   두 길을 둔다.
     흐름 적기   한 줄에 공정 하나. 엑셀에서 붙여 넣어도 된다
     복사        이미 만들어 둔 표준서의 구조를 통째로 가져온다
--------------------------------------------------------------------------- */
/* ---------------------------------------------------------------------------
   자재 구성표 붙여넣기 (사용자 요청 2026-09-10)

   공정 흐름 적기와 같은 자리다. 다른 점 하나 - 여기는 이미 있는 공정과 품목을
   코드로 가리키므로, 무엇을 칠 수 있는지 화면이 먼저 알려 준다.
--------------------------------------------------------------------------- */

export function BomSetForm({ dm, opCodes }: { dm: string; opCodes: string[] }) {
  const [state, action, pending] = useActionState<FormState, FormData>(bulkBom, {});

  /* 적은 것을 들고 있는다. 한 줄이 틀렸다고 서른 줄이 사라지면 안 된다 */
  const [text, setText] = useState('');
  useEffect(() => { if (state.ok) setText(''); }, [state.ok]);

  return (
    <form action={action} className="border-t border-line bg-canvas px-4 py-3">
      <input type="hidden" name="device_master_id" value={dm} />
      <p className="text-sm font-semibold text-ink">자재 구성표 붙여넣기</p>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        한 줄에 자재 하나입니다.{' '}
        <b className="text-ink">공정코드 | 품목코드 | 기준 | 값</b> 순이고,
        기준은 <b className="text-ink">구간</b>(장입 장수) 또는{' '}
        <b className="text-ink">개당</b>(제품 개수)입니다.
        엑셀에서 붙여 넣어도 됩니다.
      </p>
      <textarea
        name="bom"
        required
        rows={8}
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={`${opCodes[0] ?? '공정코드-01'} | 시약코드 | 구간 | 1-10:292.2, 11-30:584.4
${opCodes[1] ?? '공정코드-02'} | 포장재코드 | 개당 | 1
${opCodes[2] ?? '공정코드-03'} | 포장재코드 | 구간 |`}
        className="input mt-3 h-auto leading-relaxed"
      />
      <p className="mt-2 text-xs leading-relaxed text-muted">
        구간은 <b className="text-ink">시작-끝:수량</b>을 쉼표로 잇습니다.
        끝을 비우면(<b className="text-ink">21-:3</b>) 상한이 없습니다.
        네 번째 칸을 통째로 비우면 자재만 걸리고 소요량은 뒤에 채웁니다 -
        작업지시서는 소요량이 없는 줄을 빼고 인쇄합니다.
        한 줄이라도 어긋나면 아무것도 넣지 않습니다.
      </p>
      {opCodes.length > 0 && (
        <p className="mt-2 text-xs leading-relaxed text-faint">
          이 제품표준서의 공정 코드 · {opCodes.join(' · ')}
        </p>
      )}
      <Msg state={state} />
      <div className="mt-3 flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? '넣는 중' : '자재 넣기'}
        </button>
      </div>
    </form>
  );
}

export function OperationSetForm({
  dm, sources,
}: {
  dm: string;
  /** 복사해 올 수 있는 다른 표준서 */
  sources: { id: string; label: string; op_count: number }[];
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [mode, setMode] = useState<'flow' | 'copy' | null>(null);
  const [bulkState, bulkAction, bulkPending] =
    useActionState<FormState, FormData>(addOperationsBulk, {});
  const [copyState, copyAction, copyPending] =
    useActionState<FormState, FormData>(copyDmr, {});

  if (mode === null) {
    return (
      <div className="border-t border-line bg-canvas px-4 py-3">
        <p className="text-sm font-semibold text-ink">공정이 없습니다. 흐름부터 입력하십시오.</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          공정 흐름을 한 번에 적거나, 이미 만들어 둔 제품표준서에서 가져옵니다.
          가져오면 자재 구성표와 설비 연결까지 함께 옵니다.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button onClick={() => setMode('flow')} className="btn-primary">
            공정 흐름 적기
          </button>
          {sources.length > 0 && (
            <button onClick={() => setMode('copy')} className="btn-ghost">
              다른 표준서에서 가져오기
            </button>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'copy') {
    return (
      <form action={copyAction} className="border-t border-line bg-canvas px-4 py-3">
        <input type="hidden" name="device_master_id" value={dm} />
        <p className="text-sm font-semibold text-ink">다른 제품표준서에서 가져오기</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          공정 · 자재 구성표 · 장입 구간 · 설비 연결이 함께 옵니다.
          <b className="text-ink"> 대조 확인은 오지 않습니다</b> - 가져온 표준서는
          서면과 다시 대조해야 합니다.
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="w-72">
            <label className="label" htmlFor={`${uid}-source_id`}>가져올 표준서</label>
            <select id={`${uid}-source_id`} name="source_id" required className="input">
              <option value="">선택하십시오</option>
              {sources.map((x) => (
                <option key={x.id} value={x.id}>{x.label} · 공정 {x.op_count}</option>
              ))}
            </select>
          </div>
          <button type="submit" disabled={copyPending} className="btn-primary">
            {copyPending ? '가져오는 중' : '가져오기'}
          </button>
          <button type="button" onClick={() => setMode(null)}
                  className="btn-ghost">취소</button>
        </div>
        <Msg state={copyState} />
      </form>
    );
  }

  return (
    <form action={bulkAction} className="border-t border-line bg-canvas px-4 py-3">
      <input type="hidden" name="device_master_id" value={dm} />
      <p className="text-sm font-semibold text-ink">공정 흐름 적기</p>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        한 줄에 공정 하나입니다. <b className="text-ink">공정코드 | 공정명</b> 이고,
        제품 로트 단위 공정이면 뒤에 <b className="text-ink">| 로트단위</b> 를
        붙입니다.
        적은 차례가 곧 공정 순서입니다. 엑셀에서 붙여 넣어도 됩니다.
      </p>
      {/*
        * 예시를 defaultValue 로 두면 **그대로 제출된다.** 다른 제조소가 이
        * 회사의 공정을 자기 제품표준서로 등록하게 된다 (전수 감사
        * 2026-09-07). 힌트로 내린다 - 지우고 쓰는 것과 채워 넣는 것은
        * 다른 일이다.
        */}
      <textarea
        name="flow"
        required
        rows={10}
        spellCheck={false}
        placeholder={`공정코드-01 | 첫 공정 이름
공정코드-02 | 다음 공정 이름
공정코드-03 | 분기 공정 | | 2
공정코드-04 | 그 뒤 공정 | 로트단위 | 3`}
        className="input mt-3 h-auto leading-relaxed"
      />
      <p className="mt-2 text-xs leading-relaxed text-muted">
        칸은 <b className="text-ink">공정 코드 | 공정명 | 로트단위 | 보통 일차</b> 순입니다.
        뒤 두 칸은 비워도 됩니다. 제품 로트 단위 공정은 기록이
        <b className="text-ink"> 제품 로트</b>에 붙고 그 이전은
        <b className="text-ink"> 배치</b>에 붙습니다. 갈라지는 공정 자체는 배치 단위입니다.
        보통 일차는 참고값입니다. 한 줄이라도 어긋나면 아무것도 넣지 않습니다.
      </p>
      <Msg state={bulkState} />
      <div className="mt-3 flex gap-2">
        <button type="submit" disabled={bulkPending} className="btn-primary">
          {bulkPending ? '넣는 중' : '공정 넣기'}
        </button>
        <button type="button" onClick={() => setMode(null)}
                className="btn-ghost">취소</button>
      </div>
    </form>
  );
}

/* ---------------------------------------------------------------------------
   제품 등록

   만드는 것(제품)과 사들이는 것(자재 품목)은 다른 물건이다. 여기는 제품이다.
   제품 코드 · 제품명 · 대표 형명 · 개정을 한 번에 받아 형명과 제품표준서를
   함께 만든다. 그다음이 공정 흐름이다.
--------------------------------------------------------------------------- */
export function NewProduct({
  finished, today, openAt,
}: {
  /** 이미 있는 완제품 형명. 새 규격이면 직접 적는다 */
  finished: { id: string; code: string; name: string }[];
  today: string;
  /** 만든 개정을 열 화면. 비우면 지금 화면 (설정 > 제품 세우기는 작업대가 없어 제품표준서로 보낸다) */
  openAt?: string;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(createProduct, {});
  const { open, setOpen } = useDialog(state);
  /* 만든 제품의 개정을 바로 연다. 다음 걸음이 공정 흐름이다 (UI/UX 검수 2026-11-11) */
  useOpenMade(state, openAt);
  const [useExisting, setUseExisting] = useState(finished.length > 0);

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn-primary">제품 등록</button>
      <Dialog open={open} onClose={() => setOpen(false)} wide title="제품 등록">
    <form action={action}>
      <p className="text-xs leading-relaxed text-muted">
        만드는 제품입니다. 사들이는 자재는 <b className="text-ink">자재 &gt; 품목</b>에서
        등록합니다.
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="label" htmlFor={`${uid}-product_code`}>제품 코드 (관리 코드)</label>
          <input id={`${uid}-product_code`} name="product_code" required autoComplete="off" placeholder="DX2402"
                 className="input font-mono" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-product_name`}>제품명</label>
          <input id={`${uid}-product_name`} name="product_name" autoComplete="off" placeholder="새 제품명"
                 className="input" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-revision`}>제품표준서 개정</label>
          <input id={`${uid}-revision`} name="revision" required autoComplete="off" placeholder="Rev.01"
                 className="input font-mono" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-effective_from`}>시행일</label>
          <input id={`${uid}-effective_from`} name="effective_from" type="date" defaultValue={today} className="input tnum" />
        </div>
      </div>

      {/*
        * 대표 형명. 형명은 규격이다 (PD + 가로 + 세로 + 두께). 제품 하나에
        * 규격이 여럿이고 실제로 어느 규격이 나오는지는 재단에서 정해진다.
        * 여기서는 그 제품을 대표하는 하나만 정하고, 나머지는 완제품 형명
        * 생성으로 만든다.
        */}
      <div className="mt-3 rounded-md border border-line bg-canvas p-3">
        <p className="label mb-2">대표 형명 (규격)</p>
        <div className="flex flex-wrap gap-1.5">
          {finished.length > 0 && (
            <button type="button" onClick={() => setUseExisting(true)}
                    className={`chip ${useExisting ? 'bg-brand text-white' : 'bg-surface text-muted'}`}>
              이미 있는 형명에서
            </button>
          )}
          <button type="button" onClick={() => setUseExisting(false)}
                  className={`chip ${!useExisting ? 'bg-brand text-white' : 'bg-surface text-muted'}`}>
            새 형명 만들기
          </button>
        </div>

        {useExisting ? (
          <select name="item_id" required className="input mt-2.5">
            <option value="">선택하십시오</option>
            {finished.map((f) => (
              <option key={f.id} value={f.id}>{f.code} · {f.name}</option>
            ))}
          </select>
        ) : (
          <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor={`${uid}-new_item_code`}>형명 코드</label>
              <input id={`${uid}-new_item_code`} name="new_item_code" autoComplete="off"
                     className="input font-mono" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-new_item_name`}>형명 이름</label>
              <input id={`${uid}-new_item_name`} name="new_item_name" autoComplete="off"
                     placeholder="DX2402 0.5x0.5 0.5~1.0mm" className="input" />
            </div>
            {/*
              * 사용기간을 묻는다 (UI/UX 검수 2026-11-11). 전에는 12개월이 조용히
              * 들어갔고, 한 번 들어간 값은 화면에서 바꿀 수 없다 (0061) - 바꾸려면
              * 안정성 보고서 번호와 함께 이력으로 등록해야 한다. 그래서 처음
              * 들어가는 값을 사람이 보고 넣게 한다. 기본값을 두지 않는다.
              */}
            <div>
              <label className="label" htmlFor={`${uid}-shelf_life_months`}>사용기간 (개월)</label>
              <input id={`${uid}-shelf_life_months`} name="shelf_life_months" type="number"
                     min={1} required className="input tnum" />
              <p className="mt-1 text-xs leading-relaxed text-faint">
                제품 로트의 유효기한이 됩니다. 등록한 뒤에는 안정성 시험 보고서와 함께
                사용기간 이력으로만 바꿀 수 있습니다.
              </p>
            </div>
          </div>
        )}
        <p className="mt-2 text-xs leading-relaxed text-faint">
          형명은 규격입니다. 제품 하나에 규격이 여럿이고, 실제로 어느 규격이 나오는지는
          제조번호가 붙을 때 정해집니다. 나머지 규격은 등록 후 <b className="text-ink">완제품 형명
          생성</b>으로 한꺼번에 만듭니다.
        </p>
      </div>

      <Msg state={state} />
      <div className="mt-3 flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? '등록 중' : '등록'}
        </button>
      </div>
    </form>
      </Dialog>
    </>
  );
}
