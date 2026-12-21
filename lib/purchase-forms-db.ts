/* ---------------------------------------------------------------------------
   발주 · 입고 창이 쓰는 자료 (구역 개요 · 2026-11-30). 서버만 부른다.

   자재 › 발주 탭과 자재 › 개요가 같은 창(NewOrder · ReceiveForm)을 연다. 두 화면이 같은 자료를 같은 질의로 읽는다 -
   질의는 발주 탭에 있던 그대로다.
--------------------------------------------------------------------------- */
import type { Db } from './db';
import type { ItemOpt, SupplierOpt } from '@/app/(admin)/material/orders/order-forms';
import type { ItemOpt as ReceiveItemOpt, OrderOpt } from '@/app/(admin)/material/receive-form';

export interface PurchaseForms {
  items: ItemOpt[]; suppliers: SupplierOpt[]; receiveItems: ReceiveItemOpt[]; receiveOrders: OrderOpt[]; today: string;
}

/**
 * 입고 창이 고르는 발주 (발주중 · 부분 입고 포함). 입고 창을 여는 화면 모두가 이 질의 하나를 쓴다
 * (발주 탭 · 자재 개요 · 자재 로트 · 재고 증감 - 0195 검토). 단가는 발주의 쓰는 개당 값이다 - 발주서 금액이
 * 있으면 그것 (po_price). 입고 창은 이 값으로 단가를 채우고 «발주와 다름» 을 알린다.
 */
export const RECEIVE_ORDERS_SQL =
  `select id, po_no, item_id, supplier_id, qty, po_price(id) as unit_price,
          po_received(id) as received,
          order_qty, order_uom, po_received_order(id) as received_order   -- 0226
     from purchase_order where status = 'ORDERED' order by ordered_at desc`;

/**
 * 입고 창이 고르는 품목 (발주 탭 · 자재 개요 · 자재 로트가 함께 쓴다). 원액은 만드는 것이라 뺀다.
 * 쓰지 않음으로 내린 품목도 열린 발주가 있으면 낸다 - 없으면 그 발주를 입고 창에서 열 때 품목이 목록 첫 줄로
 * 바뀌어 다른 품목으로 입고되었다 (0203 · 연결 감사 5-1). 로트 없이 쓰는 소모품 · 기본 공급자도 함께 읽는다 (5-15).
 */
export const RECEIVE_ITEMS_SQL =
  `select id, code, name, type::text as type, purchase_uom, usage_uom, conversion,
          shelf_life_months, default_supplier_id, lot_tracked
     from item
    where type <> 'SOLUTION'
      and (is_active or exists (select 1 from purchase_order po where po.item_id = item.id and po.status = 'ORDERED'))
    order by type, code`;

export async function loadPurchaseForms(db: Db): Promise<PurchaseForms> {
  return {
    /*
     * 발주할 수 있는 품목. 완제품과 원액은 사 오는 것이 아니다 - 완제품은
     * 재단에서, 원액은 원료로 만든다 (재고 증감 화면의 원액 제조).
     */
    items: await db.rows<ItemOpt>(
      `select id, code, name, usage_uom, type::text as type, default_supplier_id,
              purchase_uom, conversion, alt_uom, alt_ratio
         from item
        where is_active and type not in ('FIN', 'SOLUTION') order by type, code`),
    suppliers: await db.rows<SupplierOpt>(
      /* 승인된 공급자가 먼저 (UI/UX 검수 2026-11-11). 전에는 status desc 라
       * SUSPENDED · PENDING 이 맨 위에 와서 기본값으로 골라졌다 */
      `select id, name, status from supplier order by (status = 'APPROVED') desc, name`),
    /*
     * 입고 폼이 쓰는 품목 정보는 발주 폼이 쓰는 것과 다르다 - 구매 단위와
     * 환산율이 필요하다. 폼을 복제하지 않는 대신 자료를 한 벌 더 읽는다.
     *
     * 원액은 뺀다. 입고하지 않고 만드는 것이라, 고를 수 없는 것은 보이지
     * 않는다 (자재 로트 화면의 입고 등록과 같다).
     */
    receiveItems: await db.rows<ReceiveItemOpt>(RECEIVE_ITEMS_SQL),
    receiveOrders: await db.rows<OrderOpt>(RECEIVE_ORDERS_SQL),
    today: (await db.val<string>(`select to_char(timezone('Asia/Seoul', now()),'YYYY-MM-DD')`)) ?? '',
  };
}
