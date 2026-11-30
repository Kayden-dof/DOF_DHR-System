/* ---------------------------------------------------------------------------
   주문에서 생산 계획 - 배치 나누기 · 날짜 놓기 (순수 함수)

   DB 를 읽지 않는다. 화면(생산 > 일정)이 주문 개수 · 형의 장당 개수 · 시료 구간 ·
   공정 시간표를 넘기면, 몇 장을 몇 배치로 언제 시작할지 «제안» 을 돌려준다.
   시스템은 정하지 않는다 - 사람이 고치고 확정한다.

   'use client' 가 아니다 - 서버 화면도 부른다.
--------------------------------------------------------------------------- */

import { DAY, addDays, daysBetween, dayIndex, isOff, planBatch } from './timeline.ts';
import type { Step, WorkCalendar } from './timeline.ts';

/** 시간표 첫 단계의 하루 안 시각 (분). 시간표가 없으면 08:00 */
export function firstStepMin(steps: Step[] | null): number {
  if (!steps || !steps.length) return 480;
  const f = Math.min(...steps.map((x) => x.s));
  return f - dayIndex(f) * DAY;
}

export interface SampleTier { min: number; max: number | null; samples: number }

export interface ProposeInput {
  /** 만들 개수 (시료 빼고) */
  units: number;
  /** model_per_sheet */
  perSheet: number | null;
  sheetMin: number | null;
  sheetMax: number | null;
  /** sample_plan (min_qty · max_qty · sample_qty) */
  sampleTiers: SampleTier[];
  steps: Step[] | null;
  startMin: number;
  calendar: WorkCalendar;
  /** YYYY-MM-DD (KST) */
  today: string;
  dueOn: string | null;
  /** 시간표 없는 판의 배치 간격 (근무일) */
  gapDays: number | null;
}

export interface ProposedBatch {
  sheets: number;
  /** 이 배치에서 만들어지는 개수 (장수 x 장당, 시료 포함) */
  units: number;
  samples: number;
  startOn: string;
  workEndOn: string | null;
  lastOn: string | null;
}

export type Proposal =
  | { ok: true; perSheet: number; units: number; samples: number; sheets: number; batches: ProposedBatch[]; lateDays: number | null; noSteril: boolean }
  | { ok: false; reason: 'no-size' | 'no-units' };

/* 계획의 끝 분은 «끝나는 순간» 이라 그 직전 분의 날이 끝나는 날이다 (24:00 은 그날) */
/** 근무일이면 그날, 아니면 다음 근무일 */
export function nextWorkday(ymd: string, cal: WorkCalendar): string {
  let d = ymd;
  for (let n = 0; isOff(d, cal) && n < 400; n++) d = addDays(d, 1);
  return d;
}

/** n 근무일 뒤 (시작일은 근무일로 맞춘 뒤 센다) */
export function addWorkdays(ymd: string, n: number, cal: WorkCalendar): string {
  let d = nextWorkday(ymd, cal);
  for (let i = 0; i < n; i++) d = nextWorkday(addDays(d, 1), cal);
  return d;
}

/** 배치 개수에 맞는 시료 구간의 시료 수. 구간이 없으면 0 */
export function samplesFor(units: number, tiers: SampleTier[]): number {
  const t = tiers.find((x) => units >= x.min && (x.max == null || units <= x.max));
  return t ? t.samples : 0;
}

/** 장수를 배치로 나눈다: 상한씩, 나머지가 하한보다 적으면 하한으로 (배치가 하나여도 하한) */
function splitSheets(total: number, min: number | null, max: number | null): number[] {
  const lift = (n: number) => (min && n < min ? min : n);
  if (!max || max <= 0 || total <= max) return [lift(total)];
  const out: number[] = [];
  let left = total;
  while (left > max) { out.push(max); left -= max; }
  out.push(lift(left));
  return out;
}

/** 배치마다 그 배치 개수로 시료를 찾는다. 남은 주문 개수에서 시료를 뺀 만큼 담는다 */
function samplesOf(sheets: number[], perSheet: number, units: number, tiers: SampleTier[]): number[] {
  let left = units;
  return sheets.map((s) => {
    const cap = s * perSheet;
    const sm = samplesFor(Math.min(left, cap), tiers);
    left = Math.max(0, left - Math.max(0, cap - sm));
    return sm;
  });
}

/** 만들 개수를 장수 · 배치로 나누고 배치마다 시료를 붙인다 (날짜 없이) */
function sheetPlan(units: number, perSheet: number, sheetMin: number | null, sheetMax: number | null,
  sampleTiers: SampleTier[]): { sheetList: number[]; sm: number[] } {
  /* 시료가 배치마다 붙으므로 장수가 달라지면 시료가 달라진다 - 안정될 때까지 (최대 10번) */
  let total = Math.ceil(units / perSheet);
  let sheetList = splitSheets(total, sheetMin, sheetMax);
  let sm = samplesOf(sheetList, perSheet, units, sampleTiers);
  for (let i = 0; i < 10; i++) {
    const want = Math.ceil((units + sm.reduce((a, b) => a + b, 0)) / perSheet);
    if (want <= total) break;
    total = want;
    sheetList = splitSheets(total, sheetMin, sheetMax);
    sm = samplesOf(sheetList, perSheet, units, sampleTiers);
  }
  return { sheetList, sm };
}

