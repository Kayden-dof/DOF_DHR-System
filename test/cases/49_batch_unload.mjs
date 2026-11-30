// =============================================================================
// 49_batch_unload.mjs - 장입 되돌림: 장수 고침 · 로트 교체 · 지시 취소 (0193)
// 근거: 겹침 · 끊김 점검 I (사용자 2026-11-30 «I 진행»). 0059 는 발행 때만 장입을 뺐다 - 기록 전 장수 · 로트를
//       고쳐도, 지시를 취소해도 재고가 그대로였다. 취소는 뜯었는지를 시스템이 모르므로 사람이 적은 장수만 돌린다.
// =============================================================================

import { masterData as master, newMaterialLot, newWorkOrder } from '../fixtures.mjs';

const left = async (t, lot) => Number(await t.val(`select qty_available from material_lot where id = $1`, [lot]));
const loaded = async (t, wo, lot = null) => Number(await t.val(`select wo_loaded($1, $2)`, [wo.id, lot]));

async function asAdmin(t, m, fn) {
  await t.setActor(m.admin);
  try { return await fn(); } finally { await t.setActor(null); }
}

export default [

{
  id: 'BU-01', expect: '확인',
  name: '기록 전에 장입 장수를 고치면 차이만큼 재고가 움직인다',
  async run(t) {
    const m = await master(t);
    const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510', qty: 50 });
    const wo = await newWorkOrder(t, m, { rawLot, sheets: 20 });
    t.eq(await left(t, rawLot), 30, '발행하면 20장이 빠진다');

    await asAdmin(t, m, () => t.rows(`update work_order set sheet_count = 15 where id = $1`, [wo.id]));
    t.eq(await left(t, rawLot), 35, '15장으로 줄이면 5장이 돌아온다');
    await asAdmin(t, m, () => t.rows(`update work_order set sheet_count = 18 where id = $1`, [wo.id]));
    t.eq(await left(t, rawLot), 32, '18장으로 늘리면 3장이 더 빠진다');
    t.eq(await loaded(t, wo), 18, '장입한 양 = 장입 장수');
  },
},

{
  id: 'BU-02', expect: '확인',
  name: '기록 전에 원재료 로트를 바꾸면 옛 로트로 다 돌아가고 새 로트에서 빠진다',
  async run(t) {
    const m = await master(t);
    const lotA = await newMaterialLot(t, m, m.raw, { thickness_band: '0510', qty: 50 });
    const lotB = await newMaterialLot(t, m, m.raw, { thickness_band: '0510', qty: 50 });
    const wo = await newWorkOrder(t, m, { rawLot: lotA, sheets: 20 });

    await asAdmin(t, m, () => t.rows(`update work_order set material_lot_id = $2 where id = $1`, [wo.id, lotB]));
    t.eq(await left(t, lotA), 50, '옛 로트는 처음 양으로');
    t.eq(await left(t, lotB), 30, '새 로트에서 20장');
    t.eq(await loaded(t, wo, lotA), 0, '옛 로트 장입 0');
    t.eq(await loaded(t, wo, lotB), 20, '새 로트 장입 20');
  },
},

{
  id: 'BU-03', expect: '확인',
  name: '지시를 취소하면 적은 장수만 재고로 돌아가고, 장입한 양을 넘지 못한다',
  async run(t) {
    const m = await master(t);
    const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510', qty: 50 });
    const wo = await newWorkOrder(t, m, { rawLot, sheets: 20 });

    await asAdmin(t, m, async () => {
      await t.rejects(() => t.rows(`select unload_work_order($1, 5)`, [wo.id]),
        { message: '취소한 작업 지시만' });
      await t.rows(`update work_order set status = 'CANCELLED', cancelled_reason = '오기' where id = $1`, [wo.id]);
      t.eq(await left(t, rawLot), 30, '취소만으로는 돌아오지 않는다');
      await t.rejects(() => t.rows(`select unload_work_order($1, 25)`, [wo.id]),
        { message: '장입한 20장보다' });
      t.eq(Number(await t.val(`select unload_work_order($1, 12)`, [wo.id])), 12, '12장을 돌린다');
      t.eq(await left(t, rawLot), 42, '로트 재고 42장');
      await t.rejects(() => t.rows(`select unload_work_order($1, 9)`, [wo.id]),
        { message: '장입한 8장보다' });
      t.eq(Number(await t.val(`select unload_work_order($1, 0)`, [wo.id])), 0, '0 은 아무것도 하지 않는다');
    });
    t.eq(await loaded(t, wo), 8, '남은 장입 8장');
    const row = await t.one(
      `select qty::numeric, reason_code from stock_movement
        where work_order_id = $1 and type = 'BATCH_LOAD' and qty > 0`, [wo.id]);
    t.eq(row.reason_code, '장입 되돌림', '사유');
  },
},

{
  id: 'BU-04', expect: '확인',
  name: '장부가 모자라 잔여만큼만 뺀 지시도 장수를 줄이면 맞게 돌아온다',
  async run(t) {
    const m = await master(t);
    const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510', qty: 12 });
    const wo = await newWorkOrder(t, m, { rawLot, sheets: 15 });
    t.eq(await left(t, rawLot), 0, '12장만 빠진다 (0059)');

    await asAdmin(t, m, () => t.rows(`update work_order set sheet_count = 10 where id = $1`, [wo.id]));
    t.eq(await left(t, rawLot), 2, '장입 12장 → 10장, 2장이 돌아온다');
    t.eq(await t.val(`select status::text from material_lot where id = $1`, [rawLot]), 'AVAILABLE', '다시 사용 가능');
  },
},

];
