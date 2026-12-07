// =============================================================================
// 74_label_op_rev_blanks.mjs - 라벨 출력 공정은 판마다 (0211) · 확정본 06 · 07 빈칸 칸
// 근거: 사용자 2026-12-07 «261201배치는 그대로 놔둬야 함» · «지금 니가 말한곳은 다 칸이 필요해».
//   DX2401 Rev.01 은 차트 라벨 · 무지 라벨 출력을 07 재단으로 옮겼고 Rev.00 은 08 포장 그대로다.
//   품목 하나에 코드 하나(0186)면 Rev.00 으로 낸 지시의 07 에도 «라벨 출력» 이 생긴다.
//   06 «생산 두께 범위 ___ ~ ___ mm / 수량 ___» · 07 «□ ___ Page 계속 (…)» · «치수 결과 NO. ___» 는 적는 칸이다.
// =============================================================================

import { masterData as master, newMaterialLot, newWorkOrder } from '../fixtures.mjs';

const W = 100;
const table = (ncol, rows) => ({ x: 0, y: 0, w: ncol * W, cols: Array(ncol).fill(W), rows: rows.map((cells) => ({ h: 20, cells })) });
const form = (...pages) => ({ page: { w: 842, h: 595 }, pages: pages.map((tables) => ({ texts: [], tables })) });
const BASE = { batchNo: 'B261207-01', woNo: 'WO-261207-01', productLotNo: 'GM261207-001', productModel: 'PD05050510',
  rawItemCode: 'RM-006', rawLotNo: 'R1', sheets: 12, loadUnit: '장', worker: '갑', workDate: '2026-12-07',
  issues: [], notes: [], noLotCodes: [] };
const cell = (pages, id) => pages.flatMap((p, pi) => p.tables.flatMap((tb, ti) =>
  tb.rows.flatMap((r, ri) => r.cells.map((c) => ({ ...c, at: `p${pi}t${ti}r${ri}c${c.c}` }))))).find((c) => c.at === id);
const entry = (value) => ({ value, by: '갑', at: '2026-12-07' });

/* 확정본 06 공정검사 «Sheet 두께 확인» 의 결과 칸 */
const F06 = () => form([table(4, [
  [{ c: 0, t: '공정검사' }, { c: 1, t: '관리항목' }, { c: 2, t: '결과' }, { c: 3, t: '작업(검사)자' }],
  [{ c: 0, t: 'Sheet 두께 확인' }, { c: 1, t: '생산 두께 범위 이내' },
   { c: 2, t: '생산 두께 범위: ______ ~ _____ mm\n수량: ________ ea(장)\n□ 합격     □ 불합격' }, { c: 3 }],
])]);

/* 확정본 07 치수 이어지는 쪽 (세부공정 · 결과 머리, 치수 결과 NO. · Page 계속 줄) */
const F07 = () => form([table(4, [
  [{ c: 0, t: '세부공정' }, { c: 1, cs: 3, t: '결과' }],
  [{ c: 0, t: '공정검사' }, { c: 1, cs: 3, t: '치수 결과 NO. _____' }],
  [{ c: 0, cs: 4, t: '□ _____ Page 계속 (제조번호 GM _________ - ______    모델명 PD _________ )' }],
])]);

