// =============================================================================
// 59_off_bom_process_use.mjs - 구성표 밖 자재를 공정 마감 때 재고에서 뺀다 (0200)
// 근거: 사용자 2026-12-03 «총 3통일때 4번까지 돌려지더라고. 그거 계산해서 소비 잡아줘»
//
// 이산화탄소처럼 제조기록서 구성표에 없는 자재가 «빼는 공정» 을 마감할 때 배치 사용량만큼
// 오래된 입고부터 재고 조정(공정 소모)으로 빠지는지, 한 기록에 한 번만인지, 다른 공정에서는
// 빠지지 않는지, 진행 중 지시의 소요가 뺀 만큼 줄어드는지, 이미 투입한 품목은 건너뛰는지(0210) 본다.
//
// 기준정보 한 벌(fixtures)의 표준서는 얼어 있다 (0089). 그래서 자기 제품표준서를 따로 세운다.
// =============================================================================

import { masterData as master, newMaterialLot, reverify } from '../fixtures.mjs';

let SETUP = null;

/* 제품표준서 하나 (제품 코드 TCO2): 초임계(빼는 공정) · 세척(다른 공정, 로트 없는 소모품 한 줄) */
async function setup(t, m) {
  return (SETUP ??= (async () => {
    const co2 = await t.val(
      `insert into item (code, name, type, purchase_uom, usage_uom, conversion, lot_tracked,
                         product_codes, off_bom_qty, off_bom_basis, use_op_code)
       values ('RM-917', '이산화탄소(시험)', 'REAGENT', '병', '병', 1, false,
               '{TCO2}', 0.75, 'BATCH', 'WS-CO-02') returning id`);
    const wipe = await t.val(
      `insert into item (code, name, type, purchase_uom, usage_uom, conversion, lot_tracked)
       values ('PM-917', '와이퍼(시험)', 'PROCESS', 'EA', 'EA', 1, false) returning id`);
    const dm = await t.val(
      `insert into device_master (item_id, revision, status, effective_from, verified_by, verified_at, product_code)
       values ($1, 'Rev.41', 'ACTIVE', current_date, $2, now(), 'TCO2') returning id`, [m.fin, m.admin]);
    const op = async (seq, code, name) => t.val(
      `insert into dmr_operation (device_master_id, seq, code, name, after_cutting)
       values ($1,$2,$3,$4,false) returning id`, [dm, seq, code, name]);
    const sc = await op(1, 'WS-CO-02', '초임계 가공');
    const wash = await op(2, 'WS-CO-03', '세척');
    const b = await t.val(
      `insert into dmr_bom (operation_id, component_item_id, basis) values ($1,$2,'SHEET_TIER') returning id`,
      [wash, wipe]);
    await t.rows(`insert into dmr_bom_tier (dmr_bom_id, min_sheets, max_sheets, qty) values ($1, 1, 30, 1)`, [b]);
    await reverify(t, dm, m.admin);   // 다 세운 뒤에 대조 (0134)
    /* 오래된 입고 0.5 병 · 새 입고 2 병 */
    const lot1 = await newMaterialLot(t, m, co2, { qty: 0.5 });
    const lot2 = await newMaterialLot(t, m, co2, { qty: 2 });
    return { co2, dm, sc, wash, lot1, lot2 };
  })());
}

async function workOrder(t, m, s) {
  const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510' });
  return t.val(
    `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision,
       material_lot_id, sheet_count, issued_by_prod, issued_by_qa)
     values (next_number('WORK_ORDER'), next_number('BATCH'), $1, 'Rev.41', $2, 20, $3, $4)
     returning id`, [s.dm, rawLot, m.admin, m.qa]);
}

async function record(t, m, wo, opId) {
  return t.val(
    `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id)
     values ($1,$2,1,current_date,$3) returning id`, [wo, opId, m.worker]);
}

const stock = (t, s) => t.val(
  `select coalesce(sum(qty_available), 0)::text from material_lot where item_id = $1`, [s.co2]);
const woNeed = (t, s, wo) => t.val(
  `select coalesce(sum(qty), 0)::text from material_needs(current_date, current_date + 30)
    where item_id = $1 and source = 'WO' and source_id = $2`, [s.co2, wo]);

