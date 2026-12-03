// =============================================================================
// 64_issue_net_one.mjs - 투입 순량 한 셈 (0204 · 연결 감사 묶음 C)
// 근거: 사용자 2026-12-03 «전체 연결이 어떻게 되어있는지 전수 감사를 해서 서로간의 데이터 연결이 끊이지 않도록
//       연결해놔줄것»
//
// 투입의 정본은 반납을 뺀 순량(v_issue_net)이다. 검토 플래그 · 최소 재고 제안 · 추적 화면 · 인쇄가 같은 셈을
// 쓰는지, 최소 재고선이 지난 개정을 빼고 구성표 밖 자재를 세는지 본다.
// =============================================================================

import { readFileSync } from 'node:fs';
import { masterData as master, newMaterialLot, newWorkOrder, reverify } from '../fixtures.mjs';

async function as(t, who, fn) {
  await t.setActor(who);
  try { return await fn(); } finally { await t.setActor(null); }
}

const record = (t, m, woId) => t.val(
  `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id, started_at)
   values ($1,$2,1,current_date,$3,now()) returning id`, [woId, m.ops['WS-DX2401-03'], m.worker]);
const issue = (t, m, pr, lot, qty) => t.val(
  `insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
   values ($1,$2,$3,$4) returning id`, [pr, lot, qty, m.worker]);
const flags = async (t, wo, kind, needle) => (await t.rows(
  `select detail from review_flags($1) where kind = $2`, [wo, kind])).map((r) => r.detail).filter((d) => d.includes(needle));

export default [

{
  id: 'IN-01', expect: '확인',
  name: '검토 «기한 경과» 는 다 되돌린 투입 줄을 짚지 않는다 - 종이 · 현장 화면에 없는 줄 (감사 1-10 · 2-9)',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    const back = await newMaterialLot(t, m, m.reagent, { qty: 5, expiry: '2020-01-01', lot_no: 'IN-BACK-01' });
    const kept = await newMaterialLot(t, m, m.reagent, { qty: 5, expiry: '2020-01-01', lot_no: 'IN-KEPT-01' });
    await as(t, m.worker, async () => {
      const pr = await record(t, m, wo.id);
      const mi = await issue(t, m, pr, back, 2);
      await t.rows(`select return_material_issue($1, 2, '잘못 고름')`, [mi]);
      await issue(t, m, pr, kept, 1);
    });
    t.eq((await flags(t, wo.id, '기한 경과', 'IN-BACK-01')).length, 0, '다 되돌린 줄은 짚지 않는다');
    t.eq((await flags(t, wo.id, '기한 경과', 'IN-KEPT-01')).length, 1, '남은 줄은 짚는다');
  },
},

{
  id: 'IN-02', expect: '확인',
  name: '쓴 양 한 곳(v_material_use) - 투입 순량 + 공정 소모, 최소 재고 제안이 그것을 읽는다 (감사 1-6)',
  async run(t) {
    const m = await master(t);
    const tag = Math.random().toString(36).slice(2, 7).toUpperCase();
    const it = await t.val(
      `insert into item (code, name, type, purchase_uom, usage_uom, conversion, lead_days)
       values ($1, '순량 시약', 'REAGENT', 'g', 'g', 1, 14) returning id`, ['RM-N' + tag]);
    const lot = await newMaterialLot(t, m, it, { qty: 500 });
    const wo = await newWorkOrder(t, m);
    await as(t, m.worker, async () => {
      const pr = await record(t, m, wo.id);
      const mi = await issue(t, m, pr, lot, 100);
      await t.rows(`select return_material_issue($1, 40, '남음')`, [mi]);
    });
    await as(t, m.admin, () => t.rows(
      `insert into stock_movement (material_lot_id, type, qty, work_order_id, reason_code, reason_detail, registered_by)
       values ($1, 'ADJUSTMENT', -30, $2, '공정 소모', '시험', $3)`, [lot, wo.id, m.admin]));
    t.eq(Number(await t.val(`select sum(qty) from v_material_use where item_id = $1`, [it])), 90, '60 + 30');

    await t.val(`select suggest_min_stock(90)`);
    const r = await t.one(`select min_stock_auto::numeric as a, min_stock_basis as b from item where id = $1`, [it]);
    /* 90 / 90일 x 14일 x 1.5 = 21. 총 투입(100)이면 24, 순량만(60)이면 14 */
    t.eq(Number(r.a), 21, `제안값은 순량 + 공정 소모로 (${r.b})`);
    t.ok(/사용량 90(\.0+)? g/.test(r.b ?? ''), `근거에 쓴 양 90 (${r.b})`);
  },
},

