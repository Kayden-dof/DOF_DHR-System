// =============================================================================
// 56_research_lot.mjs - 연구용 시약 로트 (0198)
// 근거: 사용자 2026-12-01 «시험용 샘플의 경우에는 부자재도 적합이 난 부자재를 사용할게 아니라 연구용 시약을 사용할거라서
//       재고 한도가 없는 연구용 샘플 로트 번호도 하나 있으면 좋을거 같은데» · 12-02 «품목마다 (권고)» · «연구용 배치의
//       소모품은 재고 제한이 없는걸로 해줘요 무제한 재고로» · «연구용 샘플 생산 비용은 별도로 계산해주고» · 값은 «최근 입고 단가»
//
// 품목마다 무제한 «연구용» 로트(RS-품목코드). 연구용 배치만 쓰고, 써도 재고가 그대로다. 정식은 하나도 바뀌지 않는다.
// =============================================================================

import { masterData as master, newMaterialLot, newWorkOrder, reverify } from '../fixtures.mjs';
import { solutionItem } from './16_solution.mjs';

/** 연구용 지시 하나 (53 과 같은 모양). 끝 공정은 기본값(재단) 또는 endCode */
async function researchWo(t, m, { endCode = null } = {}) {
  await reverify(t, m.dm, m.admin);
  const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510' });
  const id = await t.val(
    `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision,
       material_lot_id, sheet_count, issued_by_prod, issued_by_qa, purpose, end_operation_id)
     values (next_number('WORK_ORDER'), next_number('BATCH'), $1, 'Rev.02', $2, 20, $3, $4, 'RND', $5)
     returning id`, [m.dm, rawLot, m.admin, m.qa, endCode ? m.ops[endCode] : null]);
  return { id };
}

/** 열린 공정 기록 하나 (작업자 갑) */
function openRecord(t, m, woId, opCode) {
  return t.val(
    `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id, started_at)
     values ($1,$2,1,current_date,$3,now()) returning id`, [woId, m.ops[opCode], m.worker]);
}

/** 그 품목의 연구용 로트 (없으면 만든다) */
async function rsLot(t, m, itemId) {
  await t.setActor(m.admin);
  try { return await t.val(`select research_lot_for($1)::text`, [itemId]); }
  finally { await t.setActor(null); }
}

/** 작업자 갑이 투입한다 (본인 기록만 - 0082) */
async function issue(t, m, pr, lot, qty) {
  await t.setActor(m.worker);
  try {
    return await t.val(
      `insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
       values ($1,$2,$3,$4) returning id`, [pr, lot, qty, m.worker]);
  } finally { await t.setActor(null); }
}

const lotRow = (t, id) => t.one(
  `select lot_no, qty_available::float8 as qty, status::text as status, coa_no, supplier_id, is_research
     from material_lot where id = $1`, [id]);

