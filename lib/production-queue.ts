/* ---------------------------------------------------------------------------
   생산 차례 - 열린 수주를 빈 자리에 놓고 여유 · 가속을 판정한다 (순수 함수 · 구역 개요 2026-11-30)

   사용자 2026-11-30 «수주 물량 들어온게 얼마나 제작이 되고있고, 수주 물량이 지금 현황대로라면 몇배치
   생산해야하고, 몇주 더 생산해야 하는지하고.. 만약 1주에 1배치 가속 생산을 해야하는경우라면 마감일 기준으로
   가속 생산 배치를 진행해야한다고 말하는 정도»

     줄은 제품마다 하나    판의 제품(개정이 달라도 같은 제품)마다 자리를 잇는다. 다른 제품은 서로 밀지 않는다.
     자리                  오늘(다음 근무일)부터 공정 시간표 간격(nextSlot)으로. 진행 중 지시 · 올린 계획이 걸친
                           자리는 건너뛴다 - 빈 자리를 채운다.
     차례                  출고 마감 이른 주문부터(마감 없는 것은 뒤). 만들 개수 = 남은 수량 - 덮인 개수
                           («주문에서 계획» 의 기본값 · 완제품 재고는 빼지 않는다).
     끝나는 날             그 줄에 이은 계획 · 지시의 회수일과 빈 자리에 넣은 배치의 회수일 가운데 가장 늦은 날.
     가속                  같은 주에 배치 둘까지. 앞 k 자리에 둘씩 넣으면 마지막 배치가 B-k-1 번째 자리에서 끝난다.
                           이미 잡힌 계획 · 지시가 늦는 것은 가속으로 셈하지 않고 따로 알린다.

   시스템은 계획을 만들거나 고치지 않는다 - 말만 한다. 계획은 사람이 «주문에서 계획» 에서 올린다.
   DB 를 읽지 않는다 (읽기는 lib/order-plan-db.ts loadProductionQueue). 'use client' 가 아니다.
--------------------------------------------------------------------------- */

import { proposeBatches, nextWorkday, nextSlot, type SampleTier } from './order-plan.ts';
import { addDays, daysBetween, type Step, type WorkCalendar } from './timeline.ts';

export interface QueueTimeline { steps: Step[] | null; startMin: number; gapDays: number | null; tiers: SampleTier[] }

export interface QueueLine {
  lineId: string; orderId: string; poNo: string; customer: string; itemId: string; itemCode: string;
  dm: string | null; product: string | null; shipBy: string | null;
  leftQty: number; covered: number; fgStock: number;
  perSheet: number | null; sheetMin: number | null; sheetMax: number | null;
}

/** 이미 잡힌 배치 - 진행 중 지시 또는 올린 계획 */
export interface QueueHeld {
  kind: 'PLAN' | 'WO'; label: string; dm: string; product: string;
  startOn: string; startMin: number; lineIds: string[];
}

export interface QueuedBatch {
  sheets: number; units: number;
  /** 날짜를 셀 수 없는 판(시간표 · 간격 기본값이 없음)이면 null */
  startOn: string | null; workEndOn: string | null; lastOn: string | null;
}

export type Verdict = 'ok' | 'tight' | 'late' | 'none' | 'unknown';

export interface LineOutlook {
  lineId: string;
  batches: QueuedBatch[];
  /** 이 줄에 이은 계획 · 지시 가운데 출고 마감 뒤에 끝나는 것 */
  heldLate: { label: string; lastOn: string }[];
  finishOn: string | null;
  /** 출고 마감 - 끝나는 날 (음수면 늦음) */
  slackDays: number | null;
  verdict: Verdict;
  accel: { weeks: number; fromOn: string; finishOn: string } | null;
  /** 주 2배치로도 늦는 날 수 */
  accelShortDays: number | null;
  /** 셀 수 없는 까닭 */
  note: string | null;
}

export interface QueueResult { lines: LineOutlook[]; totalBatches: number; lastOn: string | null; weeksLeft: number | null }

interface Span { startOn: string; endOn: string; lastOn: string | null; next: string | null; workEndOn: string | null }

/** 그날 시작하는 배치가 차지하는 구간 [시작, 멸균 발송 또는 다음 자리 전날] */
function spanOf(startOn: string, tl: QueueTimeline, startMin: number, cal: WorkCalendar): Span {
  const s = nextSlot(startOn, { steps: tl.steps, startMin, gapDays: tl.gapDays }, cal);
  const endOn = s.workEndOn ?? (s.next ? addDays(s.next, -1) : startOn);
  return { startOn, endOn, lastOn: s.lastOn, next: s.next, workEndOn: s.workEndOn };
}

const overlaps = (a: Span, b: Span) => a.startOn <= b.endOn && b.startOn <= a.endOn;
const later = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : a ?? b);

