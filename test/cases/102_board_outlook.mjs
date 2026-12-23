/*
 * 경영 현황 «앞으로 괜찮은가» · 화면 배치 · 인쇄 (사용자 2026-12-23 «경영진은 뭐가 보고싶을지 고민해봐» →
 * «네가지 다 넣고. 배치는 UX 기준으로» · «경영 현황을 프린트 할수 있도록 1장 내지 2장» · «설명 다 I 안에»)
 *
 *   BO-01 수주 마감 위험 - 가속 필요 먼저, 빠듯함 다음, 여유 · 마감 없음은 빼고, 같은 판정은 마감 이른 순
 *   BO-02 출고 대기 - 다섯 단계가 늘 같은 자리, 없는 단계는 0, 합계와 출하 승인
 *   BO-03 남은 원재료 - (재고 - 잡힌 몫) ÷ 한 배치, 내림 · 0 아래로 안 감, 모르는 양 · 안 쓰는 품목 빼고 적은 것 먼저
 *   BO-04 배치별 수율 - 개/장 · 개당 원가, 평균은 끝난 배치만 합 ÷ 합
 *   BO-05 실제 DB - 재단한 배치가 출고 대기 · 수율 · 원재료 잣대에 잡히고, 경영열람(app_readonly)으로도 네 판의 질의가 읽힌다
 *   BO-06 화면 · 종이 - 같은 자료(board-db · board-figures)를 쓰고, 경영 현황에 펼쳐진 설명 칸이 없고, 인쇄는 두 장
 */
import { readFileSync } from 'node:fs';
import { masterData as master, newWorkOrder } from '../fixtures.mjs';
import { riskLines, pipeline, batchesLeft, batchYields, PIPE_STAGES } from '../../lib/board-outlook.ts';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
/* lib/board-outlook-db.ts 는 서버 묶음(확장자 없는 가져오기)을 끌어오므로 질의 글만 꺼내 돌린다 - 101 과 같은 방법 */
const sqlOf = (file, name) => src(file).match(new RegExp(`export const ${name} = \`([\\s\\S]*?)\`;`))[1];
const PIPE_SQL = sqlOf('lib/board-outlook-db.ts', 'PIPE_SQL');
const STD_BATCH_SQL = sqlOf('lib/board-outlook-db.ts', 'STD_BATCH_SQL');
const YIELD_SQL = sqlOf('lib/board-outlook-db.ts', 'YIELD_SQL');
const QUEUE_LINES_SQL = sqlOf('lib/production-queue.ts', 'QUEUE_LINES_SQL');

const line = (id, shipBy, po = id) => ({
  lineId: id, orderId: `o${id}`, poNo: po, customer: '거래처', itemId: 'i', itemCode: 'PD', dm: 'd', product: 'p',
  shipBy, leftQty: 10, covered: 0, fgStock: 0, perSheet: null, sheetMin: null, sheetMax: null,
});
const out = (id, verdict, slackDays = null, heldLate = []) => ({
  lineId: id, batches: [], heldLate, finishOn: null, slackDays, verdict, accel: null, accelShortDays: null, note: null,
});

const stock = (code, o) => ({
  item_id: code, code, name: code, type: 'RAW', uom: '장', band: null,
  this_qty: 0, other_qty: 0, via_qty: 0, via: null, need: 0, unknown: false, first_need_on: null,
  stock: 0, on_order: 0, next_expected_on: null, short: 0, lead_days: null, order_by: null, ...o,
});

