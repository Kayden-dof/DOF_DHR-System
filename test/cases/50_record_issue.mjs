// =============================================================================
// 50_record_issue.mjs - 기록 · 투입 대조 (0194)
// 근거: 겹침 · 끊김 점검 H (사용자 2026-11-30 «H 진행»).
//   10  기록서에 적은 로트가 투입에 없으면 알린다 (br_unissued_lots · 확인해 볼 항목 «기록서 ≠ 투입»)
//   22  개당 자재의 개수는 expected_units 한 곳
//   23  «사용 안 함 · 품목» 사유는 그 품목만 빼고 로트 없는 소모품을 자동 투입한다
// =============================================================================

import { masterData as master, newMaterialLot, newWorkOrder, reverify } from '../fixtures.mjs';

let seq = 0;
let DOC = null;
const doc = (t, m) => (DOC ??= t.val(
  `insert into mfg_doc (product_code, op_code, kind, doc_no, title, revision, registered_by, form)
   values ('RI-TEST', 'WS-DX2401-03', 'BR', 'F706-RI-01', '대조 시험 기록서', 'Rev.00', $1,
           '{"page":{"w":842,"h":595},"pages":[{"texts":[],"tables":[]}]}'::jsonb)
   returning id`, [m.admin]));

const lotNo = (t, id) => t.val(`select lot_no from material_lot where id = $1`, [id]);

