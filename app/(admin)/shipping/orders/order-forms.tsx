'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useActionState } from '@/components/keep-form';
import type { FormState } from '@/lib/forms';
import { Msg, Tag } from '@/components/ui';
import { Dialog, useDialog } from '@/components/dialog';
import { useFormWindow, WindowClose } from '@/components/form-window';
import { InfoTip, InfoLine } from '@/components/info-tip';
import { findModel } from '@/lib/model-find';
import { createOrder, updateOrder, cancelOrder, cancelLine, saveCustomer, estimateOrder, type ShipByEstimate, type OrderEstimate, type StockCheck } from './actions';
import type { StockRow } from '@/lib/order-plan-db';
import { num, fmtDate, bandLabel } from '@/lib/fmt';
import { daysUntilKST } from '@/lib/kst';

/** area 는 형명의 한 장 면적(cm² · item_area_cm2). 단가를 거래처 cm² 단가로 미리 채울 때 쓴다 */
export interface ModelOpt { id: string; code: string; name: string; udi: string | null; area: number | null }
/** 거래처의 계약 형명 · 개당 단가 (원 · VAT 별도 · 0184) */
export interface ContractPrice { item_id: string; code: string; unit_price: number }
export interface CustomerOpt {
  id: string; name: string; biz_no: string | null; contact_name: string | null; contact_phone: string | null;
  contact_email: string | null; address: string | null; note: string; is_active: boolean;
  /** cm² 당 기본 단가 (원 · VAT 별도 · 0178). 계약 형명이 없을 때만 쓴다 */
  price_per_cm2: number | null;
  /** 계약일 · 종료 예정일 · 계약 메모 (0184) */
  contract_on: string | null; contract_until: string | null; contract_note: string | null;
  /** 계약 형명. 한 줄이라도 있으면 계약 형명만 받는 거래처로 본다 */
  prices: ContractPrice[];
}
export interface OrderHead {
  id: string; customer_po_no: string; customer_name: string; ordered_on: string;
  ship_to: string | null; due_on: string | null; ship_by: string | null; note: string;
  /** 그 거래처의 cm² 당 기본 단가 */
  price_per_cm2: number | null;
  /** 그 거래처의 계약 형명 · 계약 메모 (0184) */
  contract: ContractPrice[]; contract_note: string | null;
}
export interface LineRow {
  id: string; code: string; name: string; qty: number; shipped: number; left: number; cancelled: boolean;
  /** 개당 단가 (원 · VAT 별도 · 0178) */
  unit_price: number | null;
  /** 주문 수량 가운데 값을 받지 않는 수량 - 초기 지원 덤 같은 것 (0191). 금액 = (qty - free_qty) x 단가 */
  free_qty: number;
}

/* 면적 x cm² 단가. 둘 중 하나라도 없으면 채우지 않는다 */
const byArea = (rate: number | null, area: number | null | undefined) =>
  rate && area ? String(Math.round(rate * area)) : '';

/*
 * 미리 채울 단가 (0184). 계약 형명이 있는 거래처는 그 계약 단가로 - 계약에 없는 형명은 비운다 (cm² 셈으로
 * 채우면 계약에 없는 값이 계약 단가처럼 보인다). 계약 형명이 없는 거래처는 종전대로 cm² 단가 x 면적.
 */
const fillPrice = (contract: ContractPrice[], rate: number | null, itemId: string, area: number | null | undefined) => {
  if (contract.length === 0) return byArea(rate, area);
  const p = contract.find((x) => x.item_id === itemId);
  return p ? String(p.unit_price) : '';
};

