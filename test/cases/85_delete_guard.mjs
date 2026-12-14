// =============================================================================
// 85_delete_guard.mjs - 마감한 일차의 기록은 지울 수 없고, 지운 재고 줄은 남은 양을 돌려준다 (전수 감사 F-01 · F-11, 0217)
// 근거: 사용자 2026-12-15 «권고대로 진행» (감사 결정 2 - (가) 지우면 수량을 되돌리는 트리거).
//       0124 가 지우기를 열었는데(«지우되 기록은 남김»), 잠금 트리거 셋은 넣기 · 고치기에만 걸려 있어
//       마감 · 인쇄한 일차의 기록을 지울 수 있었고, day_lock 줄을 지우면 인쇄한 일차가 다시 열렸다.
//       투입 · 재고 이동 줄을 지워도 로트 남은 양은 돌아오지 않았다.
// 08_purge 보다 앞에 둔다. 그쪽은 자료를 통째로 비운다.
// =============================================================================

import { masterData as master, newMaterialLot, newWorkOrder } from '../fixtures.mjs';

const BLOCKED = { code: 'P0001' };

async function as(t, who, fn) {
  await t.setActor(who);
  try { return await fn(); } finally { await t.setActor(null); }
}

/* 1일차에 투입 2 를 적고 마감한 묶음 하나 */
async function lockedDay(t, m) {
  const wo = await newWorkOrder(t, m);
  const lot = await newMaterialLot(t, m, m.tyvek, { qty: 10 });
  return as(t, m.admin, async () => {
    const pr = await t.val(
      `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id)
       values ($1,$2,1,current_date,$3) returning id`, [wo.id, m.ops['WS-DX2401-01'], m.worker]);
    const mi = await t.val(
      `insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
       values ($1,$2,2,$3) returning id`, [pr, lot, m.admin]);
    await t.rows(`update process_record set ended_at = now() where id = $1`, [pr]);
    await t.rows(`select lock_day($1,1,$2)`, [wo.id, m.worker]);
    return { wo, lot, pr, mi };
  });
}

const left = (t, lot) => t.val(`select qty_available::text from material_lot where id = $1`, [lot]).then(Number);

export default [

{
  id: 'DG-01', expect: '예외',
  name: '[F-01] 마감한 일차의 투입 · 공정 기록은 지울 수 없다 - 잠금 트리거 셋이 지우기에도 돈다',
  async run(t) {
    const m = await master(t);
    const d = await lockedDay(t, m);
    await t.rejects(() => t.rows(`delete from material_issue where id = $1`, [d.mi]),
      { ...BLOCKED, message: 'S04' });
    await t.rejects(() => t.rows(`delete from process_record where id = $1`, [d.pr]),
      { ...BLOCKED, message: 'S04' });
    t.eq(await left(t, d.lot), 8, '로트 남은 양 그대로 (10 - 2)');
    const trig = await t.rows(
      `select t.tgname from pg_trigger t
        where t.tgname in ('process_record_s04', 'material_issue_s04', 'br_entry_s04')
          and (t.tgtype & 8) = 8 order by 1`);
    t.eq(trig.map((r) => r.tgname), ['br_entry_s04', 'material_issue_s04', 'process_record_s04'],
      '세 잠금 트리거가 DELETE 에 걸려 있다');
  },
},

{
  id: 'DG-02', expect: '예외',
  name: '[F-11] 잠긴 일차의 공정 기록을 다른 일차 · 작업자로 옮기는 고치기도 막힌다',
  async run(t) {
    const m = await master(t);
    const d = await lockedDay(t, m);
    await t.rejects(() => t.rows(`update process_record set day_no = 2 where id = $1`, [d.pr]),
      { ...BLOCKED, message: 'S04' });
    await t.rejects(() => t.rows(`update process_record set worker_id = $2 where id = $1`, [d.pr, m.worker2]),
      { ...BLOCKED, message: 'S04' });
  },
},

{
  id: 'DG-03', expect: '예외',
  name: '[F-01] 잠금 줄(day_lock)은 지우거나 고칠 수 없다 - 푸는 함수도 없다 (§10), app_role 이 건 비우기 표시는 믿지 않는다',
  async run(t) {
    const m = await master(t);
    const d = await lockedDay(t, m);
    await t.rejects(() => t.rows(
      `delete from day_lock where work_order_id = $1 and day_no = 1 and worker_id = $2`, [d.wo.id, m.worker]),
      { ...BLOCKED, message: 'S04' });
    await t.rejects(() => t.rows(
      `update day_lock set day_no = 3 where work_order_id = $1 and day_no = 1`, [d.wo.id]),
      { ...BLOCKED, message: 'S04' });
    /* app_role 이 비우기 표시를 걸어도 믿지 않는다 - security definer 안에서만 */
    await t.asRole('app_role', async () => {
      await t.rows(`select set_config('app.purge', 'on', false)`);
      try {
        await t.rejects(() => t.rows(`delete from material_issue where id = $1`, [d.mi]),
          { ...BLOCKED, message: 'S04' });
      } finally {
        await t.rows(`select set_config('app.purge', '', false)`);
      }
    });
    t.eq(await t.val(`select is_locked($1, 1, $2)`, [d.wo.id, m.worker]), true, '그대로 잠겨 있다');
    t.eq(await t.val(`select count(*)::int from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
                              where ns.nspname = 'public' and p.proname ilike '%unlock%'`), 0,
      '푸는 함수는 없다 (§10 · S04-04)');
  },
},

{
  id: 'DG-04', expect: '확인',
  name: '[F-01] 잠기지 않은 투입 · 재고 이동을 지우면 로트 남은 양이 돌아오고, 더한 양을 이미 썼으면 지우지 못한다',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    const lot = await newMaterialLot(t, m, m.tyvek, { qty: 10 });
    await as(t, m.admin, async () => {
      const pr = await t.val(
        `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id)
         values ($1,$2,1,current_date,$3) returning id`, [wo.id, m.ops['WS-DX2401-01'], m.worker]);
      const mi = await t.val(
        `insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
         values ($1,$2,3,$3) returning id`, [pr, lot, m.admin]);
      t.eq(await left(t, lot), 7, '투입 3');
      await t.rows(`delete from material_issue where id = $1`, [mi]);
      t.eq(await left(t, lot), 10, '투입을 지우면 3 이 돌아온다');

      const minus = await t.val(
        `insert into stock_movement (material_lot_id, type, qty, reason_code, registered_by)
         values ($1, 'ADJUSTMENT', -2, '기타', $2) returning id`, [lot, m.admin]);
      t.eq(await left(t, lot), 8, '조정 -2');
      await t.rows(`delete from stock_movement where id = $1`, [minus]);
      t.eq(await left(t, lot), 10, '조정 줄을 지우면 2 가 돌아온다');

      const plus = await t.val(
        `insert into stock_movement (material_lot_id, type, qty, reason_code, registered_by)
         values ($1, 'ADJUSTMENT', 5, '기타', $2) returning id`, [lot, m.admin]);
      await t.rows(
        `insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
         values ($1,$2,15,$3)`, [pr, lot, m.admin]);
      t.eq(await left(t, lot), 0, '+5 뒤 15 를 다 썼다');
      await t.rejects(() => t.rows(`delete from stock_movement where id = $1`, [plus]),
        { ...BLOCKED, message: '되돌릴 수 없습니다' });
      t.eq(await left(t, lot), 0, '거부되면 그대로');
    });
  },
},

];