export default [

{
  id: 'LPR-01', expect: '확인',
  name: '라벨 출력 공정은 판의 줄이 이긴다 - 줄이 있는 판은 그 공정에서만 적고, 없으면 품목의 공정',
  /* 시험 기준정보의 08 은 재단 뒤라 제품 로트가 필요하다 - 공정 둘을 03 · 04 로 대신한다 */
  async run(t) {
    const m = await master(t);
    const label = await t.val(
      `insert into item (code, name, type, purchase_uom, usage_uom, conversion, print_op_code)
       values ('LB-LPR01', '판별 시험 라벨', 'PACK', 'EA', 'EA', 1, 'WS-DX2401-03') returning id`);
    await newMaterialLot(t, m, label, { qty: 100 });
    const wo = (await newWorkOrder(t, m)).id;
    const record = (code) => t.val(
      `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id, started_at)
       values ($1,$2,1,current_date,$3,now()) returning id`, [wo, m.ops[code], m.worker]);
    const print = (pr) => t.rows(
      `insert into label_print (process_record_id, label_item_id, qty, recorded_by) values ($1,$2,2,$3)`, [pr, label, m.worker]);

    t.eq(await t.val(`select label_print_op($1, $2)`, [label, m.dm]), 'WS-DX2401-03', '줄이 없으면 품목의 공정');
    const r03 = await record('WS-DX2401-03');
    await t.resolves(() => print(r03));

    await t.rows(`insert into item_print_op (item_id, device_master_id, op_code) values ($1,$2,'WS-DX2401-04')`, [label, m.dm]);
    t.eq(await t.val(`select label_print_op($1, $2)`, [label, m.dm]), 'WS-DX2401-04', '판의 줄 (옛 판은 다른 공정)');
    await t.rejects(() => print(r03), { code: 'P0001', message: '이 공정에서 출력하는 라벨이 아닙니다' });
    await t.resolves(async () => print(await record('WS-DX2401-04')));
    t.eq(await t.val(`select label_print_op($1, gen_random_uuid())`, [label]), 'WS-DX2401-03', '다른 판(줄 없음)은 품목의 공정');
    t.eq(await t.val(`select count(*)::int from audit_log where table_name = 'item_print_op'`), 1, '판 줄은 감사추적에 남는다');
  },
},

{
  id: 'LPR-02', expect: '통과',
  name: '06 생산 두께 범위 - 보기 앞 빈칸 글을 종이에 남기고 빈칸 셋을 적는다 (전에는 고르면 글이 사라졌다)',
  async run(t) {
    const { fillForm } = await import('../../lib/br-form.ts');
    const blank = cell(fillForm(F06(), BASE).pages, 'p0t0r1c2');
    t.eq(blank.k, 'choice', '고르기 칸');
    t.eq(JSON.stringify(blank.o), JSON.stringify(['합격', '불합격']), '보기');
    t.eq(blank.pre, '생산 두께 범위: ______ ~ _____ mm\n수량: ________ ea(장)\n', '보기 앞 빈칸 글');
    const p = cell(fillForm(F06(), { ...BASE, entries: { p0t0r1c2: entry('합격|0.5|1.0|20') } }).pages, 'p0t0r1c2');
    t.eq(p.t, '생산 두께 범위: 0.5 ~ 1.0 mm\n수량: 20 ea(장)\n■ 합격  □ 불합격', '인쇄 글');
    t.eq(p.tk.includes('■ 합격'), true, '고른 보기는 파랗게');
    const only = cell(fillForm(F06(), { ...BASE, entries: { p0t0r1c2: entry('불합격') } }).pages, 'p0t0r1c2');
    t.eq(only.t, '생산 두께 범위: ______ ~ _____ mm\n수량: ________ ea(장)\n□ 합격  ■ 불합격', '빈칸을 안 적으면 밑줄 그대로');
  },
},

{
  id: 'LPR-03', expect: '통과',
  name: '07 치수 결과 NO. ___ 는 빈칸 글 칸, □ ___ Page 계속 (…) 는 보기 하나 + 빈칸 넷 (이어지는 쪽일 때만)',
  async run(t) {
    const { fillForm, fieldsOf } = await import('../../lib/br-form.ts');
    const blank = fillForm(F07(), BASE).pages;
    const no = cell(blank, 'p0t0r1c1');
    t.eq([no.k, no.op, no.t], ['fill', true, '치수 결과 NO. _____'], '번호 칸 (조건부)');
    const pg = cell(blank, 'p0t0r2c0');
    t.eq([pg.k, pg.op, pg.lb], ['choice', true, '치수 · 다음 쪽 계속'], 'Page 계속 칸 (조건부)');
    t.ok(fieldsOf(blank).some((c) => c.id === 'p0t0r2c0'), '적을 칸 목록에 든다');
    const opt = pg.o[0];
    const done = fillForm(F07(), { ...BASE, entries: {
      p0t0r1c1: entry('3'),
      p0t0r2c0: entry(`${opt}|2|261207|001|05050510`),
    } }).pages;
    t.eq(cell(done, 'p0t0r1c1').t, '치수 결과 NO. 3', '번호');
    t.eq(cell(done, 'p0t0r2c0').t, '■ 2 Page 계속 (제조번호 GM 261207 - 001 모델명 PD 05050510 )', 'Page 계속');
  },
},

];