export default [

{
  id: 'BO-01', expect: '통과',
  name: '수주 마감 위험 - 가속 필요 → 빠듯함, 같은 판정은 마감 이른 순, 여유 · 마감 없음 · 셀 수 없음은 뺀다',
  async run(t) {
    const lines = [line('a', '2027-01-20'), line('b', '2027-01-05'), line('c', '2027-01-10'), line('d', '2027-01-01'), line('e', null)];
    const result = { lines: [out('a', 'late', -3), out('b', 'tight', 2), out('c', 'late', -1, [{ label: 'B1', lastOn: '2027-01-12' }]),
                             out('d', 'ok', 9), out('e', 'none')], totalBatches: 0, lastOn: null, weeksLeft: null };
    const r = riskLines(lines, result);
    t.eq(r.map((x) => x.lineId).join(','), 'c,a,b', '차례');
    t.eq(r[0].heldLate, true, '이은 계획이 늦은 줄');
    t.eq(r[1].slackDays, -3, '넘기는 날');
  },
},

{
  id: 'BO-02', expect: '통과',
  name: '출고 대기 - 다섯 단계가 차례대로 늘 있고, 없는 단계는 0, 합계 · 출하 승인',
  async run(t) {
    const p = pipeline([{ status: 'STERILIZING', lots: 2, qty: 40, oldest: '2026-12-01' },
                        { status: 'RELEASE_APPROVED', lots: 1, qty: 15, oldest: '2026-11-20' }]);
    t.eq(p.stages.map((s) => s.stage).join(','), PIPE_STAGES.join(','), '단계 차례');
    t.eq(p.stages.map((s) => s.qty).join(','), '0,0,40,0,15', '수량');
    t.eq(p.total, 55, '합계');
    t.eq(p.releasable, 15, '출하 승인');
  },
},

{
  id: 'BO-03', expect: '통과',
  name: '남은 원재료 - (재고 - 잡힌 몫) ÷ 한 배치를 내림, 발주 중까지, 모르는 양 · 안 쓰는 품목 빼고 적은 것 먼저',
  async run(t) {
    const r = batchesLeft([
      stock('RM-006', { this_qty: 20, stock: 63, other_qty: 20, on_order: 125, next_expected_on: '2027-01-08' }),
      stock('PM-002', { this_qty: 1, stock: 0.5 }),
      stock('PM-003', { this_qty: 3, stock: 9.0000001 }),
      stock('PM-009', { this_qty: 2, stock: 1, other_qty: 5 }),
      stock('X-UNK', { this_qty: 5, stock: 1, unknown: true }),
      stock('X-OFF', { this_qty: 0, stock: 100 }),
    ]);
    t.eq(r.map((x) => x.code).join(','), 'PM-002,PM-009,RM-006,PM-003', '적은 것 먼저 · 뺀 줄');
    const rm = r.find((x) => x.code === 'RM-006');
    t.eq(rm.now, 2, '지금 (63-20)/20 내림');
    t.eq(rm.withOrder, 8, '들어오면 (43+125)/20 내림');
    t.eq(r.find((x) => x.code === 'PM-009').now, 0, '잡힌 몫이 더 크면 0');
    t.eq(r.find((x) => x.code === 'PM-003').now, 3, '부동소수 끝자리로 한 배치를 잃지 않는다');
  },
},

{
  id: 'BO-04', expect: '통과',
  name: '배치별 수율 - 개/장 · 개당 원가, 평균은 끝난 배치만 합 ÷ 합 (진행 중 배치는 빼고)',
  async run(t) {
    const y = batchYields([
      { wo_id: '1', batch_no: 'B1', item_code: 'DX', status: 'DONE', made_on: '2026-12-01', sheets: 20, produced: 100, sampled: 2, scrap: 1, material: '500000', conv: '100000' },
      { wo_id: '2', batch_no: 'B2', item_code: 'DX', status: 'DONE', made_on: '2026-12-08', sheets: 10, produced: 80, sampled: 2, scrap: 0, material: '400000', conv: null },
      { wo_id: '3', batch_no: 'B3', item_code: 'DX', status: 'CUT', made_on: '2026-12-15', sheets: 20, produced: 40, sampled: 0, scrap: 0, material: '100000', conv: '0' },
    ]);
    t.eq(y.rows[0].perSheet, 5, 'B1 개/장');
    t.eq(y.rows[0].unitMaterial, 5000, 'B1 개당 자재');
    t.eq(y.rows[0].unitTotal, 6000, 'B1 공수 · 설비 포함');
    t.eq(y.rows[2].open, true, '진행 중 배치');
    t.eq(y.avgPerSheet, 6, '평균 개/장 = 180 ÷ 30');
    t.eq(y.avgUnit, 5000, '평균 개당 자재 = 900,000 ÷ 180');
  },
},

{
  id: 'BO-05', expect: '통과',
  name: '실제 DB - 재단한 배치가 출고 대기 · 수율 · 원재료 잣대에 잡히고, 경영열람으로도 네 판 모두 읽힌다',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m, { sheets: 20 });
    await t.setActor(m.admin);
    await t.val(`select cut_product_lot($1,$2,30,2)`, [wo.id, m.fin]);
    await t.setActor(null);

    const pipe = await t.rows(PIPE_SQL);
    t.ok(pipe.some((r) => r.status === 'CUT' && r.qty >= 28), `재단 완료 단계에 남은 수량 (${JSON.stringify(pipe)})`);
    const ys = await t.rows(YIELD_SQL, [1000]);
    const mine = ys.find((r) => r.batch_no === wo.batchNo);
    t.ok(mine && mine.sheets === 20 && mine.produced === 30, `수율 줄 (${JSON.stringify(mine)})`);

    for (const role of ['app_role', 'app_readonly']) {
      const r = (sql, p) => t.asRole(role, () => t.rows(sql, p));
      t.ok((await r(PIPE_SQL)).length > 0, `${role} · 출고 대기`);
      t.ok((await r(YIELD_SQL, [1000])).some((x) => x.batch_no === wo.batchNo), `${role} · 수율에 이 배치`);
      const std = await r(STD_BATCH_SQL);
      const s = std.find((x) => x.batch_no === wo.batchNo) ?? std[0];
      t.ok(s && s.item && s.sheets > 0, `${role} · 잣대 배치 (${JSON.stringify(std)})`);
      const mat = await r(`select * from order_material_check($1::jsonb)`,
        [JSON.stringify([{ dm: s.dm, item: s.item, sheets: s.sheets, n: 1, on: null, kind: 'THIS' }])]);
      t.ok(mat.some((x) => Number(x.this_qty) > 0), `${role} · 한 배치 자재 소요`);
      await r(QUEUE_LINES_SQL);   // 생산 판정의 첫 질의 - 경영열람도 읽힌다
    }
  },
},

