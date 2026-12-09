// =============================================================================
// 79_late_cut.mjs - 종료한 배치에 재단 결과를 늦게 적는다 (2026-12-09)
// 근거: 사용자 2026-12-09 «종료된 배치라고 작업자 화면에서 해당 화면이 안열려» → «배치 화면에 열기»
//       B261201-01 은 재단 공정만 마감하고 재단 결과(제조번호) 없이 종료했다. 종료한 배치는 현장 목록에서
//       빠지므로 배치 화면의 «종료 뒤 재단 결과 적기» 가 늦은 재단 결과를 받는다.
//
// 그 화면이 기대는 DB 의 사실을 본다: 종료한 배치에도 생산관리자가 제조번호를 붙이고(배치는 종료 그대로),
// 붙인 로트는 종료 때와 같은 규칙으로 «포장 완료» 가 되며(재단에서 끝난 연구용은 «재단 완료» 그대로),
// 종료한 배치의 번호는 지우지 않는다(0151 그대로 - 그래서 화면이 붙이기 전에 알린다). 화면 조회문의
// 재단 범위 셈(cut_in_scope)도 본다.
// =============================================================================

import { masterData as master, newWorkOrder, newMaterialLot, reverify } from '../fixtures.mjs';

async function asUser(t, userId, fn) {
  await t.rows(`select set_config('app.user_id', $1, false)`, [userId ?? '']);
  try {
    return await t.asRole('app_role', fn);
  } finally {
    await t.rows(`select set_config('app.user_id', '', false)`);
  }
}

async function grant(t, user, role) {
  await t.rows(
    `insert into user_role (user_id, role) select $1, $2::role_code
      where not exists (select 1 from user_role where user_id = $1 and role = $2::role_code)`, [user, role]);
}

/* 관리 화면 cutLot 과 같은 두 걸음: 붙이고, 종료한 배치면 종료 때 규칙으로 포장 완료 */
const LATE_PACK = `update product_lot pl set status = 'PACKED'
                     from work_order wo
                    where pl.id = $1 and wo.id = pl.work_order_id and wo.status = 'DONE'
                      and pl.status = 'CUT' and wo_packs_on_finish(wo.id)`;
async function cutLate(t, mgr, woId, itemId, qty, note = null) {
  return asUser(t, mgr, async () => {
    const id = await t.val(`select cut_product_lot($1,$2,$3,0,null,$4)`, [woId, itemId, qty, note]);
    await t.rows(LATE_PACK, [id]);
    return id;
  });
}

/* 배치 화면 조회문의 재단 범위 셈 (app/(admin)/production/[id]/page.tsx) */
const CUT_IN_SCOPE = `select coalesce(cut_operation_id(wo.device_master_id) is not null
                        and wo_op_in_scope(wo.id, cut_operation_id(wo.device_master_id)), false)
                        from work_order wo where wo.id = $1`;

async function prep(t) {
  const m = await master(t);
  const mgr = await t.newUser({ full_name: '생산관리자을' });
  await grant(t, mgr, 'PROD_MGR');
  return { m, mgr };
}

async function finish(t, m, woId) {
  await t.setActor(m.admin);
  await t.rows(`update work_order set status = 'DONE' where id = $1`, [woId]);
  await t.setActor(null);
}

export default [

{
  id: 'LC-01', expect: '통과',
  name: '재단 결과 없이 종료한 정식 배치 → 생산관리자가 제조번호를 붙이고 배치는 종료 그대로 · 로트는 포장 완료',
  async run(t) {
    const { m, mgr } = await prep(t);
    const wo = await newWorkOrder(t, m);
    await finish(t, m, wo.id);
    t.eq(await t.val(CUT_IN_SCOPE, [wo.id]), true, '정식 배치는 재단이 범위 안');
    const lot = await cutLate(t, mgr, wo.id, m.fin, 10);
    t.eq(await t.val(`select status::text from work_order where id = $1`, [wo.id]), 'DONE', '배치는 종료 그대로');
    t.eq(await t.val(`select status::text from product_lot where id = $1`, [lot]), 'PACKED', '종료 때 규칙대로 포장 완료');
  },
},

{
  id: 'LC-02', expect: '통과',
  name: '재단에서 끝난 연구용 배치 → 늦게 붙인 RS-SAMPLE 로트는 재단 완료 그대로 · 크기 메모는 여전히 필수',
  async run(t) {
    const { m, mgr } = await prep(t);
    await reverify(t, m.dm, m.admin);
    const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510' });
    const wo = await t.val(
      `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision,
         material_lot_id, sheet_count, issued_by_prod, issued_by_qa, purpose)
       values (next_number('WORK_ORDER'), next_number('BATCH'), $1, 'Rev.02', $2, 20, $3, $4, 'RND')
       returning id`, [m.dm, rawLot, m.admin, m.qa]);
    await finish(t, m, wo);
    t.eq(await t.val(CUT_IN_SCOPE, [wo]), true, '끝 공정 = 재단이면 재단은 범위 안');
    const rs = await t.val(`select research_item_id()`);
    await t.rejects(() => cutLate(t, mgr, wo, rs, 3), { message: '크기 · 개수 메모' });
    const lot = await cutLate(t, mgr, wo, rs, 3, '3x3 2개, 4x6 1개');
    t.eq(await t.val(`select status::text from product_lot where id = $1`, [lot]), 'CUT', '재단에서 끝난 연구용은 재단 완료 그대로');
    t.eq(await t.val(`select status::text from work_order where id = $1`, [wo]), 'DONE', '배치는 종료 그대로');
  },
},

{
  id: 'LC-03', expect: '통과',
  name: '종료한 배치의 번호는 지우지 않는다(0151 그대로 - 화면이 붙이기 전에 알린다) · 재단 전에 끝난 연구용은 재단이 범위 밖',
  async run(t) {
    const { m, mgr } = await prep(t);
    const wo = await newWorkOrder(t, m);
    await finish(t, m, wo.id);
    const lot = await cutLate(t, mgr, wo.id, m.fin, 10);
    await t.rejects(() => asUser(t, mgr, () => t.val(`select delete_unused_product_lot($1, $2)`, [lot, '형명을 잘못 고름'])),
                    { message: '종료된 배치의 제조번호는 지우지 않습니다' });
    t.eq(await t.val(`select count(*)::int from product_lot where id = $1`, [lot]), 1, '남아 있다');

    /* 끝 공정이 재단 앞(동결건조)인 연구용 - 배치 화면이 «종료 뒤 재단 결과 적기» 를 내지 않는다 */
    await reverify(t, m.dm, m.admin);
    const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510' });
    const early = await t.val(
      `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision,
         material_lot_id, sheet_count, issued_by_prod, issued_by_qa, purpose, end_operation_id)
       values (next_number('WORK_ORDER'), next_number('BATCH'), $1, 'Rev.02', $2, 20, $3, $4, 'RND', $5)
       returning id`, [m.dm, rawLot, m.admin, m.qa, m.ops['WS-DX2401-06']]);
    t.eq(await t.val(CUT_IN_SCOPE, [early]), false, '재단 앞에서 끝나면 범위 밖');
  },
},

];
