'use client';

import { useState, useId, useEffect } from 'react';
import { useActionState } from '@/components/keep-form';
import type { FormState } from '@/lib/forms';
import { Msg } from '@/components/ui';
import { InfoTip, InfoLine } from '@/components/info-tip';
import { Dialog, useDialog } from '@/components/dialog';
import Toasts from '@/components/toast';
import { createOrder, cancelOrder, restoreOrder, updateOrder } from '../actions';

export interface OrderRow {
  id: string; po_no: string; qty: string; unit_price: string | null;
  ordered_at: string; expected_at: string | null; status: string;
  item_code: string; item_name: string; usage_uom: string;
  supplier_name: string; ordered_by_name: string; lot_count: number;
  /** 공급자 승인 상태 - 미승인이면 발주 목록에 «승인하기» 링크 */
  supplier_status?: string;
  /** 그 발주로 들어온 양 (사용 단위). 0102 의 po_received */
  received: string;
  /** 발주 단위로 받은 양 (0226). 사용 단위로 낸 발주면 null */
  received_order?: string | null;
  /** 발주 총액 · 발주서의 수량과 단위 (0170). 사용 단위로 냈으면 단위는 비어 있다 */
  total_amount?: string | null; order_qty?: string | null; order_uom?: string | null;
  /** 구매 발주서 번호 · 발주일 · 금액(VAT 별도) · 메모 (0195). 기안 금액 옆에 둔다 */
  doc_no?: string | null; doc_on?: string | null; doc_amount?: string | null; doc_note?: string | null;
}
export interface ItemOpt {
  id: string; code: string; name: string; usage_uom: string; type: string;
  /** 발주 단위 고르기에 내놓는 품목의 다른 단위와 그 환산 (0170) */
  purchase_uom?: string | null; conversion?: string | null;
  alt_uom?: string | null; alt_ratio?: string | null;
  /** 품목이 정해 둔 기본 공급자. 고르면 그쪽으로 따라간다 (6차 감사 N7) */
  default_supplier_id: string | null;
}
export interface SupplierOpt { id: string; name: string; status: string }