export default [

{
  id: 'RL-01', expect: '확인',
  name: '연구용 로트는 품목마다 하나 (RS-품목코드) · 성적서 · 공급자 · 수량 없이 · 원재료 · 완제품에는 두지 않는다',
  async run(t) {
    const m = await master(t);
    const a = await rsLot(t, m, m.reagent);
    t.eq(await rsLot(t, m, m.reagent), a, '두 번 불러도 같은 로트');
    t.eq(await lotRow(t, a),
      { lot_no: 'RS-RG-001', qty: 0, status: 'AVAILABLE', coa_no: null, supplier_id: null, is_research: true },
      '연구용 로트 모양');
    await t.rejects(() => rsLot(t, m, m.raw), { message: '연구용 로트를 둘 수 없는 품목' });
    await t.rejects(() => rsLot(t, m, m.fin), { message: '연구용 로트를 둘 수 없는 품목' });
  },
},

{
  id: 'RL-02', expect: '거부',
  name: '연구용 로트는 정식 배치에 투입하지 못한다',
  async run(t) {
    const m = await master(t);
    const s = await newWorkOrder(t, m);
    const pr = await openRecord(t, m, s.id, 'WS-DX2401-03');
    const lot = await rsLot(t, m, m.reagent);
    await t.rejects(() => issue(t, m, pr, lot, 1), { message: '연구용 샘플 배치에만' });
  },
},

{
  id: 'RL-03', expect: '확인',
  name: '연구용 배치에 연구용 로트를 투입 · 정정 · 반납해도 재고 수량과 상태가 그대로 (한도 없음)',
  async run(t) {
    const m = await master(t);
    const r = await researchWo(t, m);
    const pr = await openRecord(t, m, r.id, 'WS-DX2401-03');
    const lot = await rsLot(t, m, m.reagent);
    const mi = await issue(t, m, pr, lot, 7);
    t.eq((await lotRow(t, lot)).qty, 0, '투입 뒤 수량 그대로');
    await t.setActor(m.worker);
    try {
      await t.rows(`select amend_material_issue($1,$2,$3)`, [mi, 9, '계량값을 잘못 읽음']);
      t.eq(Number(await t.val(`select qty from material_issue where id = $1`, [mi])), 9, '정정은 적힌다');
      await t.rows(`select return_material_issue($1,$2,$3)`, [mi, 2, '남은 시약 반납']);
    } finally { await t.setActor(null); }
    t.eq(await lotRow(t, lot),
      { lot_no: 'RS-RG-001', qty: 0, status: 'AVAILABLE', coa_no: null, supplier_id: null, is_research: true },
      '정정 · 반납 뒤에도 수량 · 상태 그대로');
  },
},

{
  id: 'RL-04', expect: '확인',
  name: '연구용 로트 투입으로 공정 마감(S05)이 된다',
  async run(t) {
    const m = await master(t);
    const r = await researchWo(t, m);
    const pr = await openRecord(t, m, r.id, 'WS-DX2401-03');
    await issue(t, m, pr, await rsLot(t, m, m.reagent), 2);
    await t.setActor(m.worker);
    try { await t.rows(`select complete_process($1)`, [pr]); } finally { await t.setActor(null); }
    t.ok(await t.val(`select ended_at is not null from process_record where id = $1`, [pr]), '마감됨');
  },
},

{
  id: 'RL-05', expect: '거부',
  name: '연구용 로트는 발주에 잇지 못하고 원액 제조 원료가 되지 못한다',
  async run(t) {
    const m = await master(t);
    const lot = await rsLot(t, m, m.reagent);
    await t.setActor(m.admin);
    try {
      await t.rejects(() => t.rows(`update material_lot set purchase_order_id = gen_random_uuid() where id = $1`, [lot]),
        { message: '연구용' });
      const sol = await solutionItem(t, { name: '연구 시험 PBS' });
      await t.rejects(() => t.val(
        `select make_solution_lot($1, current_date, 5, array[$2]::uuid[], array[1]::numeric[])`, [sol, lot]),
        { message: '연구용' });
    } finally { await t.setActor(null); }
  },
},

{
  id: 'RL-06', expect: '확인',
  name: '연구용 배치의 공정 마감은 로트 없이 쓰는 소모품을 정식 재고 대신 그 품목의 연구용 로트에서 투입한다',
  async run(t) {
    const m = await master(t);
    await t.rows(`update item set lot_tracked = false where id = $1`, [m.reagent2]);   // 28 CS 와 같은 방식
    try {
      const stock = () => t.val(
        `select coalesce(sum(qty_available), 0)::float8 from material_lot where item_id = $1 and not is_research`, [m.reagent2]);
      const before = await stock();
      const r = await researchWo(t, m);
      await t.setActor(m.admin);
      const pr = await t.val(
        `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id, started_at)
         values ($1,$2,1,current_date,$3, now() - interval '5 minutes') returning id`, [r.id, m.ops['WS-DX2401-04'], m.worker]);
      await t.setActor(m.worker);
      await t.rows(`select complete_process_at($1, now())`, [pr]);
      await t.setActor(null);
      t.eq(await t.rows(
        `select ml.lot_no, mi.qty::float8 as qty from material_issue mi join material_lot ml on ml.id = mi.material_lot_id
          where mi.process_record_id = $1`, [pr]),
        [{ lot_no: 'RS-RG-002', qty: 2 }], '연구용 로트에서 소요량(20장 → 2통) 한 줄');
      t.eq(await stock(), before, '정식 재고 그대로');
    } finally {
      await t.setActor(null);
      await t.rows(`update item set lot_tracked = true where id = $1`, [m.reagent2]);
    }
  },
},

{
  id: 'RL-07', expect: '확인',
  name: '연구용 배치의 라벨 출력은 그 라벨 재고를 정식 재고에서 빼지 않는다 (정식 배치는 뺀다)',
  async run(t) {
    const m = await master(t);
    const label = await t.val(
      `insert into item (code, name, type, purchase_uom, usage_uom, conversion, print_op_code, print_consumes)
       values ('LB-RL07', '연구 시험 라벨', 'PACK', 'EA', 'EA', 1, 'WS-DX2401-03', true) returning id`);
    const lot = await newMaterialLot(t, m, label, { qty: 10 });
    const print = async (woId) => {
      const pr = await openRecord(t, m, woId, 'WS-DX2401-03');
      await t.rows(`insert into label_print (process_record_id, label_item_id, qty, recorded_by) values ($1,$2,3,$3)`,
        [pr, label, m.worker]);
    };
    const left = async () => Number(await t.val(`select qty_available from material_lot where id = $1`, [lot]));
    await print((await researchWo(t, m)).id);
    t.eq(await left(), 10, '연구용 배치 출력 뒤 그대로');
    await print((await newWorkOrder(t, m)).id);
    t.eq(await left(), 7, '정식 배치 출력은 3 줄어든다');
  },
},

{
  id: 'RL-08', expect: '확인',
  name: '연구용 로트는 자재 재고 · 자재 지출 뷰에 나오지 않는다',
  async run(t) {
    const m = await master(t);
    const item = await t.val(
      `insert into item (code, name, type, purchase_uom, usage_uom, conversion) values ('RG-RL08', '연구 시험 시약 8', 'REAGENT', '통', '통', 1) returning id`);
    await rsLot(t, m, item);
    t.eq(await t.val(`select lot_count::int from v_material_stock where item_id = $1`, [item]), 0, '재고 로트 수 0');
    t.eq(await t.val(`select count(*)::int from v_material_spend where item_id = $1`, [item]), 0, '지출 줄 없음');
  },
},

{
  id: 'RL-09', expect: '확인',
  name: '자재 소요는 진행 중인 연구용 배치의 구성표 소요를 세지 않는다 (정식 배치는 센다)',
  async run(t) {
    const m = await master(t);
    const need = (woId) => t.val(
      `select count(*)::int from material_needs(current_date, current_date + 3) where source = 'WO' and source_id = $1`, [woId]);
    t.eq(await need((await researchWo(t, m)).id), 0, '연구용 배치 소요 없음');
    t.ok(await need((await newWorkOrder(t, m)).id) > 0, '정식 배치 소요는 있다');
  },
},

{
  id: 'RL-10', expect: '확인',
  name: '연구용 투입 값 = 작업일 기준 같은 품목 최근 입고 단가 · 뒤에 들어온 입고는 지난 배치를 바꾸지 않는다 · 직접 적은 단가가 이긴다 · 입고 단가가 없으면 0',
  async run(t) {
    const m = await master(t);
    const mk = (code) => t.val(
      `insert into item (code, name, type, purchase_uom, usage_uom, conversion) values ($1, $1, 'REAGENT', '통', '통', 1) returning id`, [code]);
    const received = (item, price, days) => t.val(
      `insert into material_lot (item_id, lot_no, supplier_id, supplier_lot_no, coa_no, coa_date,
         received_at, registered_by, qty_received, qty_available, unit_price)
       values ($1, next_number('MATERIAL_LOT'), $2, 'SL', 'COA', current_date,
               now() + make_interval(days => $3::int), $4, 10, 10, $5) returning id`, [item, m.supplier, days, m.admin, price]);
    const a = await mk('RG-RL10A');
    const b = await mk('RG-RL10B');
    await received(a, 1000, -2);

    const r = await researchWo(t, m);
    const pr = await openRecord(t, m, r.id, 'WS-DX2401-03');
    await issue(t, m, pr, await rsLot(t, m, a), 3);
    await issue(t, m, pr, await rsLot(t, m, b), 2);           // 입고 단가가 없는 품목 - 0
    const cost = async () => Number(await t.val(`select pre_cut_cost from v_batch_cost where work_order_id = $1`, [r.id]));
    t.eq(await cost(), 3000, '3 x 최근 입고 단가 1000');

    await received(a, 2000, 1);                                // 작업일 뒤에 들어온 입고
    t.eq(await cost(), 3000, '뒤에 들어온 입고는 지난 배치를 바꾸지 않는다');

    await t.setActor(m.admin);
    await t.rows(`update material_lot set unit_price = 500 where id = $1`, [await rsLot(t, m, a)]);
    await t.setActor(null);
    t.eq(await cost(), 1500, '연구용 로트에 직접 적은 단가가 이긴다');
  },
},

{
  id: 'RL-11', expect: '확인',
  name: '원액(20X PBS 같은) 품목도 연구용 로트를 두고 연구용 배치가 쓴다 - 제조일 없이 · 재고 그대로 (최종 검토 I-1)',
  async run(t) {
    const m = await master(t);
    const sol = await solutionItem(t, { name: '연구 시험 원액 11' });
    const lot = await rsLot(t, m, sol);
    t.eq((await lotRow(t, lot)).is_research, true, '원액 품목의 연구용 로트');
    t.eq(await t.val(`select made_on from material_lot where id = $1`, [lot]), null, '제조일 없음');
    const r = await researchWo(t, m);
    const pr = await openRecord(t, m, r.id, 'WS-DX2401-05');
    await issue(t, m, pr, lot, 0.8);
    t.eq((await lotRow(t, lot)).qty, 0, '투입해도 재고 그대로');
  },
},

];