export function queueOrders(input: {
  lines: QueueLine[]; held: QueueHeld[]; timelines: Map<string, QueueTimeline>; calendar: WorkCalendar; today: string;
}): QueueResult {
  const { lines, held, timelines, calendar: cal, today } = input;
  const first = nextWorkday(today, cal);

  /* 잡힌 배치의 구간 · 회수일. 시간표를 모르면 그 시작일 하루만 차지한 것으로 본다 */
  const heldSpans = held.map((h) => {
    const tl = timelines.get(h.dm);
    const span = tl ? spanOf(h.startOn, tl, h.startMin, cal)
      : { startOn: h.startOn, endOn: h.startOn, lastOn: null, next: null, workEndOn: null };
    return { h, span };
  });

  const order = [...lines].sort((a, b) =>
    (a.shipBy ?? '9999-12-31').localeCompare(b.shipBy ?? '9999-12-31')
    || a.poNo.localeCompare(b.poNo) || a.itemCode.localeCompare(b.itemCode));

  /* 제품마다 다음에 볼 자리 */
  const cursor = new Map<string, string>();
  /* 이번 셈에서 넣은 자리도 잡힌 것이 된다 */
  const taken = new Map<string, Span[]>();
  const busy = (product: string, s: Span) =>
    heldSpans.some((x) => x.h.product === product && overlaps(x.span, s))
    || (taken.get(product) ?? []).some((t) => overlaps(t, s));

  let total = 0;
  const out: LineOutlook[] = order.map((l) => {
    const o: LineOutlook = {
      lineId: l.lineId, batches: [], heldLate: [], finishOn: null, slackDays: null,
      verdict: 'unknown', accel: null, accelShortDays: null, note: null,
    };
    const tl = l.dm ? timelines.get(l.dm) : undefined;
    const product = l.product ?? l.dm ?? l.lineId;

    const mineHeld = heldSpans.filter((x) => x.h.lineIds.includes(l.lineId));
    const heldLast = mineHeld.reduce<string | null>((m, x) => later(m, x.span.lastOn), null);

    const make = l.leftQty - l.covered;
    let undated = false;
    const placed: Span[] = [];
    if (make > 0) {
      if (!l.dm || !tl) { o.note = '시행 중인 판이 없어 셀 수 없습니다'; return o; }
      const p = proposeBatches({
        units: make, perSheet: l.perSheet, sheetMin: l.sheetMin, sheetMax: l.sheetMax, sampleTiers: tl.tiers,
        steps: tl.steps, startMin: tl.startMin, calendar: cal, today, dueOn: null, gapDays: tl.gapDays,
      });
      if (!p.ok) { o.note = '장당 개수를 몰라 배치를 셀 수 없습니다'; return o; }
      for (const b of p.batches) {
        let at = cursor.get(product) ?? first;
        let span = spanOf(at, tl, tl.startMin, cal);
        for (let guard = 0; span.next && busy(product, span) && guard < 520; guard++) {
          at = span.next;
          span = spanOf(at, tl, tl.startMin, cal);
        }
        if (!span.next) {
          undated = true;
          o.batches.push({ sheets: b.sheets, units: b.units, startOn: null, workEndOn: null, lastOn: null });
          continue;
        }
        placed.push(span);
        taken.set(product, [...(taken.get(product) ?? []), span]);
        cursor.set(product, span.next);
        o.batches.push({ sheets: b.sheets, units: b.units, startOn: span.startOn, workEndOn: span.workEndOn, lastOn: span.lastOn });
      }
      total += o.batches.length;
    }

    if (undated) { o.note = '공정 시간표가 없어 날짜를 셀 수 없습니다'; return o; }

    o.finishOn = later(heldLast, placed.length ? placed[placed.length - 1].lastOn : null);
    if (!l.shipBy) { o.verdict = 'none'; return o; }
    if (!o.finishOn) { o.verdict = 'ok'; return o; }

    o.slackDays = daysBetween(o.finishOn, l.shipBy);
    o.heldLate = mineHeld
      .filter((x) => x.span.lastOn && x.span.lastOn > l.shipBy!)
      .map((x) => ({ label: x.h.label, lastOn: x.span.lastOn! }));

    /* 한 자리 간격 - 이 줄이 쓰는 시간표로 오늘 자리에서 잰다 */
    const gapSpan = tl ? spanOf(first, tl, tl.startMin, cal) : null;
    const interval = gapSpan?.next ? daysBetween(first, gapSpan.next) : 7;
    o.verdict = o.slackDays < 0 ? 'late' : o.slackDays < interval ? 'tight' : 'ok';

    if (o.verdict === 'late' && o.heldLate.length === 0 && placed.length > 0) {
      const B = placed.length;
      for (let k = 1; k <= Math.floor(B / 2); k++) {
        const end = placed[B - k - 1].lastOn;
        if (end && end <= l.shipBy) { o.accel = { weeks: k, fromOn: placed[0].startOn, finishOn: end }; break; }
      }
      if (!o.accel) {
        const best = placed[Math.ceil(B / 2) - 1].lastOn;
        o.accelShortDays = best ? daysBetween(l.shipBy, best) : null;
      }
    }
    return o;
  });

  const lastOn = out.reduce<string | null>((m, o) => later(m, o.finishOn), null);
  return {
    lines: out, totalBatches: total, lastOn,
    weeksLeft: lastOn ? Math.ceil(daysBetween(today, lastOn) / 7) : null,
  };
}
