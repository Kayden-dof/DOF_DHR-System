// =============================================================================
// 65_cost_needs_price.mjs - 원가 · 소요 · 단가 (0205 · 연결 감사 묶음 D)
// 근거: 사용자 2026-12-03 «전체 연결이 어떻게 되어있는지 전수 감사를 해서 서로간의 데이터 연결이 끊이지 않도록
//       연결해놔줄것»
//
// 배치 원가가 공정 소모를 세는지, 원액 단가가 원료 단가를 따라가는지, 발주서 금액이 입고 로트 단가로 이어지는지,
// 진행 중 지시의 소요가 재단 개수 · 배치당 원액을 세는지 본다.
// =============================================================================

import { readFileSync } from 'node:fs';
import { masterData as master, newMaterialLot, newWorkOrder, reverify } from '../fixtures.mjs';
import { solutionItem } from './16_solution.mjs';

async function as(t, who, fn) {
  await t.setActor(who);
  try { return await fn(); } finally { await t.setActor(null); }
}
const num = async (p) => Number(await p);

export default [

{
  id: 'CN-01', expect: '확인',
  name: '배치 원가에 공정 소모 · 라벨 출력 값이 든다 - 단가 없는 로트는 «원가에서 빠진 것» 에 (감사 1-4 · 5-3)',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    const pre = () => num(t.val(`select pre_cut_cost from v_batch_cost where work_order_id = $1`, [wo.id]));
    const before = await pre();
    const lot = await newMaterialLot(t, m, m.reagent, { qty: 10 });   // 픽스처 단가 1000
    await as(t, m.admin, () => t.rows(
      `insert into stock_movement (material_lot_id, type, qty, work_order_id, reason_code, reason_detail, registered_by)
       values ($1, 'ADJUSTMENT', -2, $2, '공정 소모', '시험', $3)`, [lot, wo.id, m.admin]));
    t.eq(await pre() - before, 2000, '공정 소모 2 x 1000원이 재단 전 자재에');

    const free = await newMaterialLot(t, m, m.reagent2, { qty: 10, lot_no: 'CN-NOPRICE-01' });
    await t.rows(`update material_lot set unit_price = null where id = $1`, [free]);
    await as(t, m.admin, () => t.rows(
      `insert into stock_movement (material_lot_id, type, qty, work_order_id, reason_code, reason_detail, registered_by)
       values ($1, 'ADJUSTMENT', -1, $2, '라벨 출력', '시험', $3)`, [free, wo.id, m.admin]));
    t.eq(await num(t.val(`select count(*) from v_cost_no_price where work_order_id = $1 and lot_no = 'CN-NOPRICE-01'`,
      [wo.id])), 1, '단가 없는 조정 로트를 짚는다');
  },
},

{
  id: 'CN-02', expect: '확인',
  name: '원액 단가는 원료 단가에서 - 원료 단가를 나중에 채우면 원액 값이 따라온다 (감사 5-6)',
  async run(t) {
    const m = await master(t);
    const sol = await solutionItem(t, { name: '시험 원액 CN-02' });
    const a = await newMaterialLot(t, m, m.reagent, { qty: 10 });
    const b = await newMaterialLot(t, m, m.reagent2, { qty: 10 });
    await t.rows(`update material_lot set unit_price = null where id = $1`, [b]);
    const lot = await as(t, m.admin, () => t.val(
      `select make_solution_lot($1, date '2026-10-22', 5, array[$2,$3]::uuid[], array[3,2]::numeric[])`, [sol, a, b]));
    const price = () => t.val(`select lot_unit_price($1, current_date)`, [lot]);
    t.eq(await price(), null, '원료 하나가 단가 없으면 빈 값');
    await t.rows(`update material_lot set unit_price = 500 where id = $1`, [b]);
    /* (3 x 1000 + 2 x 500) / 5 = 800 */
    t.eq(Number(await price()), 800, '원료 단가를 채우면 원액 값이 따라온다');
  },
},

{
  id: 'CN-03', expect: '확인',
  name: '발주서 금액을 입고 뒤에 적으면 이은 로트 단가가 따라간다 - 사람이 따로 고친 로트는 두고 (감사 5-7)',
  async run(t) {
    const m = await master(t);
    await as(t, m.admin, async () => {
      const po = await t.val(
        `insert into purchase_order (po_no, item_id, supplier_id, qty, unit_price, ordered_at, ordered_by)
         values ('PO-CN-' || substr(md5(random()::text), 1, 8), $1, $2, 1000, 1272, current_date, $3) returning id`,
        [m.reagent, m.supplier, m.admin]);
      const l1 = await newMaterialLot(t, m, m.reagent, { qty: 600, po });
      const l2 = await newMaterialLot(t, m, m.reagent, { qty: 400, po });
      await t.rows(`update material_lot set unit_price = 1272 where id = $1`, [l1]);
      await t.rows(`update material_lot set unit_price = 999 where id = $1`, [l2]);
      await t.rows(`update purchase_order set doc_amount = 1150000 where id = $1`, [po]);
      t.eq(Number(await t.val(`select unit_price from material_lot where id = $1`, [l1])), 1150, '기안 단가 그대로인 로트는 발주서 값으로');
      t.eq(Number(await t.val(`select unit_price from material_lot where id = $1`, [l2])), 999, '따로 고친 로트는 그대로');
    });
  },
},

