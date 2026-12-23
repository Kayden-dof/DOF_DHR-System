'use client';

import { useState, useId, useTransition, useEffect } from 'react';
import { useActionState } from '@/components/keep-form';
import Link from 'next/link';
import type { FormState } from '@/lib/forms';
import { ITEM_TYPES } from '@/lib/forms';
import { Msg, Tag } from '@/components/ui';
import { InfoTip, InfoLine } from '@/components/info-tip';
import { Unblock } from '@/components/unblock';
import type { Fix } from '@/lib/unblock';
import { Dialog, useDialog } from '@/components/dialog';
import { createItem, updateItem, bulkItems, generateFinished, previewFinished,
         type GenResult, type PreviewRow } from './actions';
import { num } from '@/lib/fmt';
import { bomGoverned } from '@/lib/min-stock';
import type { RecipeInput } from '@/lib/solution-recipe';
import { RecipeEditor } from './recipe-editor';

export interface ItemRow {
  /** 어디서 사는가. 발주 화면이 미리 골라 준다 (6차 감사 N7) */
  default_supplier_id: string | null;
  id: string;
  code: string;
  name: string;
  type: string;
  purchase_uom: string;
  usage_uom: string;
  conversion: string;
  /** 함께 적을 단위와 그 1 단위의 사용 단위 양 (0143). 표시만 한다 */
  alt_uom: string | null;
  alt_ratio: string | null;
  min_stock: string | null;
  min_stock_auto: string | null;
  min_stock_basis: string | null;
  /** 사람이 선을 직접 정함 - 다시 셈이 덮지 않는다 (0175) */
  min_stock_manual?: boolean;
  /** 원액의 한 배치 사용량 (0176) */
  batch_use?: string | null;
  lead_days: number | null;
  shelf_life_months: number | null;
  is_active: boolean;
  lot_count: number;
  /** 단위 잠금에 세는 로트(다 쓴 것 · 연구용까지) · 열린 발주 (lib/item-list.ts · 연결 감사 5-17) */
  unit_lots?: number; open_pos?: number;
  /** 거짓이면 로트 없이 쓰는 소모품. 현장이 투입을 적지 않는다 (0129) */
  lot_tracked: boolean;
  /** 사용 단위 단가 (사용자 2026-11-26). 자재는 공급처 · 입고, 원액은 제조, 완제품은 자재 원가 */
  price: string | null;
  /** 그 단가가 어디서 왔는가 - 공급처 이름 · 최근 입고 · 최근 제조 · 자재 원가 */
  price_basis: string | null;
  /** 기본 공급처의 지금 단가. 수정 창이 이 값으로 시작한다 */
  default_price: string | null;
  /** 손으로 적은 쓰는 제품 (0174). 재고 화면의 제품 탭이 본다 */
  product_codes: string[] | null;
  /** 구성표 · 판 원료 · 원액 원료로 잡히는 제품 (lib/item-products.ts) */
  bom_products?: string[];
  /** 구성표 밖 사용량 (0185) - 기준 UNIT · BATCH, 사용량, 제품 몇 개당, 배치마다 올림 */
  off_bom_qty?: string | null;
  off_bom_basis?: string | null;
  off_bom_per?: string | null;
  off_bom_round?: boolean;
  /** 이 공정을 마감할 때 구성표 밖 사용량만큼 재고에서 뺀다 (0200). 비면 소요 · 알림에만 센다 */
  use_op_code?: string | null;
  /** 라벨 출력 (0186) - 출력하는 공정 코드 · 1장에 풀리는 리본 mm */
  print_op_code?: string | null;
  /** 판마다 출력하는 공정 «DX2401 Rev.00 WS-DX2401-08 포장 · …» (0211 · 전수 감사 D-07) */
  print_ops?: string | null;
  ribbon_mm?: string | null;
}

/** 구성표 밖 사용량을 한 줄로 (0185). 없으면 null. 이 파일('use client') 안에서만 부른다 */
function offBomLabel(it: Pick<ItemRow, 'off_bom_qty' | 'off_bom_basis' | 'off_bom_per' | 'off_bom_round' | 'usage_uom'>) {
  if (!it.off_bom_basis || !it.off_bom_qty) return null;
  const q = `${num(it.off_bom_qty)} ${it.usage_uom}`;
  if (it.off_bom_basis === 'BATCH') return `배치당 ${q}`;
  const per = Number(it.off_bom_per ?? 1);
  return per > 1
    ? `제품 ${num(per)}개당 ${q}${it.off_bom_round ? ' (배치마다 올림)' : ''}`
    : `제품 1개당 ${q}`;
}

/*
 * 구성표 밖 사용량 칸 (0185 · 사용자 2026-11-30 «넣어 줘»). 서면 구성표에 없는 자재(멸균 박스 · 봉인라벨 ·
 * 단상자 · 이산화탄소 등)를 소요 · 부족과 수주 알림에 넣는다. 고른 기준에 따라 칸을 보인다.
 */