{
  id: 'BO-06', expect: '통과',
  name: '화면 · 종이가 같은 자료를 쓰고, 경영 현황에 펼쳐진 설명 칸이 없고, 인쇄는 두 장 · 화면에 인쇄 단추',
  async run(t) {
    const page = src('app/(admin)/board/page.tsx');
    const paper = src('app/print/board/page.tsx');
    for (const [name, s] of [['화면', page], ['종이', paper]]) {
      t.ok(s.includes('loadBoard(db') && s.includes('boardFigures('), `${name} - loadBoard · boardFigures`);
    }
    t.ok(!page.includes('bg-canvas px-4 py-3') && !page.includes('<InfoLine'), '펼쳐진 정의 · 설명 칸 없음 - (i) 안으로');
    t.eq((page.match(/<BoardGroup /g) ?? []).length, 4, '묶음 넷 - 지금 챙길 것 · 생산에서 출고까지 · 실적 · 돈');
    t.ok(page.includes('href="/print/board"'), '화면에 인쇄 단추');
    const report = src('app/print/board/report.tsx');
    t.eq((report.match(/<div className=\{SHEET\}>/g) ?? []).length, 2, '종이는 두 장');
    t.ok(report.includes('sheet--land'), '가로 A4');
    t.eq((report.match(/<Stat key_ /g) ?? []).length, 2, '퍼플 핵심 수치는 한 장에 하나');
    t.eq((report.match(/<section style=\{SLOT\./g) ?? []).length, 4, '위 칸 넷은 높이가 고정 - 줄이 줄어도 아래 제목이 안 움직인다');
    t.ok(paper.includes("blocksScreen(user, '/board')"), '종이도 경영 현황 문을 지난다');
  },
},

];
