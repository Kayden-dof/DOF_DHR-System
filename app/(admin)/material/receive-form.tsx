'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, useId } from 'react';
import { useActionState } from '@/components/keep-form';
import type { FormState } from '@/lib/forms';
import { Msg, Warnings } from '@/components/ui';
import { InfoTip, InfoLine } from '@/components/info-tip';
import Toasts from '@/components/toast';
import { Dialog, useDialog } from '@/components/dialog';
import { receiveMaterial } from './actions';

export interface ItemOpt {
  id: string; code: string; name: string; type: string;
  purchase_uom: string; usage_uom: string; conversion: string;
  shelf_life_months: number | null;
  /** 품목의 기본 공급자. 입고 폼의 처음 값 (UI/UX 검수 2026-11-11) */
  default_supplier_id?: string | null;
  /** 거짓이면 로트 없이 쓰는 소모품. 성적서 · 공급자 로트 없이 입고한다 (0144) */
  lot_tracked?: boolean;
}
export interface SupplierOpt { id: string; name: string; status: string }
export interface OrderOpt {
  id: string; po_no: string; item_id: string; supplier_id: string; qty: string;
  unit_price: string | null;
  /** 그 발주로 이미 들어온 양 (사용 단위). 0102 의 po_received */
  received: string;
  /** 발주 단위로 낸 발주 (0170). 무게로 사는 자재면 kg 처럼 사용 단위와 다르다 */
  order_qty?: string | null;
  order_uom?: string | null;
  /** 그 발주로 받은 양 (발주 단위 · 0226 po_received_order) */
  received_order?: string | null;
}

/* ---------------------------------------------------------------------------
   자재 입고 등록 (수입검사지 등록)

   관리자가 책상에서 쓰는 화면이라 키보드 입력을 그대로 둔다.
   성적서 번호는 S02로 필수이며, 로트번호는 채번 규칙이 만든다.
--------------------------------------------------------------------------- */
/** 아직 안 들어온 양 (사용 단위) */
const remain = (o: OrderOpt) => Math.max(Number(o.qty) - Number(o.received ?? 0), 0);
/** 발주 단위로 낸 발주의 남은 양 (발주 단위). 사용 단위로 낸 발주면 null (0226) */
const remainOrder = (o: OrderOpt) =>
  o.order_uom ? Math.max(Number(o.order_qty) - Number(o.received_order ?? 0), 0) : null;
/** 남은 양을 그 발주의 단위로 적는다 - kg 발주는 kg 로 (사용자 2026-12-16) */
const remainLabel = (o: OrderOpt) => {
  const r = remainOrder(o);
  return r == null ? String(remain(o)) : `${Number(r.toFixed(6))} ${o.order_uom}`;
};
/** 아직 다 안 들어온 발주인가. 발주 단위로 낸 발주는 그 단위로 본다 */
const isOpen = (o: OrderOpt) => (remainOrder(o) ?? remain(o)) > 0;