function OffBomFields({ uid, it }: { uid: string; it: ItemRow }) {
  const [basis, setBasis] = useState(it.off_bom_basis ?? '');
  return (
    /* 설명은 묶음 이름 옆 (i) 안에 (사용자 2026-12-04). 묶음 이름에 단추 이름이 섞이지 않게 글자만 잇는다 */
    <fieldset className="sm:col-span-2" aria-labelledby={`${uid}-ob-legend`}>
      <legend className="label flex items-center gap-1.5">
        <span id={`${uid}-ob-legend`}>구성표 밖 사용량</span>
        <InfoTip label="구성표 밖 사용량">
          쓰는 제품에 고른 제품의 일정 계획 · 진행 중 지시 · 수주 알림에 이 양을 더합니다. 그 제품 구성표에 이미 든 자재는 구성표대로 셉니다.
          박스처럼 배치끼리 나눠 쓰지 않는 것은 «배치마다 올림» 을 켭니다 (예: 제품 50개당 1, 320개 배치 7개).
        </InfoTip>
      </legend>
      <input type="hidden" name="off_bom_shown" value="1" />
      <div className="grid gap-3 pt-1 sm:grid-cols-4">
        <div>
          <label className="label" htmlFor={`${uid}-ob-basis`}>기준</label>
          <select id={`${uid}-ob-basis`} name="off_bom_basis" value={basis}
                  onChange={(e) => setBasis(e.target.value)} className="input">
            <option value="">없음</option>
            <option value="UNIT">제품 개수에 따라</option>
            <option value="BATCH">배치마다</option>
          </select>
        </div>
        {basis !== '' && (
          <div>
            <label className="label" htmlFor={`${uid}-ob-qty`}>사용량 ({it.usage_uom})</label>
            <input id={`${uid}-ob-qty`} name="off_bom_qty" type="number" step="any" min="0" required
                   defaultValue={it.off_bom_qty ? Number(it.off_bom_qty) : ''} className="input tnum" />
          </div>
        )}
        {basis === 'UNIT' && (
          <>
            <div>
              <label className="label" htmlFor={`${uid}-ob-per`}>제품 몇 개당</label>
              <input id={`${uid}-ob-per`} name="off_bom_per" type="number" step="any" min="0.0001"
                     defaultValue={it.off_bom_per ? Number(it.off_bom_per) : 1} className="input tnum" />
            </div>
            <label className="flex items-center gap-2 self-end pb-2 text-sm text-ink">
              <input type="checkbox" name="off_bom_round" defaultChecked={it.off_bom_round ?? false}
                     className="size-4 accent-brand" />
              배치마다 올림
            </label>
          </>
        )}
      </div>
    </fieldset>
  );
}

/* 100원 이상은 원 단위로, 그보다 작은 값(시약 g 단가 등)만 소수 둘째 자리까지 */
const won = (v: string) => {
  const n = Number(v);
  return n.toLocaleString('ko-KR', { maximumFractionDigits: n >= 100 ? 0 : 2 });
};

/*
 * 로트 없이 쓰는 소모품 (사용자 2026-11-10 «로트번호 없이 단순 소모품으로 사용되니까
 * 굳이 로트 번호를 기입할 필요 없어서 그냥 공란을 디폴트값으로»).
 * 체크하면 공정 마감이 그 자재의 투입 기록을 묻지 않고, 기록지의 로트 칸은 공란이다.
 */
function NoLotBox({ id, defaultChecked }: { id: string; defaultChecked: boolean }) {
  /* 설명은 (i) 안에. 단추는 <label> 밖에 둔다 - info-tip.tsx */
  return (
    <div className="flex items-center gap-1.5">
      <label htmlFor={id} className="flex items-center gap-2 text-sm text-ink">
        <input id={id} type="checkbox" name="no_lot" defaultChecked={defaultChecked}
               className="size-4 accent-brand" />
        <span>로트 없이 쓰는 소모품</span>
      </label>
      <InfoTip label="로트 없이 쓰는 소모품">현장에서 투입을 적지 않고, 기록지의 로트 칸은 공란으로 둡니다.</InfoTip>
    </div>
  );
}

const typeLabel = (t: string) => ITEM_TYPES.find((x) => x.code === t)?.label ?? t;

/* -------------------------------------------------------------------------- */

