/* ---------------------------------------------------------------------------
   발주 고치기 (사용자 2026-12-18 «우리 발주 수정 기능이 없었나?? 그리고 단가가 1g 당 단가로 들어가는거 같은데
   어찌댔건.. 단가 수정기능이 필요한데 발주 에 대해서»)

   전에는 발주를 등록하면 고칠 자리가 없었다 (취소 · 되돌리기뿐). 단가는 사용 단위(g · 장) 당 값으로만 받아,
   kg 으로 사는 자재도 «원 / g» 으로 적어야 했다.

   여기서 고치는 것 - 수량(발주 단위) · 단가 · 총액 · 입고 예정일 · 구매 발주서 4칸(0195).
   여기서 손대지 않는 것 - 발주번호 · 품목 · 공급자 · 발주일 · 발주 단위와 그 환산. 그것이 틀렸으면 취소하고 다시 낸다.

   단가는 발주 단위(예: 원 / kg)로도 적을 수 있다. DB 의 unit_price 는 지금처럼 사용 단위 당 값이다 - 원가 · 입고 창 ·
   경영이 모두 그 값을 읽는다. 발주 단위로 적으면 «발주 수량 ÷ 사용 단위 수량» 으로 나눠 넣는다.

   DB 는 이미 따라온다 - 단가 · 총액 · 발주서 금액 · 수량이 바뀌면 이은 입고 로트 가운데 사람이 따로 고치지 않은
   로트의 단가가 새 값으로 (0205 · 0226 trg_po_lot_price), 수량이 바뀌면 발주 상태를 다시 센다 (0226 trg_po_resync).
   왜 고쳤는지는 감사추적에 남는다 (app.change_reason).
--------------------------------------------------------------------------- */

export type PriceBasis = 'order' | 'usage';

export interface PoNow {
  /** 사용 단위 수량 */
  qty: number;
  /** 발주 단위 수량 · 사용 단위로 낸 발주면 null (0170) */
  order_qty: number | null;
}

export interface PoEditIn {
  /** 적은 수량. 발주 단위로 낸 발주면 발주 단위, 아니면 사용 단위 */
  qty: number;
  /** 적은 단가 · 비면 null */
  price: number | null;
  /** 단가를 무엇 당으로 적었나. 사용 단위로 낸 발주면 늘 usage */
  basis: PriceBasis;
  total: number | null;
}

export interface PoEditOut {
  qty: number;
  order_qty: number | null;
  /** 사용 단위 당 단가 */
  unit_price: number | null;
  total_amount: number | null;
}

/**
 * 적은 값을 DB 칸으로 옮긴다. 발주 단위의 환산(사용 단위 ÷ 발주 단위)은 발주 때 정한 것을 그대로 쓴다.
 * 단가를 비우고 총액만 적으면 총액 ÷ 사용 단위 수량 (발주 등록과 같은 규칙).
 */
export function poEditValues(now: PoNow, input: PoEditIn): PoEditOut {
  if (!(input.qty > 0)) throw new Error('수량은 0 보다 크게 적으십시오');
  if (input.price != null && input.price < 0) throw new Error('단가는 0 이상으로 적으십시오');
  if (input.total != null && input.total < 0) throw new Error('총액은 0 이상으로 적으십시오');

  const byOrder = now.order_qty != null && now.order_qty > 0;
  /* 발주 단위 1 = 사용 단위 몇 (발주 때 정한 값) */
  const factor = byOrder ? now.qty / (now.order_qty as number) : 1;
  const qty = Number((input.qty * factor).toFixed(6));
  const orderQty = byOrder ? input.qty : null;

  let unit: number | null = null;
  if (input.price != null) {
    unit = byOrder && input.basis === 'order' ? input.price / factor : input.price;
  } else if (input.total != null && qty > 0) {
    unit = input.total / qty;
  }
  return {
    qty,
    order_qty: orderQty,
    unit_price: unit == null ? null : Number(unit.toFixed(6)),
    total_amount: input.total,
  };
}

/**
 * 발주 한 줄을 고친다. 취소한 발주는 고치지 않는다 (되돌린 뒤 고친다). 바뀐 칸이 없으면 0행 -
 * «했습니다» 라고 하지 않는다 (전수 감사 F-07). 인자: id, qty, order_qty, unit_price, total_amount, expected_at,
 * doc_no, doc_on, doc_amount, doc_note.
 */
export const PO_EDIT_SQL =
  `update purchase_order
      set qty = $2, order_qty = $3, unit_price = $4, total_amount = $5, expected_at = $6::date,
          doc_no = $7, doc_on = $8::date, doc_amount = $9, doc_note = $10
    where id = $1 and status <> 'CANCELLED'
      and (qty, order_qty, unit_price, total_amount, expected_at, doc_no, doc_on, doc_amount, doc_note)
          is distinct from ($2::numeric, $3::numeric, $4::numeric, $5::numeric, $6::date,
                            $7::text, $8::date, $9::numeric, $10::text)
   returning po_no, status`;
