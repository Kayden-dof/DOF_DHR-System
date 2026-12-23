/* ---------------------------------------------------------------------------
   경영 현황의 숫자 띠 셈 (화면 /board 와 인쇄 /print/board 가 같이 쓴다 · 사용자 2026-12-23 «프린트 기능»)

   loadBoard 가 읽은 자료에서 오늘 · 이번 주 · 이번 달 값을 고른다. 화면과 종이가 각자 고르면 같은 숫자가
   갈린다 - 여기 한 곳에서만 고른다. 순수 함수 (서버 · 시험 어디서나).
--------------------------------------------------------------------------- */
import type { BoardData } from './board-db';
import { monthFlow } from './month-flow';

export interface BatchMade { batch_no: string; item_code: string; lots: number; produced: number }

export function boardFigures(d: Pick<BoardData,
  'today' | 'weekFrom' | 'batches' | 'madeByBatch' | 'issued' | 'buckets' | 'money' | 'orders' | 'outlook'>) {
  const today = d.today ?? '';
  const weekFrom = d.weekFrom ?? '';
  const thisMonth = today.slice(0, 7);

  /* 공정 진행 중 = 진행 중 · 재단 완료. 발행(착수 전)은 0% 라 «진행» 이 아니다. 배치번호 차례로 */
  const running = d.batches
    .filter((b) => (b.status === 'IN_PROCESS' || b.status === 'CUT') && b.purpose !== 'RND')
    .sort((a, b) => a.batch_no.localeCompare(b.batch_no));

  /* 기간 안의 생산을 배치마다 합친다 - 배치번호 차례 */
  const byBatch = (from: string, month?: string): BatchMade[] => {
    const m = new Map<string, BatchMade>();
    for (const r of d.madeByBatch) {
      if (r.made_on < from || (month && r.made_on.slice(0, 7) !== month)) continue;
      const key = r.wo_id ?? `-${r.item_code}`;
      const x = m.get(key) ?? { batch_no: r.batch_no ?? '배치 없음', item_code: r.item_code, lots: 0, produced: 0 };
      x.lots += r.lots; x.produced += r.produced;
      m.set(key, x);
    }
    return [...m.values()].sort((a, b) => a.batch_no.localeCompare(b.batch_no));
  };

  const pick = (period: string, bucket: string) => d.buckets.find((b) => b.period === period && b.bucket === bucket);
  const risk = d.outlook.risk?.lines ?? [];

  return {
    today, weekFrom, thisMonth, running,
    weekBatches: byBatch(weekFrom),
    monthBatches: byBatch(`${thisMonth}-01`, thisMonth),
    issuedWeek: d.issued.filter((w) => w.issued_on >= weekFrom).length,
    day: pick('day', today),
    week: pick('week', weekFrom),
    month: d.buckets.find((b) => b.period === 'month' && b.bucket.slice(0, 7) === thisMonth),
    thisMoney: d.money.find((m) => m.month.slice(0, 7) === thisMonth),
    flow: monthFlow(d.buckets.filter((b) => b.period === 'month'), d.money, thisMonth),
    /* 주문서 수. 줄이 아니라 주문서를 센다 - 현황의 «출고할 수주» 와 같다 */
    orderCount: new Set(d.orders.map((o) => o.order_id)).size,
    late: d.orders.some((o) => o.days_left !== null && o.days_left < 0),
    riskLate: risk.filter((r) => r.verdict === 'late').length,
    riskTight: risk.filter((r) => r.verdict === 'tight').length,
    leftToShip: d.orders.reduce((a, x) => a + x.left_qty, 0),
  };
}
