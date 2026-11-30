// =============================================================================
// 46_production_queue.mjs - 생산 차례 · 여유 · 가속 (순수 함수, DB 를 쓰지 않는다)
// 근거: 구역 대표 화면 «개요» 설계 docs/superpowers/specs/2026-11-30-section-overview-design.md
//       사용자 2026-11-30 «수주 물량이 지금 현황대로라면 몇배치 생산해야하고, 몇주 더 생산해야 하는지하고..
//       만약 1주에 1배치 가속 생산을 해야하는경우라면 마감일 기준으로 가속 생산 배치를 진행해야한다고 말하는 정도»
// =============================================================================

import { queueOrders } from '../../lib/production-queue.ts';
import { nextSlot } from '../../lib/order-plan.ts';
import { DEFAULT_CALENDAR } from '../../lib/timeline.ts';
import { mergeNeeds, overviewNeeds } from '../../lib/material-overview.ts';

/* 월 ~ 금, 공휴일 없음. 2026-11-30 은 월요일. 시간표 없이 간격 5 근무일 → 자리 11-30 · 12-07 · 12-14 · 12-21 · 12-28 */
const CAL = { ...DEFAULT_CALENDAR, holidays: [] };
const TODAY = '2026-11-30';
const TL = { steps: null, startMin: 480, gapDays: 5, tiers: [] };
const timelines = (extra = {}) => new Map([['dm1', TL], ['dm2', TL], ...Object.entries(extra)]);

let n = 0;
const line = (o = {}) => ({
  lineId: `L${++n}`, orderId: `O${n}`, poNo: `PO-${n}`, customer: '시험 고객', itemId: 'I1', itemCode: 'PD05050510',
  dm: 'dm1', product: 'DX2401', shipBy: '2026-12-28',
  leftQty: 1100, covered: 0, fgStock: 0, perSheet: 16, sheetMin: 1, sheetMax: 20, ...o,
});
const run = (lines, held = [], tl = timelines()) => queueOrders({ lines, held, timelines: tl, calendar: CAL, today: TODAY });
const starts = (o) => o.batches.map((b) => b.startOn);