/**
 * 장입 상한 한 배치에 드는 만들 개수의 최대 (시료 빼고 · 사용자 2026-11-26 «장입 상한에 맞춰
 * 만들 개수의 최대치 안내»). 상한 장수 x 장당 개수에서 그 배치의 시료만큼 덜어 낸 값이다 -
 * proposeBatches 와 같은 나누기로 «한 배치» 가 되는 가장 큰 개수를 찾는다.
 * 장당 개수나 장입 상한이 없으면 null.
 */
export function oneBatchMax(perSheet: number | null, sheetMin: number | null, sheetMax: number | null,
  sampleTiers: SampleTier[]): number | null {
  if (perSheet == null || !(perSheet > 0) || sheetMax == null || !(sheetMax > 0)) return null;
  for (let u = sheetMax * perSheet; u > 0; u--) {
    if (sheetPlan(u, perSheet, sheetMin, sheetMax, sampleTiers).sheetList.length === 1) return u;
  }
  return null;
}

/**
 * 한 배치 자리 (구역 개요 · 2026-11-30). 그날 시작하는 배치가 언제 멸균을 보내고(workEndOn) 언제 끝나며(lastOn)
 * 다음 배치를 언제 시작하는가(next). 제안(proposeBatches)과 생산 차례(lib/production-queue.ts)가 같은 셈을 쓴다.
 *   시간표가 있으면   앞 배치 멸균 발송 다음 근무일에 다음 배치
 *   간격만 알면       gapDays 근무일 뒤에 다음 배치, 끝나는 날도 그날로 본다
 *   둘 다 없으면      셋 다 null
 */
export function nextSlot(startOn: string, t: { steps: Step[] | null; startMin: number; gapDays: number | null },
  cal: WorkCalendar): { workEndOn: string | null; lastOn: string | null; next: string | null } {
  const plan = t.steps && t.steps.length ? planBatch(t.steps, startOn, t.startMin, cal) : null;
  if (plan) {
    const workEndOn = addDays(startOn, dayIndex(Math.max(0, plan.sendEnd - 1)));
    return { workEndOn, lastOn: addDays(startOn, dayIndex(Math.max(0, plan.last - 1))), next: nextWorkday(addDays(workEndOn, 1), cal) };
  }
  if (t.gapDays != null) {
    const next = addWorkdays(startOn, t.gapDays, cal);
    return { workEndOn: null, lastOn: next, next };
  }
  return { workEndOn: null, lastOn: null, next: null };
}

export function proposeBatches(input: ProposeInput): Proposal {
  const { units, perSheet, sheetMin, sheetMax, sampleTiers, steps, startMin, calendar, today, dueOn, gapDays } = input;
  if (!(units > 0)) return { ok: false, reason: 'no-units' };
  if (perSheet == null || !(perSheet > 0)) return { ok: false, reason: 'no-size' };

  const { sheetList, sm } = sheetPlan(units, perSheet, sheetMin, sheetMax, sampleTiers);

  const hasSteps = !!steps && steps.length > 0;
  const noSteril = !hasSteps || !steps!.some((x) => x.k === 'ext');
  const first = nextWorkday(today, calendar);
  const batches: ProposedBatch[] = [];
  let startOn = first;
  sheetList.forEach((sheets, i) => {
    const b: ProposedBatch = { sheets, units: sheets * perSheet, samples: sm[i], startOn, workEndOn: null, lastOn: null };
    const s = nextSlot(startOn, { steps, startMin, gapDays }, calendar);
    /* 시간표가 있는 판만 배치의 끝날을 적는다 - 간격만 아는 판은 지금처럼 비워 둔다 */
    if (s.workEndOn) { b.workEndOn = s.workEndOn; b.lastOn = s.lastOn; }
    if (s.next) startOn = s.next;
    batches.push(b);
  });

  let lateDays: number | null = null;
  if (dueOn) {
    const lastB = batches[batches.length - 1];
    const end = lastB.lastOn ?? (gapDays != null ? addWorkdays(lastB.startOn, gapDays, calendar) : null);
    if (end) lateDays = daysBetween(dueOn, end);
  }
  return {
    ok: true, perSheet, units,
    samples: sm.reduce((a, b) => a + b, 0),
    sheets: sheetList.reduce((a, b) => a + b, 0),
    batches, lateDays, noSteril,
  };
}

/** 한 번에 올리는 배치 수의 상한. 한 번 제출이 만드는 계획 수의 모양이다 - 넘으면 만들 개수를 나눠 올린다 (0167) */
export const MAX_BATCHES = 50;
export const TOO_MANY_BATCHES = `한 번에 ${MAX_BATCHES} 배치까지 올릴 수 있습니다. 만들 개수를 나눠 올리십시오`;
export const tooManyBatches = (p: Proposal): boolean => p.ok && p.batches.length > MAX_BATCHES;

export function planNote(p: Extract<Proposal, { ok: true }>, i: number, n: number): string {
  return `장당 ${p.perSheet}개 · ${p.units}개 + 시료 ${p.samples}개 → ${p.sheets}장 · ${i}/${n}`;
}
