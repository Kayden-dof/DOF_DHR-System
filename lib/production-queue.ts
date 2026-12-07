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

/**
 * 생산 차례에 넣을 주문 줄 (lib/order-plan-db.ts loadProductionQueue 가 읽는다). 남은 수량이 있는 열린 줄 전부 -
 * «주문에서 계획» 의 줄(order_plan_lines)이 판 · 장당 개수를 주고, 시행 중인 판이 없는 형명의 줄은 판 없음(dm null)으로
 * 들어와 «셀 수 없습니다» 로 보인다 (말없이 빠지지 않게 · 전체 검토 2026-11-30).
 */
export const QUEUE_LINES_SQL = `select l.id::text as line_id, o.id::text as order_id, o.customer_po_no, c.name as customer_name,
        l.item_id::text as item_id, i.code as item_code,
        f.dm_id::text as dm, coalesce(dm.product_code, dm.item_id::text) as product,
        to_char(o.ship_by, 'YYYY-MM-DD') as ship_by,
        coalesce(f.left_qty, so_line_left(l.id)) as left_qty, coalesce(f.covered, so_line_covered(l.id)) as covered,
        coalesce(f.fg_stock, 0) as fg_stock, f.per_sheet, f.sheet_min, f.sheet_max
   from sales_order_line l
   join sales_order o on o.id = l.sales_order_id
   join customer c on c.id = o.customer_id
   join item i on i.id = l.item_id
   left join order_plan_lines() f on f.line_id = l.id
   left join device_master dm on dm.id = f.dm_id
  where l.cancelled_at is null and o.cancelled_at is null and so_line_left(l.id) > 0`;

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
  /** 연구용 지시의 끝 공정 차례 (wo_end_seq · 0197). 정식 · 계획은 null - 시간표 전부를 차지한다 */
  endSeq?: number | null;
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

/*
 * 연구용 지시가 차지하는 자리는 끝 공정까지다 (연결 감사 3-13 · 사용자 2026-12-07 «순차적으로 전부 다 진행해줘»).
 * 재단에서 끝나는 배치를 시간표 전부(세척 · 포장 · 멸균 발송까지)로 잡으면 그 뒤 정식 배치 제안이 쓸데없이 밀린다.
 * 대기열 자리 셈에서만 자른다 - 배치 계획 · 일정표 인쇄의 시간표는 그대로다 (연구용 설계서 «끝 공정에서 자르지 않는다»).
 * 끝 공정보다 뒤 차례의 작업을 빼고, 빠진 작업을 가리키는 앞 작업 고리도 걷는다. 남는 작업이 없으면 자르지 않는다.
 * 같은 판끼리는 막히면 제 다음 자리(한 주기 뒤)로 가므로 차이가 작다. 뜻이 큰 것은 진행 중 지시가 오늘 자리를 차지하는
 * 규칙(아래 WO)과 함께, 같은 제품의 다른 판처럼 주기가 짧은 줄이 그 구간에 막힐 때다 (시험 QRC-02).
 */
export function cutStepsAt(steps: Step[] | null, endSeq: number | null | undefined): Step[] | null {
  if (!steps || endSeq == null) return steps;
  const kept = steps.filter((x) => Number(x.p) <= endSeq);
  if (kept.length === 0 || kept.length === steps.length) return steps;
  const ids = new Set(kept.map((x) => x.id));
  return kept.map((x) => ({ ...x, a: x.a.filter((id) => ids.has(id)) }));
}

const overlaps = (a: Span, b: Span) => a.startOn <= b.endOn && b.startOn <= a.endOn;
const later = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : a ?? b);

export function queueOrders(input: {
  lines: QueueLine[]; held: QueueHeld[]; timelines: Map<string, QueueTimeline>; calendar: WorkCalendar; today: string;
}): QueueResult {
  const { lines, held, timelines, calendar: cal, today } = input;
  const first = nextWorkday(today, cal);

  /*
   * 잡힌 배치의 구간 · 회수일. 시간표를 모르면 그 시작일 하루만 차지한 것으로 본다.
   * 지난 날짜로 남은 계획은 오늘(다음 근무일)에 시작하는 것으로, 시간표보다 늦어진 진행 중 지시는 오늘 자리까지
   * 차지하고 오늘보다 앞서 끝나지 않는 것으로 본다 - 아직 끝나지 않았기 때문이다 (전체 검토 2026-11-30).
   */
  const heldSpans = held.map((h) => {
    const full = timelines.get(h.dm);
    const tl = full && h.endSeq != null ? { ...full, steps: cutStepsAt(full.steps, h.endSeq) } : full;
    const start = h.kind === 'PLAN' && h.startOn < first ? first : h.startOn;
    let span: Span = tl ? spanOf(start, tl, h.startMin, cal)
      : { startOn: start, endOn: start, lastOn: null, next: null, workEndOn: null };
    if (h.kind === 'WO') {
      if (span.endOn < first) span = { ...span, endOn: first };
      if (span.lastOn && span.lastOn < first) span = { ...span, lastOn: first };
    }
    return { h, span };
  });

  const order = [...lines].sort((a, b) =>
    (a.shipBy ?? '9999-12-31').localeCompare(b.shipBy ?? '9999-12-31')
    || a.poNo.localeCompare(b.poNo) || a.itemCode.localeCompare(b.itemCode));

  /* 제품마다 다음에 볼 자리 */
  const cursor = new Map<string, string>();
  /* 이번 셈에서 넣은 자리도 잡힌 것이 된다 */
  const taken = new Map<string, Span[]>();
  /* 이 자리를 막는 배치들 - 잡힌 것과 이번 셈에서 넣은 것 */
  const blockers = (product: string, s: Span) =>
    [...heldSpans.filter((x) => x.h.product === product).map((x) => x.span), ...(taken.get(product) ?? [])]
      .filter((b) => overlaps(b, s));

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
        /* 막히면 다음 칸과 막은 배치가 끝난 다음 근무일 가운데 늦은 쪽으로 - 주 중간에 걸친 배치가 칸 둘을 먹지 않게 */
        for (let guard = 0; span.next && guard < 520; guard++) {
          const bl = blockers(product, span);
          if (bl.length === 0) break;
          at = bl.reduce((m, b) => later(m, nextWorkday(addDays(b.endOn, 1), cal))!, span.next);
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
    /* 이은 계획 · 지시의 회수일을 모르면 여유도 모른다 - «문제 없음» 으로 보이지 않게 */
    if (mineHeld.some((x) => !x.span.lastOn)) {
      o.note = `${mineHeld.filter((x) => !x.span.lastOn).map((x) => x.h.label).join(' · ')} 의 공정 시간표가 없어 회수일을 셀 수 없습니다`;
      return o;
    }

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
    weeksLeft: lastOn ? Math.max(0, Math.ceil(daysBetween(today, lastOn) / 7)) : null,
  };
}
