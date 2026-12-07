// =============================================================================
// 72_supply_ledger.mjs - 공급내역 보기: 한 달 동안 출고한 것만, 달 경계 · 인계 제외 (lib/supply-ledger.ts)
// 근거: 사용자 2026-12-07 «필요 없을거 같아. … 볼수있는 정도의 기능이면 충분하지않을까?» - 보고 서식 엑셀 대신 보기만.
// =============================================================================

import { masterData as master, newWorkOrder, sterilReport } from '../fixtures.mjs';
import { supplyMonth, shiftMonth, SUPPLY_SQL } from '../../lib/supply-ledger.ts';

async function as(t, who, fn) {
  await t.setActor(who);
  try { return await fn(); } finally { await t.setActor(null); }
}

export default [

{
  id: 'SUP-01', expect: '통과',
  name: '달 고르기 - 틀린 값이면 오늘 달, 12월 다음은 이듬해 1월',
  async run(t) {
    t.eq(supplyMonth('2026-12', '2026-11-05'), { month: '2026-12', from: '2026-12-01', to: '2027-01-01' }, '12월');
    t.eq(supplyMonth('2026-13', '2026-11-05').month, '2026-11', '틀린 달 → 오늘 달');
    t.eq(supplyMonth(undefined, '2026-11-05').from, '2026-11-01', '없으면 오늘 달');
    t.eq([shiftMonth('2026-01', -1), shiftMonth('2026-12', 1)], ['2025-12', '2027-01'], '앞뒤 달');
  },
},

{
  id: 'SUP-02', expect: '통과',
  name: '그 달 출고만 나오고(말일 · 다음 달 1일 경계), 요청 대장 인계는 공급이 아니다',
  async run(t) {
    const m = await master(t);
    const wo = (await newWorkOrder(t, m)).id;
    const lot = await as(t, m.admin, () => t.val(`select cut_product_lot($1,$2,$3,0)`, [wo, m.fin, 20]));
    await as(t, m.admin, () => t.rows(`update product_lot set status = 'PACKED' where id = $1`, [lot]));
    await sterilReport(t, m, wo);
    const ship = (on, qty) => as(t, m.admin, () => t.val(
      `insert into shipment (product_lot_id, customer_name, qty, shipped_at, shipped_by, sales_order_line_id)
       values ($1, '공급 시험 고객', $2, $3::date, $4, t_order_line($1)) returning id`, [lot, qty, on, m.admin]));
    await ship('2026-11-30', 3);
    await ship('2026-12-01', 4);
    const r = await as(t, m.admin, () => t.val(
      `insert into request_ledger (request_dept, requester, purpose, lines) values ('품질부서', '김해중', 'OTHER', '[]'::jsonb) returning id`));
    await as(t, m.admin, () => t.rows(
      `insert into request_handover (request_id, product_lot_id, qty, handed_on, receiver) values ($1,$2,2,'2026-12-02','김해중')`, [r, lot]));

    const mine = async (month) => {
      const { from, to } = supplyMonth(month, '2026-12-07');
      return (await t.rows(SUPPLY_SQL, [from, to])).filter((x) => x.customer_name === '공급 시험 고객');
    };
    const dec = await mine('2026-12');
    t.eq(dec.map((x) => [x.supplied_on, x.qty]), [['2026-12-01', 4]], '12월은 12-01 출고 하나 (인계는 없다)');
    t.eq((await mine('2026-11')).map((x) => [x.supplied_on, x.qty]), [['2026-11-30', 3]], '11월은 11-30');
    t.ok(dec[0].lot_no && dec[0].item_code, '제조번호 · 형명이 붙는다');
  },
},

];
