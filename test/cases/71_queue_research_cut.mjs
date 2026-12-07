// =============================================================================
// 71_queue_research_cut.mjs - 생산 차례: 재단에서 끝나는 연구용 지시는 끝 공정까지만 자리를 잡는다 (순수 함수)
// 근거: 연결 감사 2026-12-03 3-13 · 사용자 2026-12-07 «순차적으로 전부 다 진행해줘» - 연구용 배치를 시간표 전부로
//       잡아 그 뒤 정식 배치 제안이 밀렸다. 배치 계획 · 일정표 인쇄의 시간표는 자르지 않는다.
// =============================================================================

import { readFileSync } from 'node:fs';
import { queueOrders, cutStepsAt } from '../../lib/production-queue.ts';
import { DEFAULT_CALENDAR } from '../../lib/timeline.ts';

const CAL = { ...DEFAULT_CALENDAR, holidays: [] };
const TODAY = '2026-11-30';   // 월요일
const DAY = 1440;
const step = (id, p, k, s, d, a = []) => ({ id, p, n: id, k, s, d, mn: null, mx: null, a, m: '' });
/* 01 재단(첫날 반나절) → 02 세척 대기 7일 → 03 포장 */
const STEPS = [
  step('A', '01', 'work', 480, 240),
  step('B', '02', 'wait', 720, 7 * DAY, ['A']),
  step('C', '03', 'work', 720 + 7 * DAY, 240, ['B']),
];
const TL = { steps: STEPS, startMin: 480, gapDays: null, tiers: [] };
/*
 * 같은 제품의 다른 판(dm2)은 간격 1 근무일로 돈다. 같은 판끼리는 막히면 어차피 제 다음 자리(한 주기 뒤)로 가므로
 * 차이가 드러나지 않는다 - 연구용 지시가 차지한 구간이 그 판의 주기보다 길 때 자르기가 뜻을 갖는다.
 */
const TL2 = { steps: null, startMin: 480, gapDays: 1, tiers: [] };
const line = { lineId: 'L1', orderId: 'O1', poNo: 'PO-1', customer: '시험 고객', itemId: 'I1', itemCode: 'PD05050510',
  dm: 'dm2', product: 'DX2401', shipBy: '2027-03-31', leftQty: 100, covered: 0, fgStock: 0, perSheet: 16, sheetMin: 1, sheetMax: 20 };
const held = (endSeq) => [{ kind: 'WO', label: 'B261130-R1', dm: 'dm1', product: 'DX2401', startOn: TODAY, startMin: 480, lineIds: [], endSeq }];
const first = (endSeq) => queueOrders({ lines: [line], held: held(endSeq), timelines: new Map([['dm1', TL], ['dm2', TL2]]), calendar: CAL, today: TODAY })
  .lines[0].batches[0].startOn;

export default [

{
  id: 'QRC-01', expect: '통과',
  name: '끝 공정 뒤 작업을 빼고, 빠진 작업을 가리키는 고리도 걷는다',
  async run(t) {
    const cut = cutStepsAt(STEPS, 1);
    t.eq(cut.map((x) => x.id), ['A'], '재단(01)만 남는다');
    t.eq(cutStepsAt(STEPS, 2).find((x) => x.id === 'B').a, ['A'], '남는 고리는 그대로');
    t.eq(cutStepsAt(STEPS, null), STEPS, '정식(null)은 그대로');
    t.eq(cutStepsAt(STEPS, 3), STEPS, '마지막 공정까지 가면 그대로');
  },
},

{
  id: 'QRC-02', expect: '통과',
  name: '재단에서 끝나는 연구용 지시 뒤 정식 배치는 시간표 전부를 기다리지 않는다',
  async run(t) {
    const whole = first(null), cut = first(1);
    t.ok(cut < whole, `끝 공정까지만 잡으면 더 일찍 (${cut} < ${whole})`);
    t.eq(cut, '2026-12-01', '재단이 끝난 다음 근무일');
  },
},

{
  id: 'QRC-03', expect: '통과',
  name: '대기열만 자른다 - 읽기는 wo_end_seq 를 쓰고, 배치 계획 인쇄는 자르지 않는다',
  async run(t) {
    const db = readFileSync(new URL('../../lib/order-plan-db.ts', import.meta.url), 'utf8');
    t.ok(/wo_end_seq\(wo\.id\) as end_seq/.test(db), '진행 중 지시의 끝 공정 차례를 읽는다');
    const print = readFileSync(new URL('../../app/print/batch-plan/[id]/page.tsx', import.meta.url), 'utf8');
    t.ok(!/cutStepsAt/.test(print), '일정표 인쇄는 시간표 전부');
  },
},

];