/* ---------------------------------------------------------------------------
   형명 줄 하나. «형명 · UDI» 칸에 형명 코드 · UDI-DI · 라벨 바코드를 넣으면 그 형명을 고른다
   (재단과 같은 셈 · lib/model-find.ts)
--------------------------------------------------------------------------- */
function LineInput({ k, models, rate, contract, onRemove, first = false }: {
  k: number; models: ModelOpt[]; rate: number | null; contract: ContractPrice[]; onRemove?: () => void;
  /** 새 주문의 첫 줄 - 주문은 형명 줄이 하나 이상이어야 등록된다 */
  first?: boolean;
}) {
  const uid = useId();
  const [find, setFind] = useState('');
  const [itemId, setItemId] = useState('');
  const [qty, setQty] = useState('');
  /*
   * 필수 표시 (사용자 2026-12-01 «형명이 선택이면서 안적었더니 주문 등록이 안되네»). 이름표의 «(선택)» 은
   * required 가 아닌 칸에 CSS 가 붙인다. 첫 줄은 늘 필수, 나머지 줄은 형명이나 수량 하나라도 적으면 둘 다 필수다 -
   * 서버도 형명 없는 수량 · 형명 줄 0개를 받지 않는다 (createOrder · newLines).
   */
  const need = first || itemId !== '' || qty !== '';
  /*
   * 단가 (0178 · 0184). 사람이 적지 않은 동안은 계약 단가(없으면 거래처 cm² 단가 x 형명 면적)로 채우고,
   * 사람이 적은 값은 덮지 않는다 (출고 마감일 칸과 같은 규칙).
   */
  const [unitPrice, setUnitPrice] = useState('');
  const [own, setOwn] = useState(false);
  const area = models.find((m) => m.id === itemId)?.area;
  useEffect(() => { if (!own) setUnitPrice(fillPrice(contract, rate, itemId, area)); }, [contract, rate, itemId, area, own]);
  /* 계약 형명만 받는 거래처에 계약에 없는 형명 - 알리기만 한다 (계약은 서면으로 바뀔 수 있다) */
  const outside = itemId !== '' && contract.length > 0 && !contract.some((x) => x.item_id === itemId);
  const found = find ? findModel(find, models) : undefined;
  /*
   * 찾기 칸과 고른 형명이 어긋나지 않게 (수주 검토 M8): 맞는 형명이 있으면 고르고, 글을 고쳐 맞는 것이
   * 없어지면 고른 것도 비운다 (필수 칸이라 등록이 멈춘다). 목록에서 직접 고르면 찾기 칸을 비운다.
   */
  useEffect(() => {
    if (found) setItemId(found.id);
    else if (find.trim()) setItemId('');
  }, [found, find]);

  /*
   * 안내 글은 형명 칸 «밑의 줄» 에 따로 둔다 (사용자 2026-11-25 스크린샷). 칸 안에 두면
   * 아래 끝 정렬(items-end) 때문에 형명 칸만 글 높이만큼 떠서 옆 두 칸과 이름표 · 칸 높이가
   * 어긋났다. 좁은 화면(한 줄 한 칸)에서는 글이 형명 칸 바로 밑에 그대로 선다.
   */
  return (
    <div className="grid items-end gap-2 sm:grid-cols-[12rem_1fr_7rem_6rem_9rem_auto]">
      <div>
        <label className="label" htmlFor={`${uid}-find`}>형명 · UDI</label>
        <input id={`${uid}-find`} value={find} onChange={(e) => setFind(e.target.value)} autoComplete="off"
               placeholder="PD05050510" className="input font-mono" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-item`}>형명</label>
        <select id={`${uid}-item`} name={`line_item_${k}`} required={need} value={itemId}
                onChange={(e) => { setItemId(e.target.value); setFind(''); }} className="input">
          <option value="">선택하십시오</option>
          {models.map((o) => (
            <option key={o.id} value={o.id}>{o.code} · {o.name}{o.udi ? ` · UDI ${o.udi}` : ''}</option>
          ))}
        </select>
      </div>
      {find && !found && (
        <p className="text-xs text-warn sm:col-start-2 sm:row-start-2">맞는 형명이 없습니다.</p>
      )}
      {outside && (
        <p className="text-xs text-warn sm:col-start-2 sm:row-start-2">
          계약에 없는 형명입니다 · 계약 형명 {contract.map((x) => x.code).join(' · ')}
        </p>
      )}
      <div>
        <label className="label" htmlFor={`${uid}-qty`}>수량</label>
        <input id={`${uid}-qty`} name={`line_qty_${k}`} required={need} type="number" min="1" step="1"
               value={qty} onChange={(e) => setQty(e.target.value)} className="input tnum" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-free`}>무상</label>
        <input id={`${uid}-free`} name={`line_free_${k}`} type="number" min="0" step="1" placeholder="0"
               className="input tnum" />
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-price`}>개당 단가 (원)</label>
        <input id={`${uid}-price`} name={`line_price_${k}`} inputMode="numeric" autoComplete="off" value={unitPrice}
               onChange={(e) => { setUnitPrice(e.target.value); setOwn(true); }}
               placeholder="VAT 별도" className="input tnum" />
      </div>
      {onRemove ? (
        <button type="button" onClick={onRemove} className="qd-text-action mb-2">줄 빼기</button>
      ) : <span />}
    </div>
  );
}

/** 새 형명 줄 여럿. start 줄로 시작하고 «줄 더하기» 로 늘린다 */
function LinesEditor({ models, start, rate, contract }: {
  models: ModelOpt[]; start: number; rate: number | null; contract: ContractPrice[];
}) {
  const [keys, setKeys] = useState<number[]>(() => Array.from({ length: start }, (_, i) => i));
  const [next, setNext] = useState(start);
  return (
    <div className="space-y-2">
      {keys.map((k) => (
        <LineInput key={k} k={k} models={models} rate={rate} contract={contract}
                   first={start === 1 && k === keys[0]}
                   onRemove={keys.length > 1 || start === 0 ? () => setKeys(keys.filter((x) => x !== k)) : undefined} />
      ))}
      <button type="button" onClick={() => { setKeys([...keys, next]); setNext(next + 1); }}
              className="qd-text-action">줄 더하기</button>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   미리 셈 - 출고 마감일 제안 (0173 · 사용자 2026-11-26 «주문 수량 넣을 때 대략 계산되게») ·
   모자라는 자재 (0182 · 사용자 2026-11-30 «수주 입력시에 알려주면»)

   형명 · 수량 칸이 바뀌면 잠깐 기다렸다가(형명 찾기 칸이 고른 형명을 채운 뒤) 폼에 적힌 줄을 읽어
   서버에 묻는다 (estimateOrder). 마지막 물음의 답만 받는다. 저장 전에도 보이고, 막지 않는다.
--------------------------------------------------------------------------- */
function useOrderEstimate() {
  const [est, setEst] = useState<OrderEstimate | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const seq = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const ask = (form: HTMLFormElement | null) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      if (!form) return;
      const fd = new FormData(form);
      const lines: { item?: string; line?: string; qty: number }[] = [];
      for (const [k, v] of fd.entries()) {
        const n = k.match(/^line_item_(\d+)$/);
        if (n) {
          const q = Number(fd.get(`line_qty_${n[1]}`));
          if (String(v) && Number.isInteger(q) && q > 0) lines.push({ item: String(v), qty: q });
          continue;
        }
        const o = k.match(/^qty_(.+)$/);
        if (o && Number.isInteger(Number(v)) && Number(v) > 0) lines.push({ line: o[1], qty: Number(v) });
      }
      const my = ++seq.current;
      /* 고치기 창은 주문 id 를 넘긴다 - 그 주문의 지금 줄을 «다른 주문» 으로 두 번 세지 않게 */
      const order = String(fd.get('id') ?? '') || undefined;
      const r = lines.length ? await estimateOrder({ order, lines }) : null;
      if (my === seq.current) setEst(r);
    }, 600);
  };

  /* 형명 줄에 닿는 칸(이름 없는 찾기 칸 포함)이 바뀔 때만 묻는다 */
  const onChange = (e: React.FormEvent<HTMLFormElement>) => {
    const name = (e.target as HTMLInputElement).name ?? '';
    if (name === '' || /^(line_item_|line_qty_|qty_)/.test(name)) ask(e.currentTarget);
  };
  return { est, ask, onChange };
}

/**
 * 출고 마감일 칸. 사람이 적지 않은 동안은 제안이 채우고, 사람이 적은 값(저장된 값 포함)은 덮지 않는다 -
 * 제안이 다르면 칸 밑에 «제안 넣기» 를 둔다.
 */
function ShipByField({ uid, initial, est }: { uid: string; initial: string | null; est: ShipByEstimate | null }) {
  const [value, setValue] = useState(initial ?? '');
  const [own, setOwn] = useState(Boolean(initial));
  useEffect(() => { if (!own && est?.on) setValue(est.on); }, [est, own]);
  return (
    <div>
      <label className="label" htmlFor={`${uid}-ship`}>출고 마감일</label>
      <input id={`${uid}-ship`} name="ship_by" type="date" value={value}
             onChange={(e) => { setValue(e.target.value); setOwn(true); }} className="input tnum" />
      {own && est?.on && est.on !== value && (
        <button type="button" className="qd-text-action mt-1 text-xs"
                onClick={() => { setValue(est.on!); setOwn(false); }}>
          제안 {fmtDate(est.on)} 넣기
        </button>
      )}
    </div>
  );
}

/** 제안의 근거. 형명 줄 밑에 */
function ShipByNote({ est }: { est: ShipByEstimate | null }) {
  if (!est?.note) return null;
  return (
    <p className="mt-2 text-xs leading-relaxed text-muted">
      출고 마감일 제안 {est.on ? <b className="tnum text-ink">{fmtDate(est.on)}</b> : '없음'} · {est.note}
    </p>
  );
}

/* ---------------------------------------------------------------------------
   모자라는 자재 (0182). 형명 줄 밑에 - 모자라는 품목 · 수량 · 발주 마감, 원액은 «자체 제조 필요».
   모자라는 것이 없으면 «자재 충분» 한 줄. 셈 근거는 접어 둔다.
--------------------------------------------------------------------------- */
const q3 = (v: number) => v.toLocaleString('ko-KR', { maximumFractionDigits: 3 });
const md = (d: string | null) => (d ? d.slice(5, 10).replace('-', '/') : '');

function StockWhen({ r }: { r: StockRow }) {
  if (r.type === 'SOLUTION') return <Tag tone="warn">자체 제조 필요</Tag>;
  if (r.lead_days == null || !r.order_by) {
    return <span className="text-xs text-muted">첫 필요일 <span className="tnum">{md(r.first_need_on)}</span> · 리드타임 미설정</span>;
  }
  const left = daysUntilKST(r.order_by);
  const tone = left == null ? 'text-muted' : left < 0 ? 'text-danger' : left <= 7 ? 'text-warn' : 'text-muted';
  return (
    <span className={`text-xs ${tone}`}>
      발주 마감 <span className="tnum">{md(r.order_by)}</span>{left != null && left < 0 ? ' 지남' : ''} · 리드타임 {r.lead_days}일
    </span>
  );
}

function StockNote({ stock }: { stock: StockCheck | null }) {
  if (!stock) return null;
  if (stock.rows.length === 0) {
    return stock.note ? <p className="mt-2 text-xs leading-relaxed text-muted">자재 · {stock.note}</p> : null;
  }
  const short = stock.rows.filter((r) => r.short > 0);
  const what = (r: StockRow) => (
    <>
      {r.name}
      {r.type === 'RAW' && <span className="ml-1 text-muted">{bandLabel(r.band)}</span>}
      <span className="ml-1.5 font-mono text-xs text-faint">{r.code}</span>
    </>
  );
  return (
    <div className="qd-notice mt-3 block" data-tone={short.length ? 'warning' : 'success'} role="note">
      {short.length === 0 ? (
        <p className="text-sm text-ink"><b>자재 충분</b> · 재고와 발주중 수량으로 이 주문까지 댈 수 있습니다.</p>
      ) : (
        <>
          <p className="text-xs font-semibold text-warn">이 주문을 진행하면 모자라는 자재 {short.length}종</p>
          <ul className="mt-2 space-y-1.5">
            {short.map((r) => (
              <li key={`${r.item_id}|${r.band ?? ''}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm text-ink">
                <span>{what(r)}</span>
                <b className="tnum text-warn">{q3(r.short)} {r.uom} 부족</b>
                <StockWhen r={r} />
                {r.via && r.via_qty > 0 && (
                  <span className="text-xs text-muted">원액 {r.via} 제조분 {q3(r.via_qty)} {r.uom} 포함</span>
                )}
                {r.unknown && <span className="text-xs text-warn">개수 미정 몫 있음</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      <details className="mt-2">
        <summary className="cursor-pointer text-xs text-muted">셈 근거 · 품목 {stock.rows.length}종</summary>
        <div className="qd-table-scroll mt-1.5">
          <table className="qd-table qd-table--hangul text-xs">
            <thead>
              <tr>
                <th className="th">품목</th>
                <th className="th text-right">이 주문</th>
                <th className="th text-right">이미 잡힌 소요</th>
                <th className="th text-right">원액 제조분</th>
                <th className="th text-right">재고</th>
                <th className="th text-right">발주중</th>
                <th className="th text-right">부족</th>
              </tr>
            </thead>
            <tbody>
              {stock.rows.map((r) => (
                <tr key={`${r.item_id}|${r.band ?? ''}`}>
                  <td className="td">{what(r)}</td>
                  <td className="td tnum text-right">{r.this_qty ? `${q3(r.this_qty)} ${r.uom}` : '-'}</td>
                  <td className="td tnum text-right">{r.other_qty ? `${q3(r.other_qty)} ${r.uom}` : '-'}</td>
                  <td className="td tnum text-right">{r.via_qty ? `${q3(r.via_qty)} ${r.uom}` : '-'}</td>
                  <td className="td tnum text-right">{q3(r.stock)} {r.uom}</td>
                  <td className="td tnum text-right text-muted">
                    {r.on_order > 0 ? <>{q3(r.on_order)} {r.uom}{r.next_expected_on ? ` (${md(r.next_expected_on)})` : ''}</> : '-'}
                  </td>
                  <td className="td tnum text-right font-semibold">
                    {r.short > 0 ? <span className="text-warn">{q3(r.short)} {r.uom}</span> : '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {stock.note && <p className="mt-2 text-xs leading-relaxed text-muted">{stock.note}</p>}
    </div>
  );
}

/* 계약 형명이 없는 거래처 - 렌더마다 새 배열을 만들지 않게 하나를 쓴다 */
const NO_CONTRACT: ContractPrice[] = [];

/* 고른 거래처의 계약 - 계약일 · 종료 예정일 · 계약 형명 · 메모 (0184). 계약 정보가 없으면 그리지 않는다 */
function ContractNote({ c, today }: { c: CustomerOpt; today: string }) {
  if (!c.contract_on && !c.contract_until && c.prices.length === 0 && !c.contract_note) return null;
  const ended = c.contract_until != null && c.contract_until < today;
  return (
    <p className="mt-3 text-xs leading-relaxed text-muted">
      <b className="text-ink">계약</b>
      {c.contract_on && <> · {fmtDate(c.contract_on)}</>}
      {c.contract_until
        ? <> ~ {fmtDate(c.contract_until)}{ended && <span className="ml-1 font-semibold text-warn">종료 예정일 지남</span>}</>
        : c.contract_on && <> · 종료 예정일 없음</>}
      {c.prices.length > 0 && (
        <> · 계약 형명 {c.prices.map((p) => `${p.code} ${p.unit_price.toLocaleString()}원`).join(', ')}</>
      )}
      {c.contract_note && <> · {c.contract_note}</>}
    </p>
  );
}

/* ---------------------------------------------------------------------------
   주문 등록
--------------------------------------------------------------------------- */
export function NewOrderForm({ customers, models, today }: {
  customers: CustomerOpt[]; models: ModelOpt[]; today: string;
}) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(createOrder, {});
  useFormWindow(state);
  const [gen, setGen] = useState(0);
  const [customer, setCustomer] = useState('');
  const ship = useOrderEstimate();
  useEffect(() => { if (state.ok) { setGen((g) => g + 1); setCustomer(''); } }, [state]);
  const live = customers.filter((c) => c.is_active);
  const picked = live.find((c) => c.id === customer);

  return (
    <form key={gen} action={action} onChange={ship.onChange}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="label" htmlFor={`${uid}-c`}>거래처</label>
          <select id={`${uid}-c`} name="customer_id" required value={customer}
                  onChange={(e) => setCustomer(e.target.value)} className="input">
            <option value="">선택하십시오</option>
            {live.map((c) => <option key={c.id} value={c.id}>{c.name}{c.biz_no ? ` · ${c.biz_no}` : ''}</option>)}
            <option value="new">새 거래처 등록</option>
          </select>
        </div>
        {customer === 'new' && (
          <>
            <div>
              <label className="label" htmlFor={`${uid}-nn`}>상호</label>
              <input id={`${uid}-nn`} name="new_customer_name" required autoComplete="off" className="input" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-nb`}>사업자등록번호</label>
              <input id={`${uid}-nb`} name="new_biz_no" autoComplete="off" placeholder="000-00-00000"
                     className="input font-mono" />
            </div>
          </>
        )}
        <div>
          <label className="label" htmlFor={`${uid}-po`}>고객 발주번호</label>
          <input id={`${uid}-po`} name="customer_po_no" required autoComplete="off" className="input font-mono" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-on`}>발주일</label>
          <input id={`${uid}-on`} name="ordered_on" type="date" required defaultValue={today} className="input tnum" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-st`}>납품처</label>
          <input id={`${uid}-st`} name="ship_to" autoComplete="off" placeholder="비우면 거래처와 같습니다"
                 className="input" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-due`}>납품요청일</label>
          <input id={`${uid}-due`} name="due_on" type="date" className="input tnum" />
        </div>
        <ShipByField key={gen} uid={uid} initial={null} est={ship.est?.shipBy ?? null} />
        <div className="sm:col-span-2 lg:col-span-4">
          <label className="label" htmlFor={`${uid}-note`}>메모</label>
          <input id={`${uid}-note`} name="note" autoComplete="off" placeholder="결제조건 · 특기사항" className="input" />
        </div>
      </div>
      {picked && <ContractNote c={picked} today={today} />}
      <h3 className="mb-2 mt-5 text-sm font-semibold text-ink">형명 줄</h3>
      <LinesEditor models={models} start={1} rate={picked?.price_per_cm2 ?? null} contract={picked?.prices ?? NO_CONTRACT} />
      <InfoLine className="mt-2">
        단가는 VAT 별도입니다. 거래처에 계약 형명이 있으면 계약 단가로, 없으면 cm² 당 단가 x 형명 면적으로 채웁니다.
      </InfoLine>
      <ShipByNote est={ship.est?.shipBy ?? null} />
      <StockNote stock={ship.est?.stock ?? null} />
      <Msg state={state} />
      <div className="mt-4">
        <button type="submit" disabled={pending} className="btn-primary">주문 등록</button>{' '}
        <WindowClose />
      </div>
    </form>
  );
}

/* ---------------------------------------------------------------------------
   주문 고치기 - 머리 값 · 줄 수량 · 줄 더하기
--------------------------------------------------------------------------- */
export function EditOrder({ order, lines, models }: { order: OrderHead; lines: LineRow[]; models: ModelOpt[] }) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(updateOrder, {});
  const { open, setOpen } = useDialog(state);
  const ship = useOrderEstimate();
  const formRef = useRef<HTMLFormElement>(null);
  /* 창을 열면 지금 줄로 한 번 묻는다 */
  useEffect(() => { if (open) ship.ask(formRef.current); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <button onClick={() => setOpen(true)} className="qd-text-action">고치기</button>
      <Dialog open={open} onClose={() => setOpen(false)} wide title={`주문 ${order.customer_po_no} 고치기`}>
        <form ref={formRef} action={action} onChange={ship.onChange}>
          <input type="hidden" name="id" value={order.id} />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="label" htmlFor={`${uid}-po`}>고객 발주번호</label>
              <input id={`${uid}-po`} name="customer_po_no" required defaultValue={order.customer_po_no}
                     className="input font-mono" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-on`}>발주일</label>
              <input id={`${uid}-on`} name="ordered_on" type="date" required defaultValue={order.ordered_on}
                     className="input tnum" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-st`}>납품처</label>
              <input id={`${uid}-st`} name="ship_to" defaultValue={order.ship_to ?? ''} className="input" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-due`}>납품요청일</label>
              <input id={`${uid}-due`} name="due_on" type="date" defaultValue={order.due_on ?? ''} className="input tnum" />
            </div>
            <ShipByField uid={uid} initial={order.ship_by} est={ship.est?.shipBy ?? null} />
            <div className="sm:col-span-2 lg:col-span-4">
              <label className="label" htmlFor={`${uid}-note`}>메모</label>
              <input id={`${uid}-note`} name="note" defaultValue={order.note} className="input" />
            </div>
          </div>
          <h3 className="mb-2 mt-5 text-sm font-semibold text-ink">형명 줄 수량 · 무상 · 개당 단가 (원 · VAT 별도)</h3>
          <div className="space-y-2">
            {lines.filter((l) => !l.cancelled).map((l) => (
              <div key={l.id} className="grid items-center gap-2 sm:grid-cols-[1fr_7rem_7rem_9rem]">
                <label htmlFor={`${uid}-${l.id}`} className="text-sm">
                  <span className="font-mono">{l.code}</span> · {l.name}
                  {l.shipped > 0 && <span className="ml-2 text-xs text-muted">출고 {num(l.shipped)}</span>}
                  {order.contract.length > 0 && !order.contract.some((p) => p.code === l.code) && (
                    <span className="ml-2 text-xs text-warn">계약에 없는 형명</span>
                  )}
                </label>
                {/* 넘게 나간 줄은 지금 수량이 하한이다 - 늘리는 것만 받는다 (DB 도 같다) */}
                <input id={`${uid}-${l.id}`} name={`qty_${l.id}`} type="number"
                       min={Math.min(l.qty, Math.max(1, l.shipped))} step="1"
                       required defaultValue={l.qty} className="input tnum" />
                <input name={`free_${l.id}`} type="number" min="0" step="1" aria-label={`${l.code} 무상 수량`}
                       defaultValue={l.free_qty} placeholder="무상" className="input tnum" />
                <input name={`price_${l.id}`} inputMode="numeric" autoComplete="off" aria-label={`${l.code} 개당 단가`}
                       defaultValue={l.unit_price ?? ''} placeholder="단가" className="input tnum" />
              </div>
            ))}
          </div>
          <h3 className="mb-2 mt-5 text-sm font-semibold text-ink">줄 더하기</h3>
          <LinesEditor models={models} start={0} rate={order.price_per_cm2} contract={order.contract} />
          <ShipByNote est={ship.est?.shipBy ?? null} />
          <StockNote stock={ship.est?.stock ?? null} />
          <p className="mt-3 text-xs leading-relaxed text-muted">이미 나간 양보다 적게 줄일 수 없습니다.</p>
          <Msg state={state} />
          <div className="mt-4 flex gap-2">
            <button type="submit" disabled={pending} className="btn-primary">저장</button>
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

/* ---------------------------------------------------------------------------
   취소 (사유 필수 · 되돌리지 않는다)
--------------------------------------------------------------------------- */
function CancelDialog({ title, what, id, act, label }: {
  title: string; what: string; id: string; label: string;
  act: (p: FormState, f: FormData) => Promise<FormState>;
}) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(act, {});
  const { open, setOpen } = useDialog(state);
  return (
    <>
      <button onClick={() => setOpen(true)} className="qd-text-action qd-text-action--danger">{label}</button>
      <Dialog open={open} onClose={() => setOpen(false)} title={title}>
        <form action={action}>
          <input type="hidden" name="id" value={id} />
          <label className="label" htmlFor={`${uid}-r`}>취소 사유</label>
          <textarea id={`${uid}-r`} name="reason" required rows={2} className="input" />
          <p className="mt-2 text-xs leading-relaxed text-muted">{what}</p>
          <Msg state={state} />
          <div className="mt-4 flex gap-2">
            <button type="submit" disabled={pending} className="btn-danger">취소한다</button>
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

export function CancelOrderButton({ id, po }: { id: string; po: string }) {
  return (
    <CancelDialog id={id} act={cancelOrder} label="취소" title={`주문 ${po} 취소`}
                  what="남은 수량이 0 이 되고, 취소는 되돌릴 수 없습니다. 이미 나간 출고는 그대로 남습니다." />
  );
}

export function CancelLineButton({ id, code }: { id: string; code: string }) {
  return (
    <CancelDialog id={id} act={cancelLine} label="줄 취소" title={`형명 줄 ${code} 취소`}
                  what="이 줄의 남은 수량이 0 이 되고, 취소는 되돌릴 수 없습니다." />
  );
}

/* ---------------------------------------------------------------------------
   거래처 등록 · 고치기
--------------------------------------------------------------------------- */
/*
 * 계약 형명 · 개당 단가 줄 (0184). 줄을 빼고 저장하면 그 형명이 계약에서 빠진다 (감사추적에 남는다).
 * 폼이 이 칸을 그렸다는 표시(cp_shown)가 있을 때만 서버가 계약 형명을 맞춘다.
 */
function ContractRows({ models, initial }: { models: ModelOpt[]; initial: ContractPrice[] }) {
  const uid = useId();
  const [rows, setRows] = useState(() => initial.map((p, i) => ({ k: i, item: p.item_id, price: String(p.unit_price) })));
  const [next, setNext] = useState(initial.length);
  const set = (k: number, patch: Partial<{ item: string; price: string }>) =>
    setRows(rows.map((r) => (r.k === k ? { ...r, ...patch } : r)));
  return (
    <div className="sm:col-span-2 has-tip">
      <input type="hidden" name="cp_shown" value="1" />
      <p className="label">계약 형명 · 개당 단가 (원 · VAT 별도)</p>
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.k} className="grid items-center gap-2 sm:grid-cols-[1fr_9rem_auto]">
            <select name={`cp_item_${r.k}`} value={r.item} aria-label="계약 형명"
                    onChange={(e) => set(r.k, { item: e.target.value })} className="input">
              <option value="">형명을 고르십시오</option>
              {models.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.name}</option>)}
            </select>
            <input name={`cp_price_${r.k}`} value={r.price} inputMode="numeric" autoComplete="off" aria-label="개당 단가"
                   onChange={(e) => set(r.k, { price: e.target.value })} placeholder="개당 단가" className="input tnum" />
            <button type="button" onClick={() => setRows(rows.filter((x) => x.k !== r.k))} className="qd-text-action">줄 빼기</button>
          </div>
        ))}
      </div>
      <button type="button" id={`${uid}-add`} onClick={() => { setRows([...rows, { k: next, item: '', price: '' }]); setNext(next + 1); }}
              className="qd-text-action mt-2 justify-self-start">계약 형명 더하기</button>
      <InfoTip label="계약 형명 · 개당 단가 (원 · VAT 별도)">
        계약 형명이 하나라도 있으면 주문 줄 단가를 계약 단가로 채우고, 계약에 없는 형명은 수주 창에서 알립니다.
        비워 두면 cm² 당 기본 단가로 채웁니다.
      </InfoTip>
    </div>
  );
}

export function CustomerButton({ customer, label, models }: { customer?: CustomerOpt; label: string; models: ModelOpt[] }) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(saveCustomer, {});
  const { open, setOpen } = useDialog(state);
  const c = customer;
  return (
    <>
      <button onClick={() => setOpen(true)} className={c ? 'qd-text-action' : 'btn-ghost'}>{label}</button>
      <Dialog open={open} onClose={() => setOpen(false)} wide title={c ? `거래처 ${c.name}` : '거래처 등록'}>
        <form action={action}>
          {c && <input type="hidden" name="id" value={c.id} />}
          <div className="grid gap-3 sm:grid-cols-2">
            {([
              ['name', '상호', c?.name, true], ['biz_no', '사업자등록번호', c?.biz_no, false],
              ['contact_name', '담당자', c?.contact_name, false], ['contact_phone', '연락처', c?.contact_phone, false],
              ['contact_email', '이메일', c?.contact_email, false], ['address', '주소', c?.address, false],
            ] as const).map(([n, l, v, req]) => (
              <div key={n}>
                <label className="label" htmlFor={`${uid}-${n}`}>{l}</label>
                <input id={`${uid}-${n}`} name={n} required={req} defaultValue={v ?? ''} autoComplete="off"
                       className={n === 'biz_no' ? 'input font-mono' : 'input'} />
              </div>
            ))}
            <div>
              <label className="label" htmlFor={`${uid}-rate`}>cm² 당 기본 단가 (원 · VAT 별도)</label>
              <input id={`${uid}-rate`} name="price_per_cm2" inputMode="numeric" autoComplete="off"
                     defaultValue={c?.price_per_cm2 ?? ''} placeholder="계약 형명이 없을 때 씁니다" className="input tnum" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-note`}>메모</label>
              <input id={`${uid}-note`} name="note" defaultValue={c?.note ?? ''} className="input" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-con`}>계약일</label>
              <input id={`${uid}-con`} name="contract_on" type="date" defaultValue={c?.contract_on ?? ''} className="input tnum" />
            </div>
            <div className="has-tip">
              <label className="label" htmlFor={`${uid}-cuntil`}>계약 종료 예정일</label>
              <input id={`${uid}-cuntil`} name="contract_until" type="date" defaultValue={c?.contract_until ?? ''}
                     className="input tnum" />
              <InfoTip label="계약 종료 예정일">계약서에 정해진 날이 없으면 비우고 계약 메모에 적습니다.</InfoTip>
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor={`${uid}-cnote`}>계약 메모</label>
              <textarea id={`${uid}-cnote`} name="contract_note" rows={2} defaultValue={c?.contract_note ?? ''}
                        placeholder="정산 조건 · 계약서에 있으나 형명으로 등록하지 않은 크기 같은 것" className="input" />
            </div>
            <ContractRows models={models} initial={c?.prices ?? NO_CONTRACT} />
            {c && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="is_active" defaultChecked={c.is_active} /> 쓰는 거래처
              </label>
            )}
          </div>
          <Msg state={state} />
          <div className="mt-4 flex gap-2">
            <button type="submit" disabled={pending} className="btn-primary">저장</button>
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
