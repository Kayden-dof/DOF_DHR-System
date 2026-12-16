// =============================================================================
// 91_po_order_unit.mjs - 무게로 사는 자재: kg 으로 받고 kg 으로 마감 (0226)
// 근거: 사용자 2026-12-16 «이부분 발주가 125장이 아니고 Kg 단위여야 할거 같음. 5Kg 발주 했고 5Kg 들어왔는데
//       장수가 63장인거임»
// =============================================================================

import { masterData as master } from '../fixtures.mjs';
import { RECEIVE_ORDERS_SQL } from '../../lib/purchase-forms-db.ts';

/* 5 kg 발주 · 사용 단위 어림 125장 (1 kg = 25장) · 총액 1,250,000원 → po_price 10,000원/장 */
async function kgOrder(t, m, { kg = 5, sheets = 125, total = 1250000, uom = 'kg' } = {}) {
  return t.val(
    `insert into purchase_order (po_no, item_id, supplier_id, qty, total_amount, order_qty, order_uom,
       ordered_at, ordered_by)
     values ($1, $2, $3, $4, $5, $6, $7, current_date, $8) returning id`,
    [`PO-KG-${Math.random().toString(36).slice(2, 9)}`, m.raw, m.supplier, sheets, total,
     uom ? kg : null, uom, m.admin]);
}

async function lot(t, m, po, { sheets, kg = null, price = null }) {
  const no = await t.val(`select next_number('MATERIAL_LOT')`);
  return t.val(
    `insert into material_lot (item_id, lot_no, supplier_id, supplier_lot_no, coa_no, coa_date, received_at,
       registered_by, qty_received, qty_available, unit_price, thickness_band, purchase_order_id, order_qty)
     values ($1, $2, $3, 'SL-KG', 'COA-KG', current_date, now(), $4, $5, $5, $6, '0510', $7, $8) returning id`,
    [m.raw, no, m.supplier, m.admin, sheets, price, po, kg]);
}

const poOf = (t, po) => t.one(
  `select status, po_received(id)::float8 as sheets, po_received_order(id)::float8 as kg from purchase_order where id = $1`, [po]);
const priceOf = (t, l) => t.val(`select unit_price::float8 from material_lot where id = $1`, [l]);

export default [

{
  id: 'KG-01', expect: '통과',
  name: '5 kg 발주에 5 kg = 63장이 들어오면 입고 완료 · 장당 단가는 총액 ÷ 63장 · 남은 62장을 «오는 중» 으로 세지 않는다',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    const po = await kgOrder(t, m);
    const l = await lot(t, m, po, { sheets: 63, kg: 5 });
    const s = await poOf(t, po);
    t.eq(s.status, 'RECEIVED', '발주 상태');
    t.eq(s.kg, 5, '받은 kg');
    t.eq(s.sheets, 63, '받은 장');
    t.eq(Math.round(await priceOf(t, l)), Math.round(1250000 / 63), '장당 단가');
    const open = await t.val(`select count(*)::int from (${RECEIVE_ORDERS_SQL}) o where o.id = $1`, [po]);
    t.eq(open, 0, '입고 창 발주 목록에서 빠짐');
  },
},

{
  id: 'KG-02', expect: '통과',
  name: '2 kg 만 오면 발주중 · 남은 3 kg · 단가는 받은 kg 몫 (2 kg ÷ 5 kg x 총액 ÷ 장 수) · 사람이 적은 단가는 그대로',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    const po = await kgOrder(t, m);
    const l = await lot(t, m, po, { sheets: 26, kg: 2 });
    const s = await poOf(t, po);
    t.eq(s.status, 'ORDERED', '발주 상태');
    t.eq(s.kg, 2, '받은 kg');
    t.eq(Math.round(await priceOf(t, l)), Math.round(1250000 * 2 / 5 / 26), '장당 단가');
    const own = await lot(t, m, po, { sheets: 40, kg: 3, price: 7777 });
    t.eq(await priceOf(t, own), 7777, '적은 단가');
    t.eq((await poOf(t, po)).status, 'RECEIVED', '3 kg 더 와서 마감');
  },
},

{
  id: 'KG-03', expect: '통과',
  name: '정정: 장으로 낸 발주를 kg 으로 고치고 로트에 받은 kg 을 적으면 마감되고 단가도 다시 셈한다 (PO-260923-01 꼴)',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    const po = await kgOrder(t, m, { uom: null });
    const l = await lot(t, m, po, { sheets: 63, price: 10000 });   // 입고 창이 채운 발주 단가 (1,250,000 ÷ 125)
    t.eq((await poOf(t, po)).status, 'ORDERED', '장으로는 63 / 125');
    t.eq((await poOf(t, po)).kg, null, '사용 단위 발주는 kg 이 없음');
    await t.rows(`update purchase_order set order_qty = 5, order_uom = 'kg' where id = $1`, [po]);
    const mid = await poOf(t, po);
    t.eq(mid.status, 'ORDERED', 'kg 모르는 로트는 발주 환산으로 2.52 kg');
    t.eq(Math.round(mid.kg * 100), 252, '어림 kg');
    await t.rows(`update material_lot set order_qty = 5 where id = $1`, [l]);
    t.eq((await poOf(t, po)).status, 'RECEIVED', '마감');
    t.eq(Math.round(await priceOf(t, l)), Math.round(1250000 / 63), '장당 단가 다시 셈');
  },
},

{
  id: 'KG-04', expect: '통과',
  name: '사용 단위로 낸 발주는 전과 같다 (장 누계로 마감) · 받은 양 0 이하는 거부',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    const po = await kgOrder(t, m, { uom: null, sheets: 20 });
    await lot(t, m, po, { sheets: 20 });
    t.eq((await poOf(t, po)).status, 'RECEIVED', '20 / 20 장');
    await t.rejects(() => lot(t, m, po, { sheets: 1, kg: 0 }), { code: '23514' });
  },
},

];