{
  id: 'CN-04', expect: '확인',
  name: '진행 중 지시의 개당 자재는 재단 개수로 - 마감 차감과 같은 expected_units (감사 5-8)',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    await as(t, m.admin, () => t.val(`select cut_product_lot($1,$2,$3,0)`, [wo.id, m.fin, 520]));
    const need = await t.val(
      `select sum(qty)::text from material_needs(current_date, current_date + 30)
        where source = 'WO' and source_id = $1 and item_id = $2`, [wo.id, m.pouch]);
    t.eq(Number(need), 520, '파우치(개당 1)는 재단 520 개만큼');
  },
},

{
  id: 'CN-05', expect: '확인',
  name: '배치당 원액(3.2 L)은 지시가 되어도 센다 - 그 지시에 넣은 순량은 빼고, 구성표 줄과 겹치지 않게 (감사 5-9)',
  async run(t) {
    const m = await master(t);
    const tag = Math.random().toString(36).slice(2, 6).toUpperCase();
    const sol = await solutionItem(t, { name: '배치당 원액 CN-05' });
    await t.rows(`update item set batch_use = 3.2 where id = $1`, [sol]);
    const n = 100 + Math.floor(Math.random() * 800);
    const dm = await t.val(
      `insert into device_master (item_id, revision, status, effective_from, verified_by, verified_at, product_code)
       values ($1, $2, 'ACTIVE', current_date, $3, now(), $4) returning id`, [m.fin, `Rev.${n}`, m.admin, 'TF' + tag]);
    const op = await t.val(
      `insert into dmr_operation (device_master_id, seq, code, name, after_cutting)
       values ($1, 1, 'WS-TF-01', '세척', false) returning id`, [dm]);
    const b = await t.val(
      `insert into dmr_bom (operation_id, component_item_id, basis) values ($1,$2,'SHEET_TIER') returning id`, [op, sol]);
    await t.rows(`insert into dmr_bom_tier (dmr_bom_id, min_sheets, max_sheets, qty) values ($1, 1, 30, 1)`, [b]);
    await reverify(t, dm, m.admin);
    const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510' });
    const wo = await t.val(
      `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision, material_lot_id, sheet_count,
                               issued_by_prod, issued_by_qa)
       values (next_number('WORK_ORDER'), next_number('BATCH'), $1, $2, $3, 20, $4, $5) returning id`,
      [dm, `Rev.${n}`, rawLot, m.admin, m.qa]);
    const need = async () => Number(await t.val(
      `select coalesce(sum(qty), 0)::text from material_needs(current_date, current_date + 30)
        where source = 'WO' and source_id = $1 and item_id = $2`, [wo, sol]));
    t.eq(await need(), 3.2, '지시도 배치당 3.2 L (구성표 줄 1 L 와 겹치지 않음)');

    const a = await newMaterialLot(t, m, m.reagent, { qty: 10 });
    const c = await newMaterialLot(t, m, m.reagent2, { qty: 10 });
    const sl = await as(t, m.admin, () => t.val(
      `select make_solution_lot($1, current_date, 5, array[$2,$3]::uuid[], array[1,1]::numeric[])`, [sol, a, c]));
    await as(t, m.worker, async () => {
      const pr = await t.val(
        `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id, started_at)
         values ($1,$2,1,current_date,$3,now()) returning id`, [wo, op, m.worker]);
      await t.rows(`insert into material_issue (process_record_id, material_lot_id, qty, issued_by) values ($1,$2,1,$3)`,
        [pr, sl, m.worker]);
    });
    t.ok(Math.abs(await need() - 2.2) < 1e-9, '넣은 1 L 를 빼고 2.2 L');
  },
},

{
  id: 'CN-06', expect: '확인',
  name: '화면이 같은 모집단 - 원가 빈칸 수 · 로트 표는 정식 · 취소 아닌 배치, 대기열 표본 · 취소 주문 계획 (감사 1-12 · 3-5 · 3-9 · 5-13)',
  async run(t) {
    const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
    const cost = src('app/(admin)/board/cost/page.tsx');
    t.ok(cost.includes("with c as (select c.* from v_process_cost c join work_order wo on wo.id = c.work_order_id")
      && cost.includes("and wo.status <> 'CANCELLED'     -- 배치 표"), '원가 빈칸 · 로트 표 거름');
    const plan = src('lib/order-plan-db.ts');
    t.ok(plan.includes('and not wo_is_research(wo.id) and wo_runs_to_last(wo.id)'), '배치 간격 표본은 끝까지 간 정식 배치');
    t.ok(plan.includes('and (sl.id is null or (sl.cancelled_at is null and so.cancelled_at is null))'), '취소 주문 계획은 자리를 잡지 않는다');
  },
},

];