export default [

{
  id: 'PQ-01', expect: '통과',
  name: '차례대로 놓기 - 1,100개는 4 배치, 주 1배치로 4주, 마감 당일이면 빠듯함',
  async run(t) {
    t.eq(nextSlot('2026-11-30', TL, CAL), { workEndOn: null, lastOn: '2026-12-07', next: '2026-12-07' }, '간격 5 근무일 - 다음 자리 12-07');
    const a = line();
    const r = run([a]);
    const o = r.lines.find((x) => x.lineId === a.lineId);
    t.eq(o.batches.map((b) => b.sheets), [20, 20, 20, 9], '장입 상한 20 → 20 · 20 · 20 · 9');
    t.eq(starts(o), ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'], '주 1배치');
    t.eq(o.finishOn, '2026-12-28', '마지막 회수 12-28');
    t.eq(o.slackDays, 0, '여유 0일');
    t.eq(o.verdict, 'tight', '여유가 한 자리 간격보다 짧으면 빠듯함');
    t.eq(r.totalBatches, 4, '남은 배치 4');
    t.eq(r.weeksLeft, 4, '남은 주 4');
    t.eq(run([line({ shipBy: '2027-01-31' })]).lines[0].verdict, 'ok', '마감이 넉넉하면 ok');
  },
},

{
  id: 'PQ-02', expect: '통과',
  name: '잡힌 자리 건너뛰기 - 오늘 전에 시작한 진행 중 지시가 오늘 자리를 차지한다',
  async run(t) {
    const a = line();
    const held = [{ kind: 'WO', label: 'B261125-01', dm: 'dm1', product: 'DX2401', startOn: '2026-11-25', startMin: 480, lineIds: [] }];
    const o = run([a], held).lines[0];
    t.eq(starts(o), ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28'], '11-25 시작 배치가 11-30 자리와 겹쳐 12-07 부터');
    t.eq(o.finishOn, '2027-01-04', '마지막 회수 01-04');
  },
},

{
  id: 'PQ-03', expect: '통과',
  name: '가속 - 주 2배치로 돌릴 주를 가장 적게, 그래도 늦으면 늦는 날 수',
  async run(t) {
    const late = run([line({ shipBy: '2026-12-21' })]).lines[0];
    t.eq(late.verdict, 'late', '12-21 마감에 12-28 회수 → 늦음');
    t.eq(late.slackDays, -7, '7일 늦음');
    t.eq(late.accel, { weeks: 1, fromOn: '2026-11-30', finishOn: '2026-12-21' }, '첫 주를 주 2배치로 → 12-21');
    t.eq(late.accelShortDays, null, '가속으로 맞출 수 있으면 늦는 날 수 없음');
    const worse = run([line({ shipBy: '2026-12-10' })]).lines[0];
    t.eq(worse.accel, null, '주 2배치로도 못 맞춤');
    t.eq(worse.accelShortDays, 4, '주 2배치로도 12-14 회수 → 4일 늦음');
  },
},

{
  id: 'PQ-04', expect: '통과',
  name: '여러 주문 - 출고 마감 이른 주문이 앞 자리, 다른 제품은 서로 밀지 않는다',
  async run(t) {
    const a = line({ shipBy: '2026-12-31' });
    const b = line({ shipBy: '2026-12-20', leftQty: 320 });
    const c = line({ shipBy: '2026-12-31', leftQty: 100, dm: 'dm2', product: 'DX2402' });
    const r = run([a, b, c]);
    const of = (x) => r.lines.find((o) => o.lineId === x.lineId);
    t.eq(starts(of(b)), ['2026-11-30'], '마감 이른 320개(1 배치)가 11-30 자리');
    t.eq(starts(of(a))[0], '2026-12-07', '뒤 주문은 12-07 부터');
    t.eq(starts(of(c)), ['2026-11-30'], '다른 제품은 제 줄의 11-30 자리');
    t.eq(r.totalBatches, 6, '배치 합 1 + 4 + 1');
  },
},

{
  id: 'PQ-05', expect: '통과',
  name: '셀 수 없음 - 장당 개수 · 시간표 · 간격이 없으면 판정하지 않고, 마감일 없는 주문은 맨 뒤',
  async run(t) {
    const nos = run([line({ perSheet: null })]).lines[0];
    t.eq(nos.verdict, 'unknown', '장당 개수를 모르면 unknown');
    t.ok(!!nos.note, '까닭이 있다');
    t.eq(nos.batches, [], '배치 없음');
    const blind = run([line()], [], new Map([['dm1', { steps: null, startMin: 480, gapDays: null, tiers: [] }]])).lines[0];
    t.eq(blind.verdict, 'unknown', '시간표도 간격도 없으면 unknown');
    t.eq(blind.batches.length, 4, '배치 수는 센다');
    t.eq(blind.batches[0].startOn, null, '날짜는 없다');
    t.ok(!!blind.note, '까닭이 있다');
    const x = line({ shipBy: null, leftQty: 320 });
    const y = line({ shipBy: '2026-12-31', leftQty: 320 });
    const r = run([x, y]);
    const ox = r.lines.find((o) => o.lineId === x.lineId);
    t.eq(ox.verdict, 'none', '마감일 없음');
    t.eq(starts(ox), ['2026-12-07'], '마감 있는 주문 뒤');
    t.eq(starts(r.lines.find((o) => o.lineId === y.lineId)), ['2026-11-30'], '마감 있는 주문이 앞');
  },
},

{
  id: 'PQ-06', expect: '통과',
  name: '잡힌 몫 판정 - 다 덮인 줄도 이은 계획이 마감 뒤에 끝나면 늦음',
  async run(t) {
    const a = line({ shipBy: '2026-12-31', covered: 1100 });
    const held = [{ kind: 'PLAN', label: 'P-1', dm: 'dm1', product: 'DX2401', startOn: '2026-12-28', startMin: 480, lineIds: [a.lineId] }];
    const o = run([a], held).lines[0];
    t.eq(o.batches, [], '계획 없는 몫 없음');
    t.eq(o.finishOn, '2027-01-04', '이은 계획의 회수일');
    t.eq(o.verdict, 'late', '마감 뒤');
    t.eq(o.heldLate, [{ label: 'P-1', lastOn: '2027-01-04' }], '늦는 계획');
    t.eq(o.accel, null, '잡힌 몫은 가속으로 셈하지 않는다');
  },
},

{
  id: 'PQ-07', expect: '통과',
  name: '열린 수주가 없으면 빈 결과',
  async run(t) {
    t.eq(run([]), { lines: [], totalBatches: 0, lastOn: null, weeksLeft: null }, '0 과 null');
  },
},

{
  id: 'PQ-08', expect: '통과',
  name: '자재 개요 - 수주 모자람과 재고선 아래를 품목 한 줄로 합친다',
  async run(t) {
    const sr = (o) => ({ item_id: 'A', code: 'PM-004', name: '박스', type: 'PACK', uom: 'EA', band: null,
      this_qty: 0, other_qty: 0, via_qty: 0, via: null, need: 1104, unknown: false, first_need_on: '2026-12-01',
      stock: 300, on_order: 0, next_expected_on: null, short: 804, lead_days: null, order_by: null, ...o });
    const al = (o) => ({ id: 'A', code: 'PM-004', name: '박스', usage_uom: 'EA', on_hand: '300', on_order: '0',
      min_stock: '2000', lead_days: null, ...o });
    const r = mergeNeeds([
      sr({}),
      sr({ item_id: 'R', code: 'RM-006', type: 'RAW', band: '0510', short: 10, order_by: '2026-12-05' }),
      sr({ item_id: 'R', code: 'RM-006', type: 'RAW', band: '1018', short: 4, order_by: '2026-12-03' }),
      sr({ item_id: 'S', code: 'SL-001', type: 'SOLUTION', uom: 'L', short: 9.4, order_by: null }),
      sr({ item_id: 'N', code: 'RM-007', short: 0 }),
    ], [al({}), al({ id: 'R', code: 'RM-006', on_hand: '0', on_order: '0', min_stock: '80' })]);
    const box = r.find((x) => x.code === 'PM-004');
    t.eq(box.reasons, ['ORDER', 'MIN'], '둘 다 걸리면 이유 둘');
    t.eq(box.short, 1700, '모자람은 큰 쪽 (재고선 2000 - 300 - 0)');
    t.eq(r.filter((x) => x.code === 'RM-006').map((x) => [x.band, x.reasons]),
      [['1018', ['ORDER']], ['0510', ['ORDER']], [null, ['MIN']]], '두께 구간 줄은 따로, 재고선은 구간 없는 줄로 - 발주 마감 이른 순, 마감 없는 것 뒤');
    t.eq(r.find((x) => x.code === 'SL-001').solution, true, '원액은 표시');
    t.eq(r.some((x) => x.code === 'RM-007'), false, '모자람 0 은 빼낸다');
    t.eq(r.map((x) => x.code)[0], 'RM-006', '발주 마감 있는 줄이 먼저');
  },
},

{
  id: 'PQ-09', expect: '통과',
  name: '빈 자리 - 주 중간에 걸친 잡힌 배치는 그 배치가 끝난 다음 근무일부터 (칸 둘을 먹지 않는다)',
  async run(t) {
    const a = line({ leftQty: 960 });
    const held = [{ kind: 'PLAN', label: 'P-W', dm: 'dm1', product: 'DX2401', startOn: '2026-12-09', startMin: 480, lineIds: [] }];
    const o = run([a], held).lines[0];
    t.eq(starts(o), ['2026-11-30', '2026-12-16', '2026-12-23'], '12-09 계획이 12-15 까지 - 12-16 부터');
    t.eq(o.finishOn, '2026-12-30', '마지막 회수 12-30');
  },
},

{
  id: 'PQ-10', expect: '통과',
  name: '늦어진 진행 중 지시 - 시간표보다 밀렸어도 오늘 자리를 차지하고, 회수일은 오늘보다 앞서지 않는다',
  async run(t) {
    const a = line();
    const b = line({ covered: 1100, shipBy: '2026-12-28' });
    const held = [{ kind: 'WO', label: 'B261001-01', dm: 'dm1', product: 'DX2401', startOn: '2026-10-01', startMin: 480, lineIds: [b.lineId] }];
    const r = run([a, b], held);
    t.eq(starts(r.lines.find((o) => o.lineId === a.lineId))[0], '2026-12-07', '늦어진 지시가 오늘 자리를 차지');
    const ob = r.lines.find((o) => o.lineId === b.lineId);
    t.eq(ob.finishOn, '2026-11-30', '회수일은 오늘보다 앞서지 않는다');
    t.ok(ob.slackDays >= 0, '여유는 오늘 기준');
    const only = run([line({ covered: 1100 })], [{ ...held[0], lineIds: [] }]);
    t.ok(only.weeksLeft === null || only.weeksLeft >= 0, '남은 주는 0 아래로 내려가지 않는다');
  },
},

{
  id: 'PQ-11', expect: '통과',
  name: '자재 개요 - 수주 셈을 못 읽어도 재고선 아래 품목은 보인다',
  async run(t) {
    const al = { id: 'A', code: 'PM-004', name: '박스', usage_uom: 'EA', on_hand: '300', on_order: '0', min_stock: '2000', lead_days: null };
    const r = overviewNeeds(null, [al]);
    t.eq(r.map((x) => [x.code, x.reasons]), [['PM-004', ['MIN']]], '재고선 아래 한 줄');
  },
},

{
  id: 'PQ-12', expect: '통과',
  name: '잡힌 계획 · 지시의 시간표를 몰라 회수일을 셀 수 없으면 «셀 수 없음» (여유 있음으로 보이지 않게)',
  async run(t) {
    const a = line({ covered: 1100 });
    const held = [{ kind: 'PLAN', label: 'P-X', dm: 'dmX', product: 'DX2401', startOn: '2026-12-07', startMin: 480, lineIds: [a.lineId] }];
    const o = run([a], held).lines[0];
    t.eq(o.verdict, 'unknown', '셀 수 없음');
    t.ok(!!o.note, '까닭이 있다');
  },
},

];