export default function ReceiveForm({ items, suppliers, orders, today, presetPo, label,
  presetItem, existing = false, autoOpen = false, hideButton = false }: {
  items: ItemOpt[]; suppliers: SupplierOpt[]; orders: OrderOpt[]; today: string;
  /*
   * 재고 증감에서 «로트가 없는 품목» 을 고르면 이 폼이 그 품목으로 열린다 (사용자 2026-11-26 «자재 로트가
   * 없는 애들은 재고 증감 못 하는 건가»). 재고 증감은 들어온 로트를 움직이므로, 로트가 없으면 먼저 여기서 세운다.
   *   presetItem  처음 고를 품목
   *   existing    기존 보유분 - 성적서 · 공급자 로트를 «미확인 (합격 라벨 기준)» 으로 채워 둔다 (고칠 수 있다)
   *   autoOpen    붙는 순간 연다 · hideButton 여는 단추를 그리지 않는다
   */
  presetItem?: string;
  existing?: boolean;
  autoOpen?: boolean;
  hideButton?: boolean;
  /**
   * 발주 줄에서 열 때 그 발주. 열릴 때마다 이 값으로 되돌린다.
   *
   * 폼을 하나 더 만들지 않는다 - 두 화면이 각자 입고 폼을 그리면 칸이 조금씩
   * 갈라지고, 한쪽만 고치는 일이 생긴다 (§10).
   */
  presetPo?: string;
  /** 단추 글씨. 발주 줄에서는 짧게 */
  label?: string;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(receiveMaterial, {});
  const { open, setOpen } = useDialog(state);
  const [itemId, setItemId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [qty, setQty] = useState('');
  const [price, setPrice] = useState('');
  const [poId, setPoId] = useState('');
  /* 받은 양 (발주 단위). 무게로 산 발주만 (0226) */
  const [orderQty, setOrderQty] = useState('');

  const pool = useMemo(() => items.filter((i) => i.type !== 'FIN'), [items]);
  /* 고르지 않으면 비워 둔다 - 첫 줄이 말없이 들어가지 않게 (전수 감사 U-05). 후보가 하나면 골라 두고 그렇다고 적는다 */
  const item = pool.find((i) => i.id === itemId) ?? (pool.length === 1 ? pool[0] : undefined);
  /* 로트 없이 쓰는 소모품 - 성적서 · 공급자 로트가 필수가 아니다 (0144) */
  const loose = item?.lot_tracked === false;
  const conv = Number(item?.conversion ?? 1);
  const usageQty = Number(qty || 0) * conv;
  const isRaw = item?.type === 'RAW';
  const poPool = orders.filter((o) => !itemId || o.item_id === itemId);
  const po = orders.find((o) => o.id === poId);
  /*
   * 처음 놓이는 공급자 (UI/UX 검수 2026-11-11). 사람이 고른 것 → 연결한 발주 →
   * 품목의 기본 공급자 → 승인된 첫 공급자. 전에는 목록 첫 줄이었고 그것이
   * 정지된 공급자였다.
   */
  const approved = suppliers.filter((s) => s.status === 'APPROVED');
  const pickedSupplier = supplierId
    || po?.supplier_id
    || item?.default_supplier_id
    || (approved.length === 1 ? approved[0].id : '');
  const onlySupplier = !supplierId && !po && !item?.default_supplier_id && approved.length === 1;

  /*
   * 발주를 고르면 그 발주의 값으로 채운다.
   *
   * 전에는 고르기만 하고 아무것도 안 채웠다. 공급자 · 수량 · 단가가 발주에
   * 이미 있는데 다시 쳐야 했고, 다시 치는 자리마다 발주와 어긋날 수 있었다.
   *
   * 채우고 나서도 잠그지 않는다. 실제로 온 것이 발주와 다를 수 있고, 그때
   * 적어야 하는 것은 **실제로 온 것**이다. 다르면 아래에서 짚는다.
   */
  const takePo = (id: string) => {
    setPoId(id);
    const o = orders.find((x) => x.id === id);
    if (!o) return;
    const it = pool.find((x) => x.id === o.item_id);
    setItemId(o.item_id);
    setSupplierId(o.supplier_id);
    /* 남은 양은 사용 단위다. 폼이 받는 것은 구매 단위이므로 되돌려 넣는다 */
    /*
     * 발주 단위로 낸 발주(예: kg)는 1 kg 이 몇 장인지 로트마다 달라, 장 수를 미리 채우지 않는다 - 센 장 수를 적는다.
     * 받은 양은 남은 발주 단위로 채우고, 단가는 비워 두면 DB 가 발주 금액 ÷ 발주 kg x 받은 kg ÷ 장 수로 셈한다
     * (0226 · 사용자 2026-12-16 «5Kg 발주 했고 5Kg 들어왔는데 장수가 63장»)
     */
    const ro = remainOrder(o);
    if (ro != null) {
      setOrderQty(ro > 0 ? String(Number(ro.toFixed(6))) : '');
      setQty('');
      setPrice('');
      return;
    }
    setOrderQty('');
    const left = remain(o) / Number(it?.conversion ?? 1);
    setQty(left > 0 ? String(Number(left.toFixed(6))) : '');
    setPrice(o.unit_price ? String(Number(o.unit_price)) : '');
  };

  /*
   * 품목을 고르면 그 품목의 열린 발주가 하나뿐일 때 그 발주를 미리 고른다 (연결 감사 5-4). 발주에 잇지 않은 입고는
   * 발주를 «발주중» 으로 남겨 재고와 발주중에 두 번 잡힌다. 여럿이면 고르지 않고 아래에서 알린다.
   * 기존 보유분(existing)은 발주로 들어온 것이 아니라 잇지 않는다.
   */
  const pickItem = (id: string) => {
    setItemId(id); setSupplierId(''); setPoId(''); setOrderQty('');
    if (existing) return;
    const open = orders.filter((o) => o.item_id === id && isOpen(o));
    if (open.length === 1) takePo(open[0].id);
  };

  /* 발주 줄에서 열면 늘 그 발주로, 재고 증감에서 열면 그 품목으로 시작한다 */
  const start = () => {
    if (presetPo) takePo(presetPo);
    else if (presetItem) pickItem(presetItem);
    setOpen(true);
  };

  useEffect(() => {
    if (autoOpen) start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------------------------------------------------------------
     적은 것이 발주와 다른가

     ── 단위 뒤에 조사를 붙이지 않는다 ──────────────────────────────────
     `usage_uom` 은 제조소가 설정에서 정한다 (§2.0). 받침이 있을지 없을지
     코드는 모른다 - `장은` 이 맞고 `EA은` 은 틀리다. 그래서 숫자와 단위
     뒤는 `입니다` 나 문장 끝으로 받고 조사를 얹지 않는다.

     띄어쓰기도 같은 이유로 붙인다. `2 만` 이라고 띄우니 **2만(20,000)**
     으로 읽혔다 (사용자 지적 2026-09-08).

     ── 모자란 것은 경고가 아니다 ───────────────────────────────────────
     처음에는 넷을 다 "확인하고 진행하십시오" 아래 두었다. 그런데 발주보다
     적게 들어오는 것은 **이 화면이 지원하는 정상 경로**다 - 나눠 들어오는
     발주를 다루려고 0102 를 만들었는데, 그것을 쓸 때마다 경고가 뜨면 경고가
     경고가 아니게 된다.

     모자란 것은 조용한 안내로 내리고, 확인이 필요한 넷만 경고로 둔다.
  --------------------------------------------------------------------- */
  const left = po ? remain(po) : 0;
  const uom = item?.usage_uom ?? '';
  /* 무게로 산 발주 (발주 단위 ≠ 사용 단위). 남은 양 · 모자람은 발주 단위로 본다 (0226) */
  const weighed = !!po?.order_uom;
  const leftOrder = po ? remainOrder(po) : null;
  const short = po && (weighed
    ? orderQty && leftOrder != null && Number(orderQty) < leftOrder - 1e-9
    : qty && usageQty < left - 1e-9);   // 나눠 들어온다
  const num = (n: number) => Number(n.toFixed(6)).toLocaleString();

  const gaps: { kind: string; detail: string }[] = [];
  if (po) {
    if (supplierId && supplierId !== po.supplier_id) {
      const want = suppliers.find((s) => s.id === po.supplier_id)?.name ?? '(알 수 없음)';
      const got = suppliers.find((s) => s.id === supplierId)?.name ?? '(알 수 없음)';
      gaps.push({ kind: '공급자',
        detail: `발주에 적힌 곳은 ${want}입니다. 지금 고른 곳은 ${got}입니다.` });
    }
    if (itemId && itemId !== po.item_id) {
      const want = items.find((i) => i.id === po.item_id);
      gaps.push({ kind: '품목',
        detail: `발주에 적힌 품목은 ${want?.code} ${want?.name}입니다.` });
    }
    if (qty && !weighed && usageQty > left + 1e-9) {
      gaps.push({ kind: '수량',
        detail: `남은 발주 ${num(left)}${uom}보다 ${num(usageQty - left)}${uom} 많습니다.` });
    }
    if (price && !weighed && po.unit_price && Math.abs(Number(price) - Number(po.unit_price)) > 1e-9) {
      gaps.push({ kind: '단가',
        detail: `발주에 적힌 단가는 ${Number(po.unit_price).toLocaleString()}입니다.` });
    }
  }

  return (
    <>
      {!hideButton && (
        <button onClick={start} className={label ? 'qd-text-action' : 'btn-primary'}>
          {label ?? '자재 입고 등록'}
        </button>
      )}
      {/*
        * 입고 뒤 라벨 인쇄로 가는 길 (UI/UX 검수 2026-11-11). 팝업은 성공하면 닫히므로
        * 결과 문구는 오른쪽 위에 띄우고, 방금 들어온 로트의 라벨 단추를 옆에 둔다.
        * 여는 것은 미리보기이고 인쇄 회차는 그 화면의 인쇄 단추가 남긴다.
        */}
      {state.ok && state.href && (
        <Link href={state.href} className={label ? 'qd-text-action' : 'btn-ghost'}>라벨 인쇄</Link>
      )}
      <Toasts states={[state]} />
      <Dialog open={open} onClose={() => setOpen(false)} wide title="자재 입고 등록">
        <form action={action}>
      <h3 className="text-sm font-semibold text-ink">자재 입고</h3>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="lg:col-span-2">
          <label className="label" htmlFor={`${uid}-item_id`}>품목</label>
          <select id={`${uid}-item_id`} name="item_id" required value={item?.id ?? ''}
                  onChange={(e) => pickItem(e.target.value)} className="input">
            {pool.length !== 1 && <option value="">선택하십시오</option>}
            {pool.map((i) => (
              <option key={i.id} value={i.id}>{i.code} · {i.name}</option>
            ))}
          </select>
          {pool.length === 1 && <p className="mt-1 text-xs text-muted">고를 품목이 하나라 골라 두었습니다</p>}
        </div>

        <div>
          <label className="label" htmlFor={`${uid}-supplier_id`}>공급자</label>
          <select id={`${uid}-supplier_id`} name="supplier_id" required
                  value={pickedSupplier}
                  onChange={(e) => setSupplierId(e.target.value)} className="input">
            {!pickedSupplier && <option value="">선택하십시오</option>}
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}{s.status === 'SUSPENDED' ? ' (정지)' : s.status !== 'APPROVED' ? ' (미승인)' : ''}
              </option>
            ))}
          </select>
          {onlySupplier && <p className="mt-1 text-xs text-muted">승인된 공급자가 하나라 골라 두었습니다</p>}
        </div>

        <div>
          <label className="label" htmlFor={`${uid}-purchase_order_id`}>연결할 발주</label>
          <select id={`${uid}-purchase_order_id`} name="purchase_order_id" value={poId}
                  onChange={(e) => takePo(e.target.value)} className="input">
            <option value="">연결 안 함</option>
            {poPool.map((o) => (
              <option key={o.id} value={o.id}>
                {o.po_no} · 남은 {remainLabel(o)}
                {Number(o.received ?? 0) > 0
                  ? ` (발주 ${o.order_uom ? `${num(Number(o.order_qty))} ${o.order_uom}` : num(Number(o.qty))})` : ''}
              </option>
            ))}
          </select>
          {!po && !existing && item && (() => {
            const n = orders.filter((o) => o.item_id === item.id && isOpen(o)).length;
            return n > 0 ? (
              <p className="mt-1 text-xs text-warn">
                이 품목에 열린 발주가 {n}건 있습니다. 발주로 들어온 것이면 고르십시오 - 고르지 않으면 그 발주가
                계속 «발주중» 으로 남아 재고와 두 번 잡힙니다.
              </p>
            ) : null;
          })()}
          {po && Number(po.received ?? 0) > 0 && (
            <p className="mt-1 text-xs text-muted">
              이미 <b className="tnum text-ink">{num(Number(po.received))}</b> 들어왔습니다.
              나눠 들어오는 발주입니다.
            </p>
          )}
        </div>

        {/*
          * 라벨을 먼저 붙인 로트 (사용자 지시 2026-11-09 «라벨에 맞춰»).
          * 종이 기록서와 실물 라벨이 이미 사내 번호를 쓰고 있으면 DHR 이 그 번호를
          * 따라야 한다. 비우면 지금처럼 채번 규칙이 만든다.
          */}
        <div className="has-tip">
          <label className="label" htmlFor={`${uid}-lot_no`}>사내 로트번호 (선택)</label>
          <input id={`${uid}-lot_no`} name="lot_no" autoComplete="off" placeholder="R261029-01"
                 className="input font-mono" />
          <InfoTip label="사내 로트번호 (선택)">
            라벨에 이미 붙인 번호가 있을 때만 적습니다. 비우면 채번 규칙이 만듭니다.
          </InfoTip>
        </div>
        {/*
          * 로트 없이 쓰는 소모품 (0144 · 사용자 2026-11-20 «타이벡 파우치같은건 로트 번호가 없는걸»).
          * 공급자 로트 · 성적서가 없으니 비워서 입고한다. 사내 로트번호는 채번 규칙이 붙인다.
          */}
        <div>
          <label className="label" htmlFor={`${uid}-supplier_lot_no`}>공급자 로트번호</label>
          <input key={`sl-${loose}`} id={`${uid}-supplier_lot_no`} name="supplier_lot_no" required={!loose}
                 defaultValue={existing && !loose ? '미확인 (합격 라벨 기준)' : undefined}
                 autoComplete="off" className="input font-mono" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-coa_no`}>성적서 번호</label>
          <input key={`cn-${loose}`} id={`${uid}-coa_no`} name="coa_no" required={!loose} autoComplete="off"
                 defaultValue={existing && !loose ? '성적서 미확인 (합격 라벨 기준)' : undefined}
                 placeholder="COA-..." className="input font-mono" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-coa_date`}>성적서 일자</label>
          <input key={`cd-${loose}`} id={`${uid}-coa_date`} name="coa_date" type="date" required={!loose}
                 defaultValue={loose ? '' : today} className="input tnum" />
        </div>
        {loose && (
          <InfoLine>
            로트 없이 쓰는 소모품입니다. 공급자 로트번호 · 성적서가 없으면 비워 두고 입고합니다.
            공정을 마감할 때 제품표준서 소요량만큼 이 재고에서 자동으로 차감됩니다.
          </InfoLine>
        )}
        <div>
          <label className="label" htmlFor={`${uid}-qc_passed_on`}>합격판정일자 (필수)</label>
          <input id={`${uid}-qc_passed_on`} name="qc_passed_on" type="date" required
                 defaultValue={today} className="input tnum" />
          <p className="mt-1 text-xs text-muted">
            서면 합격 판정 서류의 날짜입니다. <b className="text-ink">로트번호가 이 날짜로
            만들어집니다.</b>
          </p>
        </div>

        <div>
          <label className="label" htmlFor={`${uid}-received_at`}>입고일</label>
          <input id={`${uid}-received_at`} name="received_at" type="date" required defaultValue={today} className="input tnum" />
        </div>

        <div>
          <label className="label" htmlFor={`${uid}-purchase_qty`}>입고 수량 ({item?.purchase_uom})</label>
          <input id={`${uid}-purchase_qty`} name="purchase_qty" type="number" step="any" min="0.0001" required
                 value={qty} onChange={(e) => setQty(e.target.value)} className="input tnum" />
        </div>
        {weighed && po && (
          <div className="has-tip">
            <label className="label" htmlFor={`${uid}-order_qty`}>받은 양 ({po.order_uom})</label>
            <input id={`${uid}-order_qty`} name="order_qty" type="number" step="any" min="0.0001" required
                   value={orderQty} onChange={(e) => setOrderQty(e.target.value)} className="input tnum" />
            <InfoTip label="받은 양">
              발주를 {po.order_uom} 로 냈으므로 받은 양도 {po.order_uom} 로 적습니다. 발주는 이 값으로 입고 완료가 됩니다.
              입고 수량에는 실제로 센 {item?.usage_uom} 수를 적습니다.
            </InfoTip>
          </div>
        )}
        <div>
          <label className="label">재고 반영 ({item?.usage_uom})</label>
          <div className="readout tnum justify-end font-semibold">
            {qty ? usageQty.toLocaleString() : ''}
          </div>
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-unit_price`}>단가 ({item?.usage_uom}당)</label>
          <input id={`${uid}-unit_price`} name="unit_price" type="number" step="any" min="0"
                 value={price} onChange={(e) => setPrice(e.target.value)} className="input tnum"
                 placeholder={weighed ? '비우면 발주 금액으로 셈' : undefined} />
          {weighed && po?.unit_price && po.order_qty && orderQty && usageQty > 0 && !price && (
            <p className="mt-1 text-xs text-muted">
              발주 금액 ÷ {num(Number(po.order_qty))} {po.order_uom} x {orderQty} {po.order_uom} ÷ {num(usageQty)} {uom} ={' '}
              <b className="tnum text-ink">
                {Math.round(Number(po.unit_price) * Number(po.qty) / Number(po.order_qty) * Number(orderQty) / usageQty).toLocaleString()}
              </b>
            </p>
          )}
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-expiry_date`}>유효기한</label>
          <input id={`${uid}-expiry_date`} name="expiry_date" type="date" className="input tnum" />
        </div>

        <div>
          <label className="label" htmlFor={`${uid}-location`}>보관 위치</label>
          <input id={`${uid}-location`} name="location" autoComplete="off" className="input" />
        </div>
        {isRaw && (
          <div className="has-tip">
            <label className="label" htmlFor={`${uid}-thickness_band`}>두께 구간</label>
            <input id={`${uid}-thickness_band`} name="thickness_band" placeholder="0510" autoComplete="off"
                   className="input font-mono" />
            <InfoTip label="두께 구간">0.5~1.0mm 는 0510</InfoTip>
          </div>
        )}
      </div>

      {conv !== 1 && (
        <p className="mt-3 rounded-md bg-info-bg px-3 py-2 text-xs leading-relaxed text-ink">
          {item?.purchase_uom} 1개는 {item?.usage_uom} {conv}입니다.
          입고 수량을 사용 단위로 바꿔 재고에 넣습니다.
        </p>
      )}
      {isRaw && (
        <p className="mt-2 rounded-md bg-brand-soft px-3 py-2 text-xs leading-relaxed text-ink">
          원재료입니다. 여기서 넣은 <b>두께 구간</b>이 배치를 거쳐 제품 로트로 상속됩니다.
          한 배치는 하나의 구간이므로 그 배치에서 나올 수 있는 형명이 좁혀집니다.
        </p>
      )}

      {/*
        * 나눠 들어오는 것은 정상이므로 조용히 알리기만 한다. 무엇이 남고
        * 그 뒤에 무슨 일이 되는지가 이 줄이 할 말의 전부다.
        */}
      {short && (
        <p className="mt-3 rounded-md bg-info-bg px-3 py-2 text-xs leading-relaxed text-ink">
          {weighed && leftOrder != null ? (
            <>
              남은 발주 {num(leftOrder)} {po?.order_uom} 가운데 {orderQty} {po?.order_uom}입니다.
              발주는 <b>발주중</b>으로 남고, 다음 입고에 {num(leftOrder - Number(orderQty))} {po?.order_uom} 붙일 수 있습니다.
            </>
          ) : (
            <>
              남은 발주 {num(left)}{uom} 가운데 {num(usageQty)}{uom}입니다.
              발주는 <b>발주중</b>으로 남고, 다음 입고에 {num(left - usageQty)}{uom} 붙일 수 있습니다.
            </>
          )}
        </p>
      )}

      {/*
        * 발주와 다른 자리를 짚는다. 막지 않는다 - 실제로 온 것을 적는 자리이고,
        * 판정은 사람이 한다 (§1 · §2).
        */}
      {gaps.length > 0 && <div className="mt-3"><Warnings items={gaps} /></div>}

      <Msg state={state} />

      <div className="mt-4 flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? '등록 중' : '입고 등록'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn-ghost">닫기</button>
      </div>
        </form>
      </Dialog>
    </>
  );
}
