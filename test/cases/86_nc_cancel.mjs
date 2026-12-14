// =============================================================================
// 86_nc_cancel.mjs - 제품 부적합 기록 취소 (전수 감사 F-03, 0218)
// 근거: 사용자 2026-12-15 «권고대로 진행» (감사 결정 3 - 취소만, 수량 고치기는 두지 않음).
//       잘못 적은 재작업 · 특채 · 불량을 되돌릴 길이 없었다. 인계 취소(0201)와 같은 모양으로 취소 하나를 둔다.
// 08_purge 보다 앞에 둔다. 그쪽은 자료를 통째로 비운다.
// =============================================================================

import { masterData as master, newWorkOrder } from '../fixtures.mjs';

const BLOCKED = { code: 'P0001' };

async function as(t, who, fn) {
  await t.setActor(who);
  try { return await fn(); } finally { await t.setActor(null); }
}

const lotOf = (t, m, wo, qty = 10) => as(t, m.admin, () => t.val(`select cut_product_lot($1,$2,$3,0)`, [wo, m.fin, qty]));

const nc = (t, m, lot, qty, outcome = 'SCRAP') => as(t, m.admin, () => t.val(
  `insert into product_nonconformity (product_lot_id, operation_id, qty, outcome, reason_code, registered_by,
                                      approved_by, approved_on, concession_doc_no)
   values ($1, $4, $2, $5::nc_outcome, '외관 불량', $3,
           case when $5 = 'CONCESSION' then '품질팀장' end, case when $5 = 'CONCESSION' then current_date end,
           case when $5 = 'CONCESSION' then 'QR-TEST-01' end)
   returning id`, [lot, qty, m.admin, m.ops['FI-DX2401-01'], outcome]));

const cancel = (t, m, id, why = '수량을 잘못 적음') => as(t, m.admin, () => t.asRole('app_role', () => t.rows(
  `update product_nonconformity set cancelled_at = now(), cancel_reason = $2 where id = $1`, [id, why])));

const lotRow = (t, lot) => t.rows(`select qty_available, status::text as status from product_lot where id = $1`, [lot])
  .then((r) => r[0]);

export default [

{
  id: 'NC-01', expect: '확인',
  name: '[F-03] 불량을 취소하면 뺀 수량이 돌아오고, 품질 · 나간 길 집계에서 빠진다',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    const lot = await lotOf(t, m, wo.id, 10);
    const id = await nc(t, m, lot, 3);
    t.eq((await lotRow(t, lot)).qty_available, 7, '불량 3 을 빼 7');
    await cancel(t, m, id);
    t.eq((await lotRow(t, lot)).qty_available, 10, '취소하면 10 으로');
    t.eq(await t.val(`select scrap from v_lot_quality where product_lot_id = $1`, [lot]), 0, 'v_lot_quality 에서 빠짐');
    t.eq(await t.val(`select scrapped from v_lot_outflow where product_lot_id = $1`, [lot]), 0, 'v_lot_outflow 에서 빠짐');
    const [r] = await t.rows(`select cancelled_by is not null as by, cancel_reason from product_nonconformity where id = $1`, [id]);
    t.eq([r.by, r.cancel_reason].join(','), 'true,수량을 잘못 적음', '취소한 사람 · 사유가 남는다');
    t.eq(await t.val(`select count(*)::int from audit_log where table_name = 'product_nonconformity' and record_id = $1
                       and action = 'UPDATE' and new_value->>'cancel_reason' = '수량을 잘못 적음'`, [id]), 1, '감사추적에 취소가 남는다');
  },
},

{
  id: 'NC-02', expect: '확인',
  name: '[F-03] 불량으로 «폐기» 가 된 로트는 취소하면 폐기 직전 상태로 돌아간다',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    const lot = await lotOf(t, m, wo.id, 4);
    const before = (await lotRow(t, lot)).status;
    const id = await nc(t, m, lot, 4);
    t.eq((await lotRow(t, lot)).status, 'DISPOSED', '다 빼면 폐기');
    await cancel(t, m, id);
    const after = await lotRow(t, lot);
    t.eq([after.qty_available, after.status].join(','), [4, before].join(','), '수량 4 · 폐기 직전 상태');
  },
},

{
  id: 'NC-03', expect: '예외',
  name: '[F-03] 사유 없이 · 두 번 · 내용 고치기는 막힌다, 특채 취소는 배치 특채 목록에서 빠진다',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    const lot = await lotOf(t, m, wo.id, 10);
    const id = await nc(t, m, lot, 2, 'CONCESSION');
    t.eq(await t.val(`select count(*)::int from v_batch_concession where work_order_id = $1`, [wo.id]), 1, '특채 1');
    await t.rejects(() => cancel(t, m, id, '  '), { ...BLOCKED, message: '사유' });
    await t.rejects(() => as(t, m.admin, () => t.rows(
      `update product_nonconformity set qty = 1 where id = $1`, [id])), { ...BLOCKED, message: '고칠 수 없습니다' });
    await cancel(t, m, id);
    t.eq((await lotRow(t, lot)).qty_available, 10, '특채는 수량을 건드리지 않는다');
    t.eq(await t.val(`select count(*)::int from v_batch_concession where work_order_id = $1`, [wo.id]), 0, '특채 목록에서 빠짐');
    await t.rejects(() => cancel(t, m, id), { ...BLOCKED, message: '이미 취소한' });
  },
},

{
  id: 'NC-04', expect: '예외',
  name: '[F-03] 편철 표지를 인쇄한 배치 · 출고한 로트의 부적합은 취소하지 못한다',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    const lot = await lotOf(t, m, wo.id, 10);
    const id = await nc(t, m, lot, 1);
    const rp = await as(t, m.admin, () => t.val(
      `insert into record_print (kind, work_order_id, seq, data_hash, printed_by)
       values ('COVER', $1, 1, repeat('a', 64), $2) returning id`, [wo.id, m.admin]));
    await t.rejects(() => cancel(t, m, id), { ...BLOCKED, message: '표지를 회수한 뒤' });
    await as(t, m.admin, () => t.rows(`select retrieve_print($1, '시험 회수')`, [rp]));
    await cancel(t, m, id);
    t.eq((await lotRow(t, lot)).qty_available, 10, '표지를 회수하면 취소된다');

    /* 출고 완료 로트 - 상태만 바로 맞춘다 (출고 흐름은 다른 시험이 본다) */
    const wo2 = await newWorkOrder(t, m);
    const lot2 = await lotOf(t, m, wo2.id, 5);
    const id2 = await nc(t, m, lot2, 1);
    await as(t, m.admin, () => t.rows(`update product_lot set status = 'SHIPPED' where id = $1`, [lot2]));
    await t.rejects(() => cancel(t, m, id2), { ...BLOCKED, message: '출고한 로트' });
    t.eq((await lotRow(t, lot2)).qty_available, 4, '출고한 로트는 그대로');
  },
},

];