export default [

{
  id: 'OB-01', expect: '확인',
  name: '빼는 공정을 마감하면 배치 사용량(0.75 병)이 오래된 입고부터 재고 조정으로 빠진다',
  async run(t) {
    const m = await master(t);
    const s = await setup(t, m);
    const wo = await workOrder(t, m, s);
    t.eq(Number(await woNeed(t, s, wo)), 0.75, '마감 전 진행 중 지시 소요 0.75');
    await t.setActor(m.admin);
    const pr = await record(t, m, wo, s.sc);
    await t.rows(`select complete_process($1)`, [pr]);
    await t.setActor(null);
    const mv = await t.rows(
      `select ml.id as lot, sm.qty::text, sm.reason_code, sm.work_order_id
         from stock_movement sm join material_lot ml on ml.id = sm.material_lot_id
        where sm.process_record_id = $1 order by ml.lot_no`, [pr]);
    t.eq(mv.length, 2, '두 로트에서');
    t.eq(mv[0].lot, s.lot1, '오래된 입고 먼저');
    t.eq(Number(mv[0].qty), -0.5, '오래된 입고 0.5 전부');
    t.eq(Number(mv[1].qty), -0.25, '나머지 0.25');
    t.ok(mv.every((r) => r.reason_code === '공정 소모' && r.work_order_id === wo), '사유 · 지시');
    t.eq(Number(await stock(t, s)), 1.75, '재고 2.5 → 1.75');
    t.eq(await t.val(`select count(*)::int from material_issue mi join material_lot ml on ml.id = mi.material_lot_id
                       where ml.item_id = $1`, [s.co2]), 0, '투입(제조기록서)에는 남지 않는다');
    t.eq(Number(await woNeed(t, s, wo)), 0, '뺀 만큼 진행 중 지시 소요가 줄어든다');
  },
},

{
  id: 'OB-02', expect: '확인',
  name: '같은 공정 기록을 다시 마감해도 두 번 빼지 않고, 다른 공정 마감은 빼지 않는다',
  async run(t) {
    const m = await master(t);
    const s = await setup(t, m);
    const wo = await workOrder(t, m, s);
    const before = Number(await stock(t, s));
    await t.setActor(m.admin);
    const pr = await record(t, m, wo, s.sc);
    await t.rows(`select complete_process($1)`, [pr]);
    await t.rows(`select complete_process($1)`, [pr]);
    const other = await record(t, m, wo, s.wash);
    await t.rows(`select complete_process($1)`, [other]);
    await t.setActor(null);
    t.eq(Number(await stock(t, s)), before - 0.75, `한 번만 (${before} → ${await stock(t, s)})`);
  },
},

{
  id: 'OB-03', expect: '확인',
  name: '빼는 공정이 비어 있으면 소요 · 알림에만 세고 재고는 그대로다',
  async run(t) {
    const m = await master(t);
    const s = await setup(t, m);
    await t.rows(`update item set use_op_code = null where id = $1`, [s.co2]);
    try {
      const wo = await workOrder(t, m, s);
      const before = Number(await stock(t, s));
      await t.setActor(m.admin);
      const pr = await record(t, m, wo, s.sc);
      await t.rows(`select complete_process($1)`, [pr]);
      await t.setActor(null);
      t.eq(Number(await stock(t, s)), before, '재고 그대로');
      t.eq(Number(await woNeed(t, s, wo)), 0.75, '소요에는 남는다');
    } finally {
      await t.setActor(null);
      await t.rows(`update item set use_op_code = 'WS-CO-02' where id = $1`, [s.co2]);
    }
  },
},

{
  id: 'OB-04', expect: '확인',
  name: '[0210] 그 기록에 같은 품목을 투입으로 이미 넣었으면 마감 때 또 빼지 않는다',
  async run(t) {
    const m = await master(t);
    const s = await setup(t, m);
    const wo = await workOrder(t, m, s);
    await t.setActor(m.admin);
    const pr = await record(t, m, wo, s.sc);
    const lot = await newMaterialLot(t, m, s.co2, { qty: 1 });
    await t.rows(`insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
                  values ($1, $2, 0.75, $3)`, [pr, lot, m.admin]);
    const before = Number(await stock(t, s));
    await t.rows(`select complete_process($1)`, [pr]);
    await t.setActor(null);
    t.eq(await t.val(`select count(*)::int from stock_movement where process_record_id = $1`, [pr]), 0,
      '공정 소모 줄이 없다');
    t.eq(Number(await stock(t, s)), before, '투입 뒤 재고 그대로');
  },
},

{
  id: 'OB-05', expect: '확인',
  name: '[D-02] 마감 뒤에 같은 품목을 투입하면 앞서 뺀 공정 소모가 그만큼 되돌아가 재고는 한 번만 빠진다',
  async run(t) {
    const m = await master(t);
    const s = await setup(t, m);
    const wo = await workOrder(t, m, s);
    const paper = await newMaterialLot(t, m, s.co2, { qty: 2 });   // 종이에 적은 로트
    const before = Number(await stock(t, s));
    await t.setActor(m.admin);
    const pr = await record(t, m, wo, s.sc);
    await t.rows(`select complete_process($1)`, [pr]);
    t.eq(Number(await stock(t, s)), before - 0.75, '마감 때 공정 소모 0.75');
    /* 공정 소모(0.75)보다 많이 투입해도 되돌리는 것은 뺀 만큼까지 */
    await t.rows(`insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
                  values ($1, $2, 1, $3)`, [pr, paper, m.admin]);
    t.eq(Number(await stock(t, s)), before - 1, `투입 1 뒤 재고는 1 만 빠진다 (지금 ${before} → ${await stock(t, s)})`);
    const use = await t.val(
      `select coalesce(-sum(sm.qty), 0)::text from stock_movement sm
        where sm.process_record_id = $1 and sm.reason_code = '공정 소모'`, [pr]);
    t.eq(Number(use), 0, '그 기록의 공정 소모 순량 0');
    const back = await t.rows(
      `select sm.qty::text, sm.work_order_id, sm.reason_detail from stock_movement sm
        where sm.process_record_id = $1 and sm.qty > 0`, [pr]);
    t.ok(back.length > 0 && back.every((r) => r.work_order_id === wo && /투입으로 갈음/.test(r.reason_detail ?? '')),
      '되돌린 줄은 같은 지시 · «투입으로 갈음»');
    t.eq(Number(await t.val(
      `select coalesce(sum(qty), 0)::text from v_material_use where work_order_id = $1 and item_id = $2`,
      [wo, s.co2])), 1, '지시가 쓴 양은 투입 1 하나');
    /* 다시 마감해도, 한 번 더 투입해도 공정 소모가 다시 생기거나 더 되돌지 않는다 */
    await t.rows(`select complete_process($1)`, [pr]);
    await t.rows(`insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
                  values ($1, $2, 0.5, $3)`, [pr, paper, m.admin]);
    await t.setActor(null);
    t.eq(Number(await stock(t, s)), before - 1.5, '다시 마감 · 두 번째 투입 뒤 재고 = 투입 합 1.5 만 빠짐');
  },
},

{
  id: 'OB-06', expect: '확인',
  name: '[D-02] 공정 소모가 바닥낸 바로 그 로트를 기록서대로 투입해도 막히지 않는다',
  async run(t) {
    const m = await master(t);
    const s = await setup(t, m);
    const box = await t.val(
      `insert into item (code, name, type, purchase_uom, usage_uom, conversion, lot_tracked,
                         product_codes, off_bom_qty, off_bom_basis, use_op_code)
       values ('PM-918', '제품박스(시험)', 'PACK', 'EA', 'EA', 1, true,
               '{TCO2}', 3, 'BATCH', 'WS-CO-02') returning id`);
    try {
      const only = await newMaterialLot(t, m, box, { qty: 3 });
      const wo = await workOrder(t, m, s);
      await t.setActor(m.admin);
      const pr = await record(t, m, wo, s.sc);
      await t.rows(`select complete_process($1)`, [pr]);
      t.eq(Number(await t.val(`select qty_available::text from material_lot where id = $1`, [only])), 0,
        '마감 때 공정 소모로 그 로트가 바닥났다');
      await t.rows(`insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
                    values ($1, $2, 3, $3)`, [pr, only, m.admin]);
      await t.setActor(null);
      const lot = await t.rows(`select qty_available::text, status from material_lot where id = $1`, [only]);
      t.eq(Number(lot[0].qty_available), 0, '투입 뒤에도 0 (두 번 빠지지 않았고 막히지도 않았다)');
      t.eq(lot[0].status, 'CONSUMED', '다 쓴 로트');
    } finally {
      await t.setActor(null);
      await t.rows(`update item set use_op_code = null where id = $1`, [box]);
    }
  },
},

{
  id: 'OB-07', expect: '확인',
  name: '[D-02] 투입을 넣었다가 다 반납한(순량 0) 품목은 마감 때 공정 소모로 빠진다',
  async run(t) {
    const m = await master(t);
    const s = await setup(t, m);
    const wo = await workOrder(t, m, s);
    const lot = await newMaterialLot(t, m, s.co2, { qty: 1 });
    const before = Number(await stock(t, s));
    await t.setActor(m.admin);
    const pr = await record(t, m, wo, s.sc);
    const mi = await t.val(`insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
                             values ($1, $2, 0.75, $3) returning id`, [pr, lot, m.admin]);
    await t.rows(`insert into stock_movement (material_lot_id, type, qty, work_order_id, material_issue_id,
                                              reason_code, reason_detail, registered_by)
                  values ($1, 'RETURN', 0.75, $2, $3, '계량오차', '잘못 넣음', $4)`, [lot, wo, mi, m.admin]);
    await t.rows(`select complete_process($1)`, [pr]);
    await t.setActor(null);
    t.eq(Number(await stock(t, s)), before - 0.75, `되돌린 투입은 없는 것으로 보고 0.75 를 뺀다 (${before} → ${await stock(t, s)})`);
  },
},

];