export function NewItemForm({ materialOnly = false }: { materialOnly?: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(createItem, {});
  const { open, setOpen } = useDialog(state);

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn-primary">품목 등록</button>
      <Dialog open={open} onClose={() => setOpen(false)} wide title="품목 등록">
        <form action={action}>
      <h3 className="mb-3 text-sm font-semibold text-ink">새 품목</h3>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="label" htmlFor="code">품목 코드</label>
          <input id="code" name="code" required autoComplete="off"
                 className="input font-mono" />
        </div>
        <div className="lg:col-span-2">
          <label className="label" htmlFor="name">품목명</label>
          <input id="name" name="name" required autoComplete="off" className="input" />
        </div>
        <div>
          <label className="label" htmlFor="type">유형</label>
          <select id="type" name="type" className="input" defaultValue="REAGENT">
            {(materialOnly ? ITEM_TYPES.filter((x) => x.code !== 'FIN') : ITEM_TYPES).map((x) => (
              <option key={x.code} value={x.code}>{x.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="label" htmlFor="purchase_uom">구매 단위</label>
          <input id="purchase_uom" name="purchase_uom" required defaultValue="EA"
                 autoComplete="off" className="input" />
        </div>
        <div>
          <label className="label" htmlFor="usage_uom">사용 단위</label>
          <input id="usage_uom" name="usage_uom" required defaultValue="EA"
                 autoComplete="off" className="input" />
        </div>
        <div>
          <label className="label" htmlFor="conversion">환산 계수</label>
          <input id="conversion" name="conversion" type="number" step="any" min="0.0001"
                 defaultValue={1} className="input tnum" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="min_stock">최소 재고선</label>
            <input id="min_stock" name="min_stock" type="number" step="any" className="input tnum" />
          </div>
          <div>
            <label className="label" htmlFor="lead_days">리드타임(일)</label>
            <input id="lead_days" name="lead_days" type="number" className="input tnum" />
          </div>
        </div>
        <div className="sm:col-span-2 lg:col-span-4">
          <NoLotBox id="no_lot" defaultChecked={false} />
        </div>
      </div>

      <InfoLine className="mt-3">
        재고 · 불출 · 단가는 전부 <b className="text-ink">사용 단위</b> 기준으로 다룹니다.
        구매 단위는 입고 등록에서만 받아 환산 계수로 바꿉니다.
        예를 들어 20L 통으로 사서 L 단위로 쓴다면 구매 단위 통, 사용 단위 L, 환산 계수 20입니다.
      </InfoLine>

      <Msg state={state} />

      <div className="mt-4 flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? '등록 중' : '등록'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
      </div>
        </form>
      </Dialog>
    </>
  );
}

/* ---------------------------------------------------------------------------
   품목 붙여넣기 (사용자 요청 2026-09-10)

   한 건씩 넣으면 등록에 성공할 때마다 창이 닫히고 유형 · 단위가 기본값으로
   돌아간다. 처음 세울 때 품목이 스무 종 안팎이라 그 반복이 그대로 셋업
   시간이 된다. 제품표준서의 공정 흐름 적기와 같은 방식이다.
--------------------------------------------------------------------------- */

export function BulkItemForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(bulkItems, {});
  const { open, setOpen } = useDialog(state);

  /*
   * 적은 것을 들고 있는다. 폼에 맡기면 제출할 때마다 비워지는데, 스무 줄을
   * 붙여 넣고 한 줄이 틀리면 그 스무 줄이 통째로 사라진다. 오류 문구가
   * "몇째 줄이 틀렸다" 라고 말해 주는데 고칠 원본이 없으면 소용이 없다.
   */
  const [text, setText] = useState('');
  useEffect(() => { if (state.ok) setText(''); }, [state.ok]);

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn">붙여넣기</button>
      <Dialog open={open} onClose={() => setOpen(false)} wide title="품목 붙여넣기">
        <form action={action}>
          <InfoLine>
            한 줄에 품목 하나입니다.{' '}
            <b className="text-ink">코드 | 품목명 | 유형 | 구매 단위 | 사용 단위 | 환산 계수</b>{' '}
            순이고, 뒤 세 칸은 비워도 됩니다 (EA · EA · 1).
            엑셀에서 붙여 넣어도 됩니다.
          </InfoLine>
          {/*
            * 예시를 defaultValue 로 두지 않는다. 그대로 제출되면 이 회사의
            * 품목이 남의 제조소에 들어간다 (전수 감사 2026-09-07 이 공정
            * 흐름에서 짚은 것과 같은 자리다).
            */}
          <textarea
            aria-label="품목 붙여넣기" name="items"
            required
            rows={12}
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={`RM-007 | 염화나트륨 | 시약 | kg | g | 1000
RM-009 | 에탄올(99.5%) | 시약 | L | L | 1
PM-002 | PE 파우치 | 포장재
PM-005 | 파우치 라벨 (1차) | 포장재`}
            className="input mt-3 h-auto leading-relaxed"
          />
          <InfoLine className="mt-2">
            유형은 <b className="text-ink">원재료 · 시약 · 공정 자재 · 포장재</b> 중
            하나입니다. <b className="text-ink">완제품은 여기서 넣지 않습니다</b> -
            형명은 형명 체계에서 규칙으로 만듭니다.
            한 줄이라도 어긋나면 아무것도 넣지 않습니다.
          </InfoLine>

          <Msg state={state} />

          <div className="mt-4 flex gap-2">
            <button type="submit" disabled={pending} className="btn-primary">
              {pending ? '넣는 중' : '품목 넣기'}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

/* -------------------------------------------------------------------------- */

export function ItemRowView({ it, suppliers, products = [], recipe = [], inputs = [] }: {
  it: ItemRow;
  /** 어디서 사는가. 발주 화면이 이것을 미리 골라 준다 (6차 감사 N7) */
  suppliers: { id: string; name: string }[];
  /** 판이 있는 제품 코드들. «쓰는 제품» 칸의 고를 거리 */
  products?: string[];
  /** 원액이면 그 처방 줄과 고를 원료 (0176) */
  recipe?: { input_item_id: string; qty: string }[];
  inputs?: RecipeInput[];
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(updateItem, {});
  const { open, setOpen } = useDialog(state);

  return (
    <>
      <tr className={it.is_active ? '' : 'opacity-55'}>
        <td className="td font-mono font-semibold">{it.code}</td>
        <td className="td">
          {it.name}
          {offBomLabel(it) && (
            <div className="text-xs text-faint">
              구성표 밖 · {offBomLabel(it)}
              {it.use_op_code && <> · <span className="font-mono">{it.use_op_code}</span> 마감 때 재고에서 뺌</>}
            </div>
          )}
          {it.print_op_code && (
            <div className="text-xs text-faint">
              라벨 출력 · <span className="font-mono">{it.print_ops ?? it.print_op_code}</span>
              {it.ribbon_mm ? ` · 1장에 리본 ${num(it.ribbon_mm)} mm` : ''}
            </div>
          )}
        </td>
        <td className="td">
          <Tag tone={it.type === 'FIN' ? 'brand' : 'quiet'}>{typeLabel(it.type)}</Tag>
          {!it.lot_tracked && <span className="ml-1.5 text-xs text-muted">로트 없음</span>}
        </td>
        <td className="td text-muted">
          {it.purchase_uom === it.usage_uom
            ? it.usage_uom
            : `${it.purchase_uom} → ${it.usage_uom} (x${num(it.conversion)})`}
        </td>
        <td className="td tnum text-right">
          {it.price ? (
            <>
              <div>{won(it.price)}원<span className="text-xs text-faint"> / {it.usage_uom}</span></div>
              <div className="text-xs text-faint">{it.price_basis}</div>
            </>
          ) : <span className="text-faint">-</span>}
        </td>
        <td className="td tnum text-right">{it.min_stock ? Number(it.min_stock) : ''}</td>
        <td className="td tnum text-right text-muted">{it.lot_count || ''}</td>
        <td className="td text-right">
          <button onClick={() => setOpen(true)} className="qd-text-action">
            수정
          </button>
        </td>
      </tr>

      {/*
        * 팝업으로 띄운다. 표 안에서 줄을 벌리면 뒤의 목록이 통째로 밀려
        * 내려가고, 고친 뒤에도 열린 채로 남아 한 번 더 누르기 쉽다.
        */}
      <Dialog open={open} onClose={() => setOpen(false)} wide
              title="품목 수정"
              note={<><span className="font-mono">{it.code}</span> · {it.name}</>}>
            <form action={action} className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="id" value={it.id} />
              <div className="lg:col-span-2">
                <label className="label" htmlFor={`${uid}-name`}>품목명</label>
                <input id={`${uid}-name`} name="name" defaultValue={it.name} required className="input" />
              </div>
              <div>
                <label className="label" htmlFor={`${uid}-min_stock`}>최소 재고선</label>
                <input id={`${uid}-min_stock`} name="min_stock" type="number" step="any"
                       defaultValue={it.min_stock ?? ''} className="input tnum" />
              </div>
              <div>
                <label className="label" htmlFor={`${uid}-lead_days`}>리드타임(일)</label>
                <input id={`${uid}-lead_days`} name="lead_days" type="number"
                       defaultValue={it.lead_days ?? ''} className="input tnum" />
              </div>
              <div>
                <label className="label" htmlFor={`${uid}-default_supplier_id`}>기본 공급자</label>
                <select id={`${uid}-default_supplier_id`} name="default_supplier_id"
                        defaultValue={it.default_supplier_id ?? ''} className="input">
                  <option value="">정하지 않음</option>
                  {suppliers.map((sp) => (
                    <option key={sp.id} value={sp.id}>{sp.name}</option>
                  ))}
                </select>
              </div>
              {it.type !== 'FIN' && it.type !== 'SOLUTION' && (
                <div className="has-tip">
                  <label className="label" htmlFor={`${uid}-price`}>기본 공급자 단가 (원 / {it.usage_uom})</label>
                  <input id={`${uid}-price`} name="price" type="number" step="any" min={0}
                         defaultValue={it.default_price ? Number(it.default_price) : ''} className="input tnum" />
                  <InfoTip label={`기본 공급자 단가 (원 / ${it.usage_uom})`}>바꾸면 공급자 단가 이력에 오늘 날짜로 남습니다.</InfoTip>
                </div>
              )}
              {/*
                * 완제품 사용기간은 여기서 바꾸지 않는다 (UI/UX 검수 2026-11-11). DB 가 완제품의
                * shelf_life_months 변경을 막는다 (0061) - 칸을 열어 두면 고칠 때마다 저장이
                * 오류로 끝났다. 값만 보이고, 바꾸는 길(안정성 보고서와 함께 사용기간 이력)로
                * 그 형명을 골라 둔 채 보낸다. 저장은 이 값을 건드리지 않는다 (actions.ts).
                */}
              {it.type === 'FIN' ? (
                <div>
                  <p className="label">사용기간(개월)</p>
                  <p className="pt-2 text-sm text-ink">
                    {it.shelf_life_months
                      ? <><span className="tnum">{it.shelf_life_months}</span>개월</>
                      : <span className="text-muted">없음</span>}
                    <span className="ml-1.5 text-xs text-faint">형명 기본값</span>
                  </p>
                  <Link href={`/settings/shelf-life?shelf=${it.id}`} className="qd-text-action">
                    사용기간 이력으로 바꾸기
                  </Link>
                  <InfoLine className="mt-1">
                    안정성 시험 보고서 번호와 함께 이력으로 등록합니다. 이력이 있으면 그 값이 먼저 쓰입니다.
                  </InfoLine>
                </div>
              ) : (
                <div>
                  <label className="label" htmlFor={`${uid}-shelf_life_months`}>사용기간(개월)</label>
                  <input id={`${uid}-shelf_life_months`} name="shelf_life_months" type="number"
                         defaultValue={it.shelf_life_months ?? ''} className="input tnum" />
                </div>
              )}

              {/*
                * 단위는 로트가 들어오기 전에만 고친다. 재고 · 불출 · 단가가
                * 전부 사용 단위 기준의 숫자라, 로트가 있는 품목의 단위를
                * 바꾸면 이미 적힌 숫자의 뜻이 바뀐다 (§4.2 · §2.1).
                */}
              {(it.unit_lots ?? it.lot_count) === 0 && !it.open_pos ? (
                <>
                  <div>
                    <label className="label" htmlFor={`${uid}-purchase_uom`}>구매 단위</label>
                    <input id={`${uid}-purchase_uom`} name="purchase_uom" required
                           defaultValue={it.purchase_uom} autoComplete="off" className="input" />
                  </div>
                  <div>
                    <label className="label" htmlFor={`${uid}-usage_uom`}>사용 단위</label>
                    <input id={`${uid}-usage_uom`} name="usage_uom" required
                           defaultValue={it.usage_uom} autoComplete="off" className="input" />
                  </div>
                  <div>
                    <label className="label" htmlFor={`${uid}-conversion`}>환산 계수</label>
                    <input id={`${uid}-conversion`} name="conversion" type="number"
                           step="any" min="0.0001" defaultValue={Number(it.conversion)}
                           className="input tnum" />
                  </div>
                </>
              ) : (
                <div className="sm:col-span-2 rounded-md bg-canvas px-3 py-2 text-xs leading-relaxed text-muted">
                  단위는 <b className="text-ink">
                    {it.purchase_uom === it.usage_uom
                      ? it.usage_uom
                      : `${it.purchase_uom} → ${it.usage_uom} (x${num(it.conversion)})`}
                  </b>이고 더 이상 고칠 수 없습니다.
                  {(it.unit_lots ?? it.lot_count) > 0
                    ? `이 품목으로 들어온 로트가 ${it.unit_lots ?? it.lot_count}건 있고`
                    : `이 품목의 열린 발주가 ${it.open_pos}건 있고`}, 재고 · 불출 · 단가 · 발주 수량이
                  모두 사용 단위 기준의 숫자로 적혀 있습니다 - 단위를 바꾸면 이미
                  적힌 숫자의 뜻이 바뀝니다.
                </div>
              )}

              {/*
                * 함께 적을 단위 (0143 · 사용자 2026-11-20 «L 도 병용표기»). 재고 · 소요량의
                * 숫자는 사용 단위 그대로이고 옆에 괄호로 덧붙일 뿐이라 로트가 있어도 고친다.
                */}
              {it.type !== 'FIN' && (
                <>
                  <div>
                    <label className="label" htmlFor={`${uid}-alt_uom`}>함께 적을 단위</label>
                    <input id={`${uid}-alt_uom`} name="alt_uom" defaultValue={it.alt_uom ?? ''}
                           autoComplete="off" placeholder="예: L" className="input" />
                  </div>
                  <div>
                    <label className="label" htmlFor={`${uid}-alt_ratio`}>
                      함께 적을 단위 1 = ? {it.usage_uom}
                    </label>
                    <input id={`${uid}-alt_ratio`} name="alt_ratio" type="number" step="any" min="0.0001"
                           defaultValue={it.alt_ratio ? Number(it.alt_ratio) : ''}
                           placeholder="예: 1.11" className="input tnum" />
                  </div>
                </>
              )}

              {it.type !== 'FIN' && (
                <div className="sm:col-span-2">
                  <NoLotBox id={`${uid}-no_lot`} defaultChecked={!it.lot_tracked} />
                </div>
              )}

              {/*
                * 쓰는 제품 (0174 · 사용자 2026-11-27). 구성표로 잡히는 제품은 켜진 채 잠겨 있고,
                * 서면 구성표에 없는 자재(차트 라벨 · BI · 단상자 등)만 손으로 고른다.
                */}
              {it.type !== 'FIN' && products.length > 0 && (
                <fieldset className="sm:col-span-2" aria-labelledby={`${uid}-pc-legend`}>
                  <legend className="label flex items-center gap-1.5">
                    <span id={`${uid}-pc-legend`}>쓰는 제품</span>
                    <InfoTip label="쓰는 제품">
                      재고 화면에서 고른 제품 탭에 나옵니다. 공정 구성표에 든 제품은 저절로 켜집니다.
                    </InfoTip>
                  </legend>
                  <input type="hidden" name="product_codes_shown" value="1" />
                  <div className="flex flex-wrap gap-x-5 gap-y-1.5 pt-1">
                    {products.map((p) => {
                      const bom = (it.bom_products ?? []).includes(p);
                      return (
                        <label key={p} className="flex items-center gap-2 text-sm text-ink">
                          <input type="checkbox" name="product_codes" value={p} disabled={bom}
                                 defaultChecked={bom || (it.product_codes ?? []).includes(p)}
                                 className="size-4 accent-brand" />
                          <span className="font-mono">{p}</span>
                          {bom && <span className="text-xs text-faint">구성표</span>}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              )}

              {it.type !== 'FIN' && it.type !== 'SOLUTION' && it.type !== 'RAW' && <OffBomFields uid={uid} it={it} />}

              <label className="flex items-center gap-2 self-end pb-2 text-sm text-ink">
                <input type="checkbox" name="is_active" defaultChecked={it.is_active}
                       className="size-4 accent-brand" />
                사용
              </label>

              <div className="flex items-end gap-2 sm:col-span-2">
                <button type="submit" disabled={pending} className="btn-primary">저장</button>
              </div>

              {it.min_stock_auto && (
                <p className="rounded-md bg-surface px-3 py-2 text-xs leading-relaxed text-muted sm:col-span-2">
                  <b className="text-ink">자동 산출값 {num(it.min_stock_auto)}</b>
                  {it.min_stock_basis ? ` · ${it.min_stock_basis}` : ''}
                  <br />
                  {/* 구성표에 든 품목은 4배치 기준이 최소 재고선을 잡는다 (0169). 직접 정한 선은 두고 (0175) */}
                  {bomGoverned(it.min_stock_basis)
                    ? (it.min_stock_manual
                        ? '지금 선은 직접 정한 값이라 «최소 재고선 다시 셈» 이 덮지 않습니다. 자동값으로 되돌리는 자리는 재고 화면의 최소 재고선 숫자입니다.'
                        : '자재 구성표로 셈한 값으로 최소 재고선을 잡습니다. 위에서 고치면 직접 정한 값으로 남아 «최소 재고선 다시 셈» 이 덮지 않습니다.')
                    : '제안일 뿐이며 최소 재고선을 덮어쓰지 않습니다. 쓰려면 위 항목에 직접 입력하십시오.'}
                </p>
              )}
              <div className="sm:col-span-2"><Msg state={state} /></div>
            </form>
            {it.type === 'SOLUTION' && (
              <RecipeEditor id={it.id} uom={it.usage_uom} batchUse={it.batch_use ?? null}
                            lines={recipe} inputs={inputs} />
            )}
      </Dialog>
    </>
  );
}

/* -------------------------------------------------------------------------- */

export interface SchemeOpt {
  id: string; name: string; prefix: string;
  /** 크기 자리 수 (BAND 가 아닌 자리들의 합) */
  head: number;
  /** 구간 자리 수 (BAND 자리들의 합) */
  tail: number;
  /** 크기 자리 이름들. 라벨을 여기서 짓는다 */
  size_labels: string;
  band_labels: string;
}

/* ---------------------------------------------------------------------------
   완제품 형명 생성

   ── 화면이 체계를 읽는다 ─────────────────────────────────────────────────
   전에는 `크기 (가로2+세로2)` · `제외 조합 (8자리)` 라고 박혀 있었다. DX2401
   의 모양이지 프로그램의 성질이 아니다 - 자리 수와 이름은 형명 체계가 정한다
   (0075). 다른 품목을 올리는 사람은 화면이 시키는 대로 넣다가 틀린 형명을
   만들었다 (사용자 지적 2026-09-07).

   ── 제외를 문자열로 조립하지 않는다 ──────────────────────────────────────
   만들어질 형명을 격자로 펴고 체크를 꺼서 뺀다. 사람이 여덟 자리를 머릿속에서
   붙일 일이 없어지고, **만들기 전에 몇 종이 나오는지와 이름이 어떻게 붙는지가
   보인다.**

   격자의 내용은 `preview_finished_items()` 가 만든다. 화면이 스스로 조합하면
   그것이 두 번째 출처가 되고, 언젠가 보여 준 것과 만들어진 것이 갈라진다
   (§10 - 복제는 갈라진다).
--------------------------------------------------------------------------- */
export function GenerateFinished({ schemes, fix }: {
  schemes: SchemeOpt[];
  /** 형명 체계가 없을 때 등록하러 가는 자리 (lib/unblock.ts) */
  fix?: Fix;
}) {
  const uid = useId();
  const [state, action, pending] = useActionState<GenResult, FormData>(generateFinished, {});
  const { open, setOpen } = useDialog(state);

  const [schemeId, setSchemeId] = useState(schemes.length === 1 ? schemes[0].id : '');
  const sc = schemes.find((x) => x.id === schemeId) ?? null;

  /* 미리보기. 만들지 않으므로 폼 제출이 아니라 그냥 부른다 */
  const [rows, setRows] = useState<PreviewRow[] | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [previewErr, setPreviewErr] = useState('');
  const [busy, startPreview] = useTransition();

  function doPreview(form: HTMLFormElement) {
    const fd = new FormData(form);
    startPreview(async () => {
      const r = await previewFinished(fd);
      if (r.error) { setPreviewErr(r.error); setRows(null); return; }
      setPreviewErr('');
      setRows(r.rows ?? []);
      setOff(new Set());
    });
  }

  /* 격자의 축. 미리보기가 돌려준 차례를 그대로 쓴다 */
  const sizes = rows ? [...new Set(rows.map((r) => r.size_part))] : [];
  const bands = rows ? [...new Set(rows.map((r) => r.band_part))] : [];
  const cell = new Map((rows ?? []).map((r) => [`${r.size_part}|${r.band_part}`, r]));
  const chosen = (rows ?? []).filter((r) => !off.has(r.item_code));

  const toggle = (code: string) => setOff((prev) => {
    const next = new Set(prev);
    if (next.has(code)) next.delete(code); else next.add(code);
    return next;
  });

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn-ghost">완제품 형명 생성</button>
      <Dialog open={open} onClose={() => setOpen(false)} wide title="완제품 형명 생성">
        <form action={action}>
      <h3 className="text-sm font-semibold text-ink">완제품 형명 생성</h3>
      <InfoLine className="mt-1">
        형명 규칙은 <b className="text-ink">형명 체계</b>가 정합니다. 크기와 구간을 입력하고
        미리보기를 누르면 만들어질 형명이 격자로 펼쳐집니다. 만들지 않을 칸은 체크를
        끄십시오. 손으로 한 줄씩 등록하지 마십시오. 이미 있는 코드는 건드리지 않으므로
        반복 실행해도 안전합니다.
      </InfoLine>

      <div className="mt-3">
        <label className="label" htmlFor={`${uid}-scheme`}>형명 체계</label>
        {schemes.length === 0 ? (
          <div className="rounded-md bg-warn-bg px-3 py-2.5">
            <Unblock fix={fix} align="start" why="활성 형명 체계가 없어 형명을 만들 수 없습니다"
                     todo="형명 체계 등록하기" />
          </div>
        ) : (
          <select id={`${uid}-scheme`} name="scheme_id" required value={schemeId}
                  onChange={(e) => { setSchemeId(e.target.value); setRows(null); }}
                  className="input">
            {schemes.length > 1 && <option value="">고르십시오</option>}
            {schemes.map((x) => (
              <option key={x.id} value={x.id}>{x.name} · {x.prefix}</option>
            ))}
          </select>
        )}
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <div className="has-tip">
          <label className="label" htmlFor="sizes">
            크기{sc ? ` (${sc.size_labels} · ${sc.head}자리)` : ''}
          </label>
          <textarea id="sizes" name="sizes" rows={3} required
                    onChange={() => setRows(null)}
                    placeholder={sc ? '0'.repeat(sc.head) : ''}
                    className="input font-mono" />
          <InfoTip label={`크기${sc ? ` (${sc.size_labels} · ${sc.head}자리)` : ''}`}>
            공백이나 쉼표로 구분{sc ? ` · 한 덩이가 ${sc.head}자리입니다` : ''}
          </InfoTip>
        </div>
        <div className="has-tip">
          <label className="label" htmlFor="bands">
            구간{sc ? ` (${sc.band_labels} · ${sc.tail}자리)` : ''}
          </label>
          <textarea id="bands" name="bands" rows={3} required
                    onChange={() => setRows(null)}
                    placeholder={sc ? '0'.repeat(sc.tail) : ''}
                    className="input font-mono" />
          <InfoTip label={`구간${sc ? ` (${sc.band_labels} · ${sc.tail}자리)` : ''}`}>
            공백이나 쉼표로 구분{sc ? ` · 한 덩이가 ${sc.tail}자리입니다` : ''}
          </InfoTip>
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor="prefix">이름 앞머리</label>
          {/*
            * 기본값을 두지 않는다 (5차 감사 B4). DX2401 은 이 제조소의 품목이지
            * 프로그램의 성질이 아니다. 무엇을 적을지는 제품 코드가 알려 준다.
            */}
          <input id="prefix" name="prefix" required autoComplete="off"
                 onChange={() => setRows(null)}
                 placeholder="예: 제품 코드" className="input" />
        </div>
        <div>
          <label className="label" htmlFor="shelf_months">사용기간(개월)</label>
          {/* 12 를 미리 넣지 않는다 - 만든 뒤에는 이력으로만 바뀐다 (0061 · UI/UX 검수 2026-11-11) */}
          <input id="shelf_months" name="shelf_months" type="number" min={1} required
                 placeholder="예: 24" className="input tnum" />
        </div>
        <div className="flex items-end">
          <button type="button" disabled={busy}
                  onClick={(e) => doPreview(e.currentTarget.form!)}
                  className="btn-ghost">
            {busy ? '보는 중' : '미리보기'}
          </button>
        </div>
      </div>

      {previewErr && (
        <p className="mt-3 rounded-md border border-danger/40 bg-danger-bg px-3 py-2 text-sm text-ink">
          {previewErr}
        </p>
      )}

      {/* 제외는 꺼 둔 칸에서 나온다. 사람이 여덟 자리를 조립하지 않는다 */}
      <input type="hidden" name="exclude"
             value={[...off].map((c) => (sc ? c.slice(sc.prefix.length) : c)).join(' ')} />

      {rows && rows.length > 0 && (
        <div className="mt-4">
          <p className="text-xs text-muted">
            만들어질 형명 <b className="tnum text-ink">{chosen.length}종</b>
            {off.size > 0 && <> · 뺀 것 <b className="tnum text-ink">{off.size}종</b></>}
            {' · '}이미 있는 것 <b className="tnum text-ink">
              {chosen.filter((r) => r.already).length}종
            </b>
          </p>
          <div className="mt-2 max-h-72 overflow-auto rounded-md border border-line">
            <table className="qd-table qd-table--hangul">
              <thead>
                <tr>
                  <th className="th sticky left-0 bg-[var(--qd-table-fill,var(--color-surface))]">크기</th>
                  {bands.map((b) => <th key={b} className="th font-mono text-xs">{b}</th>)}
                </tr>
              </thead>
              <tbody>
                {sizes.map((sz) => (
                  <tr key={sz}>
                    <td className="td sticky left-0 bg-[var(--qd-table-fill,var(--color-surface))] font-mono ">{sz}</td>
                    {bands.map((b) => {
                      const r = cell.get(`${sz}|${b}`);
                      if (!r) return <td key={b} className="td" />;
                      const on = !off.has(r.item_code);
                      return (
                        <td key={b} className="td">
                          <label className="flex cursor-pointer items-center gap-1.5"
                                 title={`${r.item_code} · ${r.item_name}${r.spec ? ` · ${r.spec}` : ''}`}>
                            <input type="checkbox" checked={on} className="size-4 accent-brand"
                                   onChange={() => toggle(r.item_code)} />
                            <span className={`font-mono text-xs ${on ? 'text-ink' : 'text-faint line-through'}`}>
                              {r.item_code}
                            </span>
                            {r.already && <Tag tone="faint">있음</Tag>}
                          </label>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <InfoLine className="mt-1">
            칸에 마우스를 올리면 이름과 규격이 보입니다. 규격 문구는 종이에 나가는 것과
            같은 자리에서 나옵니다.
          </InfoLine>
        </div>
      )}

      <Msg state={state} />

      {state.rows && state.rows.length > 0 && (
        <div className="mt-3 max-h-64 overflow-auto rounded-md border border-line">
          <table className="qd-table qd-table--hangul" data-grow="2">
            <thead><tr><th className="th">코드</th><th className="th">이름</th><th className="th">결과</th></tr></thead>
            <tbody>
              {state.rows.map((r) => (
                <tr key={r.item_code}>
                  <td className="td font-mono ">{r.item_code}</td>
                  <td className="td ">{r.item_name}</td>
                  <td className="td">
                    <Tag tone={r.was_created ? 'ok' : 'faint'}>
                      {r.was_created ? '새로 등록' : '이미 있음'}
                    </Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-4 flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? '생성 중' : rows ? `${chosen.length}종 생성` : '생성'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
      </div>
        </form>
      </Dialog>
    </>
  );
}
