// =============================================================================
// 95_po_edit.mjs - 발주 고치기 (수량 · 단가 · 총액 · 입고 예정일 · 발주서 칸)
// 근거: 사용자 2026-12-18 «우리 발주 수정 기능이 없었나?? 그리고 단가가 1g 당 단가로 들어가는거 같은데
//       어찌댔건.. 단가 수정기능이 필요한데 발주 에 대해서»
// 셈은 lib/po-edit.ts, 로트 단가 · 상태가 따라오는 것은 DB 트리거 (0205 · 0226)
// =============================================================================

import { masterData as master } from '../fixtures.mjs';
import { poEditValues, PO_EDIT_SQL } from '../../lib/po-edit.ts';

async function order(t, m, { qty = 125, orderQty = 5, uom = 'kg', price = null, total = 1250000 } = {}) {
  return t.val(
    `insert into purchase_order (po_no, item_id, supplier_id, qty, unit_price, total_amount, order_qty, order_uom,
       ordered_at, ordered_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, current_date, $9) returning id`,
    [`PO-ED-${Math.random().toString(36).slice(2, 9)}`, m.raw, m.supplier, qty, price, total,
     uom ? orderQty : null, uom, m.admin]);
}

async function lot(t, m, po, { sheets, kg = null, price = null }) {
  const no = await t.val(`select next_number('MATERIAL_LOT')`);
  return t.val(
    `insert into material_lot (item_id, lot_no, supplier_id, supplier_lot_no, coa_no, coa_date, received_at,
       registered_by, qty_received, qty_available, unit_price, thickness_band, purchase_order_id, order_qty)
     values ($1, $2, $3, 'SL-ED', 'COA-ED', current_date, now(), $4, $5, $5, $6, '0510', $7, $8) returning id`,
    [m.raw, no, m.supplier, m.admin, sheets, price, po, kg]);
}

const now = (t, po) => t.one(
  `select qty::float8 as qty, order_qty::float8 as order_qty, unit_price::float8 as unit_price, status
     from purchase_order where id = $1`, [po]);
const priceOf = (t, l) => t.val(`select unit_price::float8 from material_lot where id = $1`, [l]);

/* 화면이 보내는 값 그대로 고친다 */
async function edit(t, po, input, extra = {}) {
  const v = poEditValues(await now(t, po), input);
  return t.rows(PO_EDIT_SQL,
    [po, v.qty, v.order_qty, v.unit_price, v.total_amount, extra.expected_at ?? null,
     extra.doc_no ?? null, extra.doc_on ?? null, extra.doc_amount ?? null, extra.doc_note ?? null]);
}

export default [

{
  id: 'PE-01', expect: '통과',
  name: 'kg 으로 낸 발주의 단가를 «원 / kg» 으로 적으면 사용 단위(장) 당으로 나눠 넣는다 · 받은 로트 단가가 따라간다',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    const po = await order(t, m);                                // 5 kg · 어림 125장 · 총액 1,250,000
    const l = await lot(t, m, po, { sheets: 63, kg: 5 });
    t.eq(Math.round(await priceOf(t, l)), Math.round(1250000 / 63), '처음 장당 단가 (총액 ÷ 63장)');

    const r = await edit(t, po, { qty: 5, price: 300000, basis: 'order', total: 1500000 });
    t.eq(r.length, 1, '한 줄 고침');
    const s = await now(t, po);
    t.eq(s.unit_price, 12000, '장당 = 300,000 ÷ 25');
    t.eq(s.qty, 125, '사용 단위 수량 그대로');
    t.eq(Math.round(await priceOf(t, l)), Math.round(1500000 / 63), '로트 장당 단가 = 300,000 x 5 kg ÷ 63장');
  },
},

{
  id: 'PE-02', expect: '통과',
  name: '같은 값이면 0행 · 취소한 발주는 고치지 않는다',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    const po = await order(t, m, { price: 10000 });
    t.eq((await edit(t, po, { qty: 5, price: 10000, basis: 'usage', total: 1250000 })).length, 0, '바뀐 것 없음');
    await t.rows(`update purchase_order set status = 'CANCELLED' where id = $1`, [po]);
    t.eq((await edit(t, po, { qty: 5, price: 9000, basis: 'usage', total: 1250000 })).length, 0, '취소 발주');
  },
},

{
  id: 'PE-03', expect: '통과',
  name: '로트에서 사람이 따로 고친 단가는 그대로 · 단가를 비우고 총액만 적으면 총액 ÷ 수량',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    const po = await order(t, m, { uom: null, qty: 20, price: 1000, total: null });
    const own = await lot(t, m, po, { sheets: 5, price: 777 });
    const follow = await lot(t, m, po, { sheets: 5, price: 1000 });   // 입고 창이 발주 단가로 채운 로트
    await edit(t, po, { qty: 20, price: null, basis: 'usage', total: 30000 });
    t.eq((await now(t, po)).unit_price, 1500, '30,000 ÷ 20');
    t.eq(await priceOf(t, follow), 1500, '따라감');
    t.eq(await priceOf(t, own), 777, '따로 고친 값은 그대로');
  },
},

{
  id: 'PE-04', expect: '통과',
  name: '수량을 받은 양까지 줄이면 입고 완료로 · 늘리면 다시 발주중 · 사유가 감사추적에 남는다',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    const po = await order(t, m, { uom: null, qty: 20, price: 1000, total: null });
    await lot(t, m, po, { sheets: 15 });
    t.eq((await now(t, po)).status, 'ORDERED', '15 / 20');
    await t.rows(`select set_config('app.change_reason', '발주 고침 · 15장만 오기로 함', false)`);
    await edit(t, po, { qty: 15, price: 1000, basis: 'usage', total: null });
    await t.rows(`select set_config('app.change_reason', '', false)`);
    t.eq((await now(t, po)).status, 'RECEIVED', '15 / 15');
    const why = await t.val(
      `select reason from audit_log where table_name = 'purchase_order' and record_id = $1 and action = 'UPDATE'
        order by id limit 1`, [po]);
    t.ok((why ?? '').includes('15장만'), `사유: ${why}`);
    await edit(t, po, { qty: 18, price: 1000, basis: 'usage', total: null });
    t.eq((await now(t, po)).status, 'ORDERED', '15 / 18');
  },
},

{
  id: 'PE-05', expect: '통과',
  name: '셈: kg 발주 수량을 고치면 발주 때 환산(1 kg = 25장)으로 사용 단위 수량을 다시 셈 · 0 이하 거부',
  async run(t) {
    const v = poEditValues({ qty: 125, order_qty: 5 }, { qty: 4, price: 25000, basis: 'usage', total: null });
    t.eq(v.qty, 100, '4 kg = 100장');
    t.eq(v.order_qty, 4, '발주 단위 수량');
    t.eq(v.unit_price, 25000, '사용 단위로 적은 단가 그대로');
    let threw = false;
    try { poEditValues({ qty: 10, order_qty: null }, { qty: 0, price: null, basis: 'usage', total: null }); }
    catch { threw = true; }
    t.ok(threw, '수량 0 거부');
  },
},

];