export default [

{
  id: 'RI-01', expect: '확인',
  name: '기록서에 적었는데 투입이 없는 로트를 짚고, 투입하면 사라진다 - 투입한 로트 · 원재료는 짚지 않는다',
  async run(t) {
    const m = await master(t);
    const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510', qty: 50 });
    const wo = await newWorkOrder(t, m, { rawLot, sheets: 20 });
    const used = await newMaterialLot(t, m, m.reagent, { qty: 20 });
    const other = await newMaterialLot(t, m, m.reagent, { qty: 20 });

    await t.setActor(m.admin);
    const pr = await t.val(
      `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id)
       values ($1,$2,1,current_date,$3) returning id`, [wo.id, m.ops['WS-DX2401-03'], m.worker]);
    const issue = (lot) => t.rows(
      `insert into material_issue (process_record_id, material_lot_id, qty, issued_by) values ($1,$2,1,$3)`,
      [pr, lot, m.admin]);
    await issue(used);
    const d = await doc(t, m);
    const put = (field, value) => t.rows(
      `insert into br_entry (process_record_id, doc_id, field, value, entered_by) values ($1,$2,$3,$4,$5)`,
      [pr, d, field, value, m.admin]);
    await put('p0t0r0c1', await lotNo(t, used));
    await put('p0t0r1c1', `${await lotNo(t, other)} · 0.8 통`);
    await put('p0t0r2c1', await lotNo(t, rawLot));
    await t.setActor(null);

    const un = async () => (await t.rows(
      `select material_lot_id::text as id from br_unissued_lots($1)`, [pr])).map((r) => r.id);
    const flags = async () => (await t.rows(`select kind, detail, ref from review_flags($1)`, [wo.id]))
      .filter((r) => r.kind === '기록서 ≠ 투입');
    t.eq(JSON.stringify(await un()), JSON.stringify([other]), '투입이 없는 로트만');
    const f = await flags();
    t.eq(f.length, 1, '확인해 볼 항목 한 줄');
    t.eq(f[0].ref, await lotNo(t, other), 'ref 는 그 로트번호 (칸 표시가 쓴다)');

    await t.setActor(m.admin);
    await issue(other);
    await t.setActor(null);
    t.eq((await un()).length, 0, '투입하면 사라진다');
    t.eq((await flags()).length, 0, '확인해 볼 항목도');
  },
},

{
  id: 'RI-02', expect: '확인',
  name: '«사용 안 함 · 품목» 사유는 그 품목만 빼고 로트 없는 소모품을 자동 투입한다 - 다른 사유는 건너뛴다',
  async run(t) {
    const m = await master(t);
    seq += 1;
    const mk = (code, name) => t.val(
      `insert into item (code, name, type, purchase_uom, usage_uom, conversion, lot_tracked)
       values ($1,$2,'PROCESS','EA','EA',1,false) returning id`, [code, name]);
    const a = await mk(`PM-9RA${seq}`, `시험 소모품 A${seq}`);
    const b = await mk(`PM-9RB${seq}`, `시험 소모품 B${seq}`);
    const dm = await t.val(
      `insert into device_master (item_id, revision, status, effective_from, verified_by, verified_at, sheet_min, sheet_max)
       values ($1, $2, 'ACTIVE', current_date, $3, now(), 1, 30) returning id`, [m.fin, `RI-${seq}`, m.admin]);
    const op = await t.val(
      `insert into dmr_operation (device_master_id, seq, code, name, after_cutting)
       values ($1,1,$2,'시험 포장',false) returning id`, [dm, `WS-RI-${seq}`]);
    for (const [item, qty] of [[a, 3], [b, 2]]) {
      const bom = await t.val(
        `insert into dmr_bom (operation_id, component_item_id, basis) values ($1,$2,'SHEET_TIER') returning id`, [op, item]);
      await t.rows(`insert into dmr_bom_tier (dmr_bom_id, min_sheets, max_sheets, qty) values ($1,1,30,$2)`, [bom, qty]);
    }
    await reverify(t, dm, m.admin);
    await newMaterialLot(t, m, a, { qty: 100 });
    await newMaterialLot(t, m, b, { qty: 100 });

    const run = async (reason) => {
      const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510' });
      await t.setActor(m.admin);
      try {
        const wo = await t.val(
          `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision, material_lot_id,
             sheet_count, issued_by_prod, issued_by_qa)
           values (next_number('WORK_ORDER'), next_number('BATCH'), $1, $2, $3, 20, $4, $5) returning id`,
          [dm, `RI-${seq}`, rawLot, m.admin, m.qa]);
        const pr = await t.val(
          `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id, no_material_reason)
           values ($1,$2,1,current_date,$3,$4) returning id`, [wo, op, m.worker, reason]);
        await t.rows(`select complete_process($1)`, [pr]);
        const got = Object.fromEntries((await t.rows(
          `select ml.item_id::text as item, sum(mi.qty)::float8 as qty from material_issue mi
             join material_lot ml on ml.id = mi.material_lot_id where mi.process_record_id = $1 group by 1`, [pr]))
          .map((r) => [r.item, r.qty]));
        return { a: got[a] ?? 0, b: got[b] ?? 0 };
      } finally {
        await t.setActor(null);
      }
    };

    t.eq(await run(null), { a: 3, b: 2 }, '사유 없음 - 둘 다');
    t.eq(await run(`사용 안 함 · 시험 소모품 B${seq}`), { a: 3, b: 0 }, '«-» 로 적은 B 만 빠진다');
    t.eq(await run('해당 공정 미실시'), { a: 0, b: 0 }, '다른 사유는 건너뛴다');
  },
},

{
  id: 'RI-03', expect: '확인',
  name: '개당 자재의 개수 - 제품 로트면 생산 + 재포장, 없으면 재단 개수, 그것도 없으면 예정 개수',
  async run(t) {
    const m = await master(t);
    const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510', qty: 50 });
    const wo = await newWorkOrder(t, m, { rawLot, sheets: 20 });
    const units = (lot = null, rework = 0) => t.val(`select expected_units($1, $2, $3)`, [wo.id, lot, rework]);
    t.eq(await units(), 0, '예정도 재단도 없으면 0');

    await t.setActor(m.admin);
    await t.rows(`update work_order set planned_units = 30 where id = $1`, [wo.id]);
    await t.setActor(null);
    t.eq(await units(), 30, '예정 개수');

    await t.setActor(m.admin);
    const reagentLot = await newMaterialLot(t, m, m.reagent, { qty: 20 });
    const pr = await t.val(
      `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id)
       values ($1,$2,1,current_date,$3) returning id`, [wo.id, m.ops['WS-DX2401-03'], m.worker]);
    await t.rows(
      `insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
       values ($1,$2,(select required_qty($3,$4,20,0)),$5)`, [pr, reagentLot, m.ops['WS-DX2401-03'], m.reagent, m.admin]);
    await t.rows(`select complete_process($1)`, [pr]);
    const lot = await t.val(`select cut_product_lot($1,$2,10,0)`, [wo.id, m.fin]);
    await t.setActor(null);

    t.eq(await units(), 10, '재단했으면 재단 개수');
    t.eq(await units(lot, 2), 12, '제품 로트는 생산 + 재포장');
  },
},

];