// 'use client' 모듈은 함수만 서버 경계를 넘는다. 컴포넌트를 객체로 묶어
// 내보내면 서버 쪽에서 undefined 가 되어 화면이 통째로 500 으로 죽는다.
export function NewOrder({ items, suppliers, today, presetItem, presetQty, label, autoOpen }: {
  items: ItemOpt[]; suppliers: SupplierOpt[]; today: string;
  /**
   * 최소 재고선 아래 줄에서 열 때 그 품목과 모자란 양 (UI/UX 검수 2026-11-11).
   * 입고 폼의 presetPo 와 같은 꼴이다 - 폼을 하나 더 만들지 않는다.
   */
  presetItem?: string;
  presetQty?: number;
  /** 단추 글씨. 줄에서는 짧게 */
  label?: string;
  /** 화면이 열릴 때 바로 여는가 (소요 · 부족 화면에서 넘어온 주소) */
  autoOpen?: boolean;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(createOrder, {});
  const { open, setOpen } = useDialog(state);
  const [itemId, setItemId] = useState('');
  /*
   * 품목은 고르기 전까지 비워 둔다 (UI/UX 검수 2026-11-11). 전에는 목록 첫 품목이
   * 말없이 골라져 있었다. 줄에서 열면 그 줄의 품목으로 시작한다.
   */
  const item = items.find((i) => i.id === itemId);

  /*
   * 품목을 고르면 그 품목이 정해 둔 공급자로 따라간다 (6차 감사 N7).
   *
   * 전에는 item.default_supplier_id 가 사양에만 있고 아무도 읽지 않았다.
   * 살 때마다 어디서 사는지를 사람이 다시 떠올려야 했다.
   *
   * 잠그지 않는다 - 이번만 다른 곳에서 사는 일은 있다. 처음 놓이는 값을
   * 정할 뿐이고 그대로 바꿀 수 있다.
   */
  const [supplierId, setSupplierId] = useState('');
  /* 기본 공급자가 없으면 비워 두고 고르게 한다 - 목록 첫 업체가 말없이 골라져 있었다. 입고 창과 같은 규칙 (2026-12-23) */
  const picked = supplierId || (item?.default_supplier_id ?? '');

  /*
   * 발주 단위 (0170 · 사용자 2026-11-26 «수량 단위를 내가 지정할 수 있도록»). 품목의 사용 · 구매 ·
   * 함께 적는 단위를 내놓되 직접 적을 수도 있다. 사용 단위가 아니면 «1 단위 = 몇 사용 단위» 를
   * 받는다 - 입고 누계와 미입고는 사용 단위로 센다. 아는 단위는 환산을 채워 둔다.
   */
  const [uom, setUom] = useState('');
  const [factor, setFactor] = useState('');
  const [qtyIn, setQtyIn] = useState(presetQty && presetQty > 0 ? String(Number(presetQty.toFixed(6))) : '');
  const [price, setPrice] = useState('');
  const [total, setTotal] = useState('');
  /* 단가를 무엇 당으로 적나 (사용자 2026-12-18 «단가가 1g 당 단가로 들어가는거 같은데»). 발주 단위로 내면 그 단위가 먼저 */
  const [basis, setBasis] = useState<'order' | 'usage'>('order');
  const usage = item?.usage_uom ?? '';
  const unit = uom.trim() || usage;
  const known: Record<string, string> = {};
  if (item?.purchase_uom && item.purchase_uom !== usage && item.conversion) known[item.purchase_uom] = String(Number(item.conversion));
  if (item?.alt_uom && item.alt_uom !== usage && item.alt_ratio) known[item.alt_uom] = String(Number(item.alt_ratio));
  const foreign = !!item && unit !== usage;
  const f = foreign ? Number(factor || known[unit] || '') : 1;
  const usageQty = Number(qtyIn) * (f > 0 ? f : NaN);
  const derived = !price && Number(total) > 0 && usageQty > 0 ? Number((Number(total) / usageQty).toFixed(4)) : null;
  const byOrder = foreign && basis === 'order';
  /* 발주 단위 단가를 사용 단위로 나눈 값 - DB 에 들어가는 값 */
  const perUsage = byOrder && Number(price) > 0 && f > 0 ? Number((Number(price) / f).toFixed(6)) : null;

  /* 줄에서 열면 늘 그 품목으로 시작한다 */
  const start = () => {
    if (presetItem) { setItemId(presetItem); setSupplierId(''); }
    setOpen(true);
  };

  /* 소요 · 부족 화면에서 넘어오면 품목과 수량이 채워진 채 바로 열린다 */
  useEffect(() => {
    if (autoOpen) start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <button onClick={start} className={label ? 'qd-text-action' : 'btn-primary'}>
        {label ?? '발주 등록'}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} wide title="발주 등록">
        <form action={action}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="has-tip">
          <label className="label" htmlFor={`${uid}-po_no`}>발주번호</label>
          <input id={`${uid}-po_no`} name="po_no" autoComplete="off" placeholder="PO-261125-01"
                 className="input font-mono" />
          <InfoTip label="발주번호">
            비워 두면 채번 규칙이 발주일 기준으로 매깁니다.
          </InfoTip>
        </div>
        <div className="lg:col-span-2">
          <label className="label" htmlFor={`${uid}-item_id`}>품목</label>
          <select id={`${uid}-item_id`} name="item_id" required value={item?.id ?? ''}
                  onChange={(e) => { setItemId(e.target.value); setSupplierId(''); setUom(''); setFactor(''); }}
                  className="input">
            <option value="">선택하십시오</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.code} · {i.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-supplier_id`}>공급자</label>
          <select id={`${uid}-supplier_id`} name="supplier_id" required
                  value={picked} onChange={(e) => setSupplierId(e.target.value)}
                  className="input">
            <option value="">선택하십시오</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}{s.status === 'SUSPENDED' ? ' (정지)' : s.status !== 'APPROVED' ? ' (미승인)' : ''}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-qty`}>수량</label>
          <input id={`${uid}-qty`} name="qty" type="number" step="any" min="0.0001" required
                 value={qtyIn} onChange={(e) => setQtyIn(e.target.value)}
                 className="input tnum" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-order_uom`}>단위</label>
          <input id={`${uid}-order_uom`} name="order_uom" list={`${uid}-uoms`} autoComplete="off"
                 value={uom} placeholder={usage || '단위'} onChange={(e) => setUom(e.target.value)}
                 className="input" />
          <datalist id={`${uid}-uoms`}>
            {[usage, ...Object.keys(known)].filter(Boolean).map((u) => <option key={u} value={u} />)}
          </datalist>
          <input type="hidden" name="usage_uom" value={usage} />
          {!foreign && usage && <p className="mt-1 text-xs text-muted">사용 단위 그대로입니다.</p>}
        </div>
        {foreign && (
          <div>
            <label className="label" htmlFor={`${uid}-factor`}>1 {unit} = ? {usage}</label>
            <input id={`${uid}-factor`} name="factor" type="number" step="any" min="0.000001" required
                   value={factor || known[unit] || ''} onChange={(e) => setFactor(e.target.value)}
                   className="input tnum" />
            {usageQty > 0 && (
              <p className="mt-1 text-xs text-muted">
                사용 단위로 <span className="tnum">{usageQty.toLocaleString('ko-KR', { maximumFractionDigits: 6 })}</span> {usage}
              </p>
            )}
            {/*
              * 입고 창은 품목의 환산으로 센다(receive-form). 품목 구매 단위와 같은 단위를 다른 환산으로 적으면
              * 같은 BOX 를 입고에서 다른 양으로 세어 미입고가 남는다. 막지 않고 알린다 (연결 감사 5-16)
              */}
            {unit === item?.purchase_uom && known[unit] && factor && Number(factor) !== Number(known[unit]) && (
              <p className="mt-1 text-xs text-warn">
                품목의 환산은 1 {unit} = {known[unit]} {usage}입니다. 입고 창은 품목 환산으로 세므로 같은 단위가
                다른 양으로 잡힙니다. 환산이 바뀌었으면 품목 설정에서 먼저 고치십시오.
              </p>
            )}
          </div>
        )}
        <div>
          <label className="label" htmlFor={`${uid}-unit_price`}>
            단가{foreign ? ' (원 / ' : usage ? ` (원 / ${usage})` : ''}
            {foreign && (
              <select aria-label="단가 기준" value={basis} onChange={(e) => setBasis(e.target.value as 'order' | 'usage')}
                      className="bg-transparent font-semibold text-ink">
                <option value="order">{unit}</option>
                <option value="usage">{usage}</option>
              </select>
            )}
            {foreign ? ')' : ''}
          </label>
          <input id={`${uid}-unit_price`} name="unit_price" type="number" step="any" min="0"
                 value={price} onChange={(e) => setPrice(e.target.value)} className="input tnum" />
          <input type="hidden" name="price_basis" value={byOrder ? 'order' : 'usage'} />
          {perUsage != null && (
            <p className="mt-1 text-xs text-muted">
              <span className="tnum">{perUsage.toLocaleString('ko-KR', { maximumFractionDigits: 6 })}</span>원 / {usage}로 적습니다.
            </p>
          )}
          {derived != null && (
            <p className="mt-1 text-xs text-muted">
              비워 두면 총액 ÷ 수량 <span className="tnum">{derived.toLocaleString('ko-KR')}</span>원으로 적습니다.
            </p>
          )}
        </div>
        <div className="has-tip">
          <label className="label" htmlFor={`${uid}-total_amount`}>발주 총액 (원)</label>
          <input id={`${uid}-total_amount`} name="total_amount" type="number" step="any" min="0"
                 value={total} onChange={(e) => setTotal(e.target.value)} className="input tnum" />
          <InfoTip label="발주 총액 (원)">부가세 별도 · 운송비 등을 포함한 견적 금액 그대로</InfoTip>
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-ordered_at`}>발주일</label>
          <input id={`${uid}-ordered_at`} name="ordered_at" type="date" defaultValue={today} required className="input tnum" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-expected_at`}>입고 예정일</label>
          <input id={`${uid}-expected_at`} name="expected_at" type="date" className="input tnum" />
        </div>
      </div>
      <InfoLine className="mt-3">
        사용 단위가 아닌 단위로 적으면 사용 단위로 셈해 입고와 맞춥니다. 입고 등록에서 이 발주를 선택하면 자동으로 입고 완료로 넘어갑니다.
        {presetQty && presetQty > 0 ? ' 수량은 모자란 양으로 채웠습니다.' : ''}
      </InfoLine>
      <Msg state={state} />
      <div className="mt-4 flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">등록</button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
      </div>
        </form>
      </Dialog>
      <Toasts states={[state.ok ? state : undefined]} />
    </>
  );
}

/*
 * 발주 고치기 (사용자 2026-12-18 «우리 발주 수정 기능이 없었나?? … 단가 수정기능이 필요한데 발주 에 대해서»).
 * 수량 · 단가 · 총액 · 입고 예정일 · 구매 발주서 칸을 고친다. 품목 · 공급자 · 발주 단위는 그대로 - 틀렸으면 취소하고
 * 다시 낸다. 단가는 발주 단위(예: 원 / kg)로 적을 수 있다. 셈은 lib/po-edit.ts, 사유는 감사추적에 남는다.
 */
export function EditOrder({ o }: { o: OrderRow }) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(updateOrder, {});
  const { open, setOpen } = useDialog(state);

  const byOrder = !!o.order_uom && Number(o.order_qty) > 0;
  /* 발주 단위 1 = 사용 단위 몇 (발주 때 정한 값) */
  const factor = byOrder ? Number(o.qty) / Number(o.order_qty) : 1;
  const unitOf = (b: 'order' | 'usage') => (b === 'order' && byOrder ? o.order_uom! : o.usage_uom);
  const fmt6 = (n: number) => String(Number(n.toFixed(6)));
  const priceIn = (b: 'order' | 'usage') =>
    o.unit_price == null ? '' : fmt6(Number(o.unit_price) * (b === 'order' && byOrder ? factor : 1));

  const [basis, setBasis] = useState<'order' | 'usage'>(byOrder ? 'order' : 'usage');
  const [qty, setQty] = useState(fmt6(Number(byOrder ? o.order_qty : o.qty)));
  const [price, setPrice] = useState(priceIn(byOrder ? 'order' : 'usage'));
  const [total, setTotal] = useState(o.total_amount == null ? '' : fmt6(Number(o.total_amount)));

  /* 기준을 바꾸면 적힌 단가를 새 기준으로 옮긴다 - 같은 값을 다른 단위로 보는 것뿐이다 */
  const switchBasis = (b: 'order' | 'usage') => {
    if (b === basis) return;
    const p = Number(price);
    if (price !== '' && Number.isFinite(p)) setPrice(fmt6(b === 'order' ? p * factor : p / factor));
    setBasis(b);
  };

  const usageQty = Number(qty) * factor;
  const perUsage = price !== '' && Number(price) >= 0
    ? Number(price) / (basis === 'order' && byOrder ? factor : 1) : null;
  const sum = perUsage != null && usageQty > 0 ? Math.round(perUsage * usageQty) : null;

  return (
    <>
      <button onClick={() => setOpen(true)} className="qd-text-action">고치기</button>
      <Dialog open={open} onClose={() => setOpen(false)} wide title={`발주 고치기 · ${o.po_no}`}
              note={`${o.item_code} · ${o.item_name} · ${o.supplier_name}`}>
        <form action={action}>
          <input type="hidden" name="id" value={o.id} />
          <input type="hidden" name="price_basis" value={basis} />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="label" htmlFor={`${uid}-qty`}>수량 ({unitOf('order')})</label>
              <input id={`${uid}-qty`} name="qty" type="number" step="any" min="0.0001" required
                     value={qty} onChange={(e) => setQty(e.target.value)} className="input tnum" />
              {byOrder && usageQty > 0 && (
                <p className="mt-1 text-xs text-muted">
                  어림 <span className="tnum">{num6(usageQty)}</span> {o.usage_uom} (1 {o.order_uom} = {num6(factor)} {o.usage_uom})
                </p>
              )}
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-unit_price`}>
                단가 (원 /{' '}
                {byOrder ? (
                  <select aria-label="단가 기준" value={basis}
                          onChange={(e) => switchBasis(e.target.value as 'order' | 'usage')}
                          className="bg-transparent font-semibold text-ink">
                    <option value="order">{o.order_uom}</option>
                    <option value="usage">{o.usage_uom}</option>
                  </select>
                ) : o.usage_uom})
              </label>
              <input id={`${uid}-unit_price`} name="unit_price" type="number" step="any" min="0"
                     value={price} onChange={(e) => setPrice(e.target.value)} className="input tnum" />
              {basis === 'order' && byOrder && perUsage != null && (
                <p className="mt-1 text-xs text-muted">
                  <span className="tnum">{num6(perUsage)}</span>원 / {o.usage_uom}로 적습니다.
                </p>
              )}
              {sum != null && (
                <p className="mt-1 text-xs text-muted">단가 x 수량 <span className="tnum">{num6(sum)}</span>원</p>
              )}
            </div>
            <div className="has-tip">
              <label className="label" htmlFor={`${uid}-total_amount`}>발주 총액 (원)</label>
              <input id={`${uid}-total_amount`} name="total_amount" type="number" step="any" min="0"
                     value={total} onChange={(e) => setTotal(e.target.value)} className="input tnum" />
              <InfoTip label="발주 총액 (원)">부가세 별도 · 운송비 등을 포함한 견적 금액. 단가를 비우면 총액 ÷ 수량을 단가로 적습니다.</InfoTip>
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-expected_at`}>입고 예정일</label>
              <input id={`${uid}-expected_at`} name="expected_at" type="date"
                     defaultValue={o.expected_at ? String(o.expected_at).slice(0, 10) : ''} className="input tnum" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-doc_no`}>구매 발주서 번호</label>
              <input id={`${uid}-doc_no`} name="doc_no" autoComplete="off" defaultValue={o.doc_no ?? ''}
                     className="input font-mono" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-doc_on`}>발주서 발주일</label>
              <input id={`${uid}-doc_on`} name="doc_on" type="date" defaultValue={o.doc_on ?? ''} className="input tnum" />
            </div>
            <div className="has-tip">
              <label className="label" htmlFor={`${uid}-doc_amount`}>발주서 금액 (원)</label>
              <input id={`${uid}-doc_amount`} name="doc_amount" type="number" step="any" min="0"
                     defaultValue={o.doc_amount == null ? '' : fmt6(Number(o.doc_amount))} className="input tnum" />
              <InfoTip label="발주서 금액 (원)">
                구매팀이 실제로 낸 발주서의 이 품목 몫 (VAT 별도). 적혀 있으면 입고 단가 · 원가는 기안 단가보다 이 금액 ÷ 수량을 먼저 씁니다.
              </InfoTip>
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-doc_note`}>발주서 메모</label>
              <input id={`${uid}-doc_note`} name="doc_note" autoComplete="off" defaultValue={o.doc_note ?? ''}
                     className="input" />
            </div>
            <div className="sm:col-span-2 lg:col-span-4">
              <label className="label" htmlFor={`${uid}-reason`}>고치는 사유</label>
              <input id={`${uid}-reason`} name="reason" required autoComplete="off"
                     placeholder="예: 견적 단가 다시 받음" className="input" />
            </div>
          </div>
          <InfoLine className="mt-3">
            이 발주로 이미 들어온 로트는 단가가 새 값으로 따라갑니다 (로트에서 따로 고친 단가는 그대로). 품목 · 공급자 · 발주 단위가 틀렸으면 취소하고 다시 내십시오.
          </InfoLine>
          <Msg state={state} />
          <div className="mt-4 flex gap-2">
            <button type="submit" disabled={pending} className="btn-primary">고치기</button>
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
          </div>
        </form>
      </Dialog>
      <Toasts states={[state.ok ? state : undefined]} />
    </>
  );
}