{
  id: 'IN-03', expect: '확인',
  name: '최소 재고선 - 구성표 밖 자재는 배치 사용량 x 4, 지난 개정에만 있는 구성표 품목은 세지 않는다 (감사 5-10 · 5-11)',
  async run(t) {
    const m = await master(t);
    const tag = Math.random().toString(36).slice(2, 6).toUpperCase();
    const pc = 'TN' + tag;
    const mk = (code, name, type, uom, extra = {}) => t.val(
      `insert into item (code, name, type, purchase_uom, usage_uom, conversion, lot_tracked,
                         product_codes, off_bom_qty, off_bom_basis)
       values ($1, $2, $3::item_type, $4, $4, 1, $5, $6, $7, $8) returning id`,
      [code, name, type, uom, extra.lot ?? true, extra.pc ?? null, extra.off ?? null, extra.basis ?? null]);
    const co2 = await mk('RM-C' + tag, '이산화탄소(시험)', 'REAGENT', '병', { lot: false, pc: [pc], off: 0.75, basis: 'BATCH' });
    const oldOnly = await mk('RM-O' + tag, '옛 개정 시약', 'REAGENT', 'g');
    const curOnly = await mk('RM-K' + tag, '현행 시약', 'REAGENT', 'g');

    const dm = async (rev, ago) => t.val(
      `insert into device_master (item_id, revision, status, effective_from, verified_by, verified_at, product_code)
       values ($1, $2, 'ACTIVE', current_date - $3::int, $4, now(), $5) returning id`, [m.fin, rev, ago, m.admin, pc]);
    const tier = async (d, code, it, qty) => {
      const op = await t.val(
        `insert into dmr_operation (device_master_id, seq, code, name, after_cutting)
         values ($1, 1, $2, '세척', false) returning id`, [d, code]);
      const b = await t.val(
        `insert into dmr_bom (operation_id, component_item_id, basis) values ($1,$2,'SHEET_TIER') returning id`, [op, it]);
      await t.rows(`insert into dmr_bom_tier (dmr_bom_id, min_sheets, max_sheets, qty) values ($1, 1, 30, $2)`, [b, qty]);
      await reverify(t, d, m.admin);
    };
    const n = 100 + Math.floor(Math.random() * 800);
    const oldDm = await dm(`Rev.${n}`, 30);
    await tier(oldDm, 'WS-TN-01', oldOnly, 5);
    const curDm = await dm(`Rev.${n + 1}`, 1);
    await tier(curDm, 'WS-TN-02', curOnly, 5);
    t.eq(await t.val(`select dm_is_current($1)`, [oldDm]), false, '옛 개정은 현행이 아니다');

    await t.val(`select suggest_min_stock(90)`);
    const line = (id) => t.one(`select min_stock::numeric as s, min_stock_basis as b from item where id = $1`, [id]);
    const c = await line(co2);
    t.eq(Number(c.s), 3, '이산화탄소 0.75 병 x 4 배치');
    t.ok(/구성표 밖 0\.75 배치당/.test(c.b ?? ''), '근거에 구성표 밖 사용량');
    t.eq(Number((await line(curOnly)).s), 20, '현행 판 구성표 품목 5 x 4');
    t.eq((await line(oldOnly)).s, null, '지난 개정에만 있는 품목은 선을 잡지 않는다');
  },
},

