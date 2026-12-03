// =============================================================================
// 63_material_link.mjs - 자재 로트 · 발주 · 유효기한 (0203 · 연결 감사 묶음 B)
// 근거: 사용자 2026-12-03 «전체 연결이 어떻게 되어있는지 전수 감사를 해서 서로간의 데이터 연결이 끊이지 않도록
//       연결해놔줄것»
// =============================================================================

import { readFileSync } from 'node:fs';
import { masterData as master, newMaterialLot } from '../fixtures.mjs';

async function as(t, who, fn) {
  await t.setActor(who);
  try { return await fn(); } finally { await t.setActor(null); }
}

const po = (t, m, item, qty = 100) => t.val(
  `insert into purchase_order (po_no, item_id, supplier_id, qty, ordered_at, ordered_by)
   values ('PO-ML-' || substr(md5(random()::text), 1, 8), $1, $2, $3, current_date, $4) returning id`,
  [item, m.supplier, qty, m.admin]);
const status = (t, lot) => t.val(`select status::text from material_lot where id = $1`, [lot]);

export default [

{
  id: 'ML-01', expect: '거부',
  name: '발주에 이은 입고 로트는 그 발주의 품목이어야 한다 · 로트를 지우면 발주가 다시 «발주중» (감사 5-1 · 5-5)',
  async run(t) {
    const m = await master(t);
    await as(t, m.admin, async () => {
      const p = await po(t, m, m.reagent, 10);
      await t.rejects(() => newMaterialLot(t, m, m.reagent2, { qty: 10, po: p }), { message: '입고할 품목' });
      const lot = await newMaterialLot(t, m, m.reagent, { qty: 10, po: p });
      t.eq(await t.val(`select status::text from purchase_order where id = $1`, [p]), 'RECEIVED', '다 들어와 입고 완료');
      await t.rows(`delete from material_lot where id = $1`, [lot]);
      t.eq(await t.val(`select status::text from purchase_order where id = $1`, [p]), 'ORDERED', '로트를 지우면 다시 발주중');
    });
  },
},

{
  id: 'ML-02', expect: '확인',
  name: '유효기한 오기를 고치면 «기한 경과» 가 풀린다 - 남은 양이 있으면 사용 가능 · 앞으로 고치면 바로 기한 경과 (감사 5-12)',
  async run(t) {
    const m = await master(t);
    await as(t, m.admin, async () => {
      const lot = await newMaterialLot(t, m, m.reagent, { qty: 5, expiry: '2020-01-01' });
      await t.rows(`select expire_material_lots()`);
      t.eq(await status(t, lot), 'EXPIRED', '매일 넘기기');
      await t.rows(`update material_lot set expiry_date = current_date + 365 where id = $1`, [lot]);
      t.eq(await status(t, lot), 'AVAILABLE', '고친 기한이 오늘 이후면 사용 가능');
      await t.rows(`update material_lot set expiry_date = current_date - 5 where id = $1`, [lot]);
      t.eq(await status(t, lot), 'EXPIRED', '오늘보다 앞으로 고치면 바로 기한 경과');
      /* 상태를 사람이 함께 고친 것은 그대로 둔다 */
      await t.rows(`update material_lot set expiry_date = current_date + 30, status = 'DISPOSED' where id = $1`, [lot]);
      t.eq(await status(t, lot), 'DISPOSED', '함께 고친 상태가 이긴다');
    });
  },
},

{
  id: 'ML-03', expect: '확인',
  name: '화면이 같은 셈을 쓴다 - 입고 품목 한 질의(열린 발주 품목 포함) · 품목 수정은 구성표 제품을 지우지 않는다 · 현장 목록 기한 · 관리자 목록은 장입 로트를 뺀다',
  async run(t) {
    const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
    const lib = src('lib/purchase-forms-db.ts');
    t.ok(lib.includes("po.status = 'ORDERED'") && lib.includes('receiveItems: await db.rows<ReceiveItemOpt>(RECEIVE_ITEMS_SQL)'),
      '입고 품목은 열린 발주 품목까지');
    t.ok(src('app/(admin)/material/page.tsx').includes('db.rows<ItemOpt>(RECEIVE_ITEMS_SQL)'), '자재 로트 화면도 같은 질의');
    const act = src('app/(admin)/settings/items/actions.ts');
    t.ok(act.includes("had.filter((c) => bomCodes.has(c))"), '구성표로 잠긴 제품은 지키며 저장');
    t.ok(src('app/(work)/work/[id]/page.tsx').includes("ml.expiry_date >= (timezone('Asia/Seoul', now()))::date)"),
      '현장 목록이 기한을 거른다');
    t.ok(src('app/(admin)/production/[id]/record/[pr]/page.tsx')
      .includes('ml.id is distinct from (select wo.material_lot_id from work_order wo where wo.id = r.work_order_id)'),
      '관리자 목록이 그 배치에 장입한 원재료 로트를 뺀다');
  },
},

];