const num6 = (n: number) => n.toLocaleString('ko-KR', { maximumFractionDigits: 6 });

export function CancelOrder({ id, poNo }: { id: string; poNo: string }) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(cancelOrder, {});
  const { open, setOpen } = useDialog(state);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="qd-text-action">취소</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="발주 취소" note={<span className="font-mono">{poNo}</span>}>
        <form action={action}>
          <input type="hidden" name="id" value={id} />
          <label className="label" htmlFor={`${uid}-r`}>취소 사유</label>
          <input id={`${uid}-r`} name="reason" required autoComplete="off" className="input" />
          <Msg state={state} />
          <div className="mt-4 flex gap-2">
            <button type="submit" disabled={pending} className="btn-danger">발주 취소</button>
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

/* 취소한 발주 되돌리기 (0189). 되돌린 뒤에도 다시 취소할 수 있어 확인은 한 번만 묻는다 */
export function RestoreOrder({ id, poNo }: { id: string; poNo: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(restoreOrder, {});
  const { open, setOpen } = useDialog(state);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="qd-text-action">되돌리기</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="취소 되돌리기" note={<span className="font-mono">{poNo}</span>}>
        <form action={action}>
          <input type="hidden" name="id" value={id} />
          <p className="text-sm text-body">이 발주를 다시 «발주중» 으로 돌립니다.</p>
          <Msg state={state} />
          <div className="mt-4 flex gap-2">
            <button type="submit" disabled={pending} className="btn-primary">되돌리기</button>
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