{
  id: 'IN-04', expect: '확인',
  name: '화면 · 인쇄가 같은 순량을 읽는다 - 추적 인쇄 원료 · 추적 화면 · 기록 목록 «투입 n건» · 적으면 바로 투입 (감사 1-2 · 1-3 · 1-13 · 1-18)',
  async run(t) {
    const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
    t.ok(src('app/print/trace/page.tsx').includes('from v_solution_input v'), '추적 인쇄 원료는 되돌림을 뺀 원액 원료');
    const tr = src('app/(admin)/trace/[kind]/[id]/page.tsx');
    t.ok(tr.includes('left join v_issue_net n on n.material_lot_id = vi.solution_lot_id and n.net_qty > 0')
      && tr.includes('join v_issue_net n on n.material_issue_id = mi.id and n.net_qty > 0'), '추적 화면 두 질의가 순량');
    t.ok(src('app/(admin)/production/[id]/page.tsx').includes('from v_issue_net n'), '기록 목록 투입 건수가 순량');
    t.ok(src('lib/auto-issue.ts').includes('n.net_qty > 0'), '적으면 바로 투입의 «이미 넣었나» 가 순량');
    const sql = src('db/migrations/0204_issue_net_one.sql');
    t.ok(sql.includes('from v_material_use u') && sql.includes('not u.is_research'), '소요 · 제안이 같은 쓴 양, 연구용 빼고');
  },
},

{
  id: 'IN-05', expect: '확인',
  name: '최소 재고선 - 제품 개수로 쓰는 공정 자재(레진 리본)는 제품 2,000개분, 포장재는 2,000 고정, 배치 기준은 x 4 (0207)',
  async run(t) {
    /*
     * 사용자 2026-12-03 «재고가 4개면 1.2km 레진 리본인데 ... 37개가 필요할리가 없음». 0204 는 리본을 가장 작은
     * 형명 x 20장 x 4 배치(32,000개) 로 세어 41 롤을 냈다. 제품 1개당 0.0012667 롤 x 2,000개 = 2.53 → 3 롤
     */
    const m = await master(t);
    const tag = Math.random().toString(36).slice(2, 6).toUpperCase();
    const pc = 'TR' + tag;
    const mk = (code, name, type, off, basis) => t.val(
      `insert into item (code, name, type, purchase_uom, usage_uom, conversion, lot_tracked,
                         product_codes, off_bom_qty, off_bom_basis)
       values ($1, $2, $3::item_type, 'EA', 'EA', 1, false, $4, $5, $6) returning id`,
      [code, name, type, [pc], off, basis]);
    const ribbon = await mk('PM-R' + tag, '레진 리본(시험)', 'PROCESS', 0.0012667, 'UNIT');
    const seal = await mk('PM-S' + tag, '봉인라벨(시험)', 'PACK', 2, 'UNIT');
    const per = await mk('PM-B' + tag, '배치당 공정 자재(시험)', 'PROCESS', 2, 'BATCH');
    const n = 100 + Math.floor(Math.random() * 800);
    /* 형명이 없어 한 배치 개수 = 예상 생산수량 8,000 (1x1 형명 장당 400 x 20장과 같은 수) */
    await t.val(
      `insert into device_master (item_id, revision, status, effective_from, verified_by, verified_at, product_code,
                                  expected_units)
       values ($1, $2, 'ACTIVE', current_date - 1, $3, now(), $4, 8000) returning id`,
      [m.fin, `Rev.${n}`, m.admin, pc]);

    await t.val(`select suggest_min_stock(90)`);
    const line = (id) => t.one(`select min_stock::numeric as s, min_stock_basis as b from item where id = $1`, [id]);
    const r = await line(ribbon);
    t.eq(Number(r.s), 3, '리본 0.0012667 x 2,000개 = 2.53 → 3 (가장 작은 형명 x 4 배치면 41)');
    t.ok(/제품 2000개분/.test(r.b ?? '') && /제품 1개당 0\.0012667 EA/.test(r.b ?? ''), '근거에 제품 2,000개분 · 1개당 양');
    t.ok(/x 4 배치|포장재 최소 수량/.test(r.b ?? ''), '재고 화면이 다시 셈이 정하는 선으로 읽는다 (lib/min-stock.ts)');
    t.eq(Number((await line(seal)).s), 2000, '포장재는 2,000 고정 그대로');
    t.eq(Number((await line(per)).s), 8, '배치 기준 공정 자재는 2 x 4 배치 그대로');
  },
},

];
