/* ---------------------------------------------------------------------------
   경영 현황 «앞으로 괜찮은가» (사용자 2026-12-23 «경영진은 뭐가 보고싶을지 고민해봐» → 네 가지 다)

   지금까지의 경영 현황은 «얼마나 만들고 팔았나» 였다. 경영진이 먼저 묻는 것은 그다음이다.

     수주 마감 위험   열린 수주 줄 가운데 생산 차례로 마감을 넘기거나 빠듯한 것 - 생산 개요의 판정 그대로
                      (lib/production-queue · 판정은 말만 한다)
     출고 대기 물량   만들어 둔 제품이 출고까지 어느 단계에 몇 개 있나 (재단 완료 → 포장 → 멸균 → 회수 → 출하 승인)
     남은 원재료      지금 재고로 표준 배치를 몇 번 더 돌릴 수 있나 - 자재 › 소요 · 부족과 같은 셈
                      (order_material_check · 이미 잡힌 계획 · 진행 중 지시의 몫은 먼저 뺀다)
     배치별 수율 · 원가 최근 배치마다 넣은 장 · 나온 개 · 개당 원가 (v_batch_cost)

   셈은 이 파일의 순수 함수 한 곳이다 - 화면(/board)과 인쇄(/print/board)가 같은 값을 그린다 (시험 BO-*).
   판정을 새로 만들지 않는다. 다른 화면이 이미 정한 잣대를 모아 보여 줄 뿐이다 (§1).
--------------------------------------------------------------------------- */

import type { LineOutlook, QueueLine, QueueResult, Verdict } from './production-queue';
import type { StockRow } from './order-plan-db';

/* ── 수주 마감 위험 ─────────────────────────────────────────────────────── */

export interface RiskLine {
  lineId: string; poNo: string; customer: string; itemCode: string;
  shipBy: string | null; leftQty: number;
  verdict: Verdict;
  /** 마감 - 마지막 회수일 (음수면 늦음) */
  slackDays: number | null;
  finishOn: string | null;
  /** 이은 계획이 마감 뒤에 끝나는 것 - 일정에서 당기면 된다 */
  heldLate: boolean;
}

/** 위험한 줄 먼저 (가속 필요 → 빠듯함), 같은 판정 안에서는 출고 마감 이른 순 */
export function riskLines(lines: QueueLine[], result: QueueResult): RiskLine[] {
  const byId = new Map(lines.map((l) => [l.lineId, l]));
  const rank: Record<string, number> = { late: 0, tight: 1 };
  return result.lines
    .filter((o): o is LineOutlook => o.verdict === 'late' || o.verdict === 'tight')
    .map((o) => {
      const l = byId.get(o.lineId);
      return {
        lineId: o.lineId, poNo: l?.poNo ?? '', customer: l?.customer ?? '', itemCode: l?.itemCode ?? '',
        shipBy: l?.shipBy ?? null, leftQty: l?.leftQty ?? 0,
        verdict: o.verdict, slackDays: o.slackDays, finishOn: o.finishOn, heldLate: o.heldLate.length > 0,
      };
    })
    .sort((a, b) => rank[a.verdict] - rank[b.verdict]
      || (a.shipBy ?? '9999').localeCompare(b.shipBy ?? '9999') || a.poNo.localeCompare(b.poNo));
}

/** 출고할 수주 표의 판정 칸 - 줄마다 (판정을 낼 수 없는 줄은 없음) */
export function verdictOf(result: QueueResult | null): Map<string, Verdict> {
  return new Map((result?.lines ?? []).map((o) => [o.lineId, o.verdict]));
}

export const VERDICT_LABEL: Partial<Record<Verdict, string>> = {
  late: '가속 필요', tight: '빠듯함', ok: '여유', none: '마감 없음', unknown: '셀 수 없음',
};

/** 한 줄 풀이. 사실만 - 며칠 넘기는가 / 며칠 남는가 */
export function riskText(r: RiskLine): string {
  if (r.verdict === 'late') {
    if (r.heldLate) return '이은 계획이 마감 뒤에 끝납니다 · 일정에서 당기기';
    return r.slackDays != null && r.slackDays < 0 ? `지금 차례면 마감을 ${-r.slackDays}일 넘깁니다` : '지금 차례면 마감을 넘깁니다';
  }
  return r.slackDays != null ? `여유 ${r.slackDays}일 · 첫 배치가 밀리면 넘깁니다` : '첫 배치가 밀리면 넘깁니다';
}

/* ── 출고 대기 물량 ─────────────────────────────────────────────────────── */

/** 출고 전 단계 차례. 출고 완료 · 폐기는 «대기» 가 아니다 */
export const PIPE_STAGES = ['CUT', 'PACKED', 'STERILIZING', 'TESTED', 'RELEASE_APPROVED'] as const;
export type PipeStage = typeof PIPE_STAGES[number];

export interface PipeRow { status: string; lots: number; qty: number; oldest: string | null }
export interface PipeStageSum { stage: PipeStage; lots: number; qty: number; oldest: string | null }

/** 단계마다 하나씩, 없는 단계는 0 으로 채워 늘 같은 자리에 둔다 */
export function pipeline(rows: PipeRow[]): { stages: PipeStageSum[]; total: number; releasable: number } {
  const stages = PIPE_STAGES.map((stage) => {
    const r = rows.find((x) => x.status === stage);
    return { stage, lots: r?.lots ?? 0, qty: r?.qty ?? 0, oldest: r?.oldest ?? null };
  });
  const total = stages.reduce((a, s) => a + s.qty, 0);
  return { stages, total, releasable: stages.find((s) => s.stage === 'RELEASE_APPROVED')!.qty };
}

/* ── 남은 원재료 ────────────────────────────────────────────────────────── */

export interface BatchesLeft {
  code: string; name: string; type: string; uom: string; band: string | null;
  /** 표준 배치 한 번에 드는 양 */
  perBatch: number;
  /** 재고 - 이미 잡힌 몫 (계획 · 진행 중 지시 · 다른 주문) */
  free: number; onOrder: number; nextOn: string | null;
  /** 지금 재고로 / 발주 중인 것까지 들어오면 더 돌릴 수 있는 배치 수 */
  now: number; withOrder: number;
}

/**
 * 표준 배치 하나(kind THIS · n=1)를 넣은 order_material_check 줄을 «몇 배치분» 으로 바꾼다.
 * 양을 모르는 줄(unknown)과 이 배치가 쓰지 않는 줄은 뺀다. 적은 쪽 먼저 - 맨 앞이 병목이다.
 */
export function batchesLeft(rows: StockRow[]): BatchesLeft[] {
  return rows
    .filter((r) => !r.unknown && r.this_qty > 0)
    .map((r) => {
      const free = r.stock - r.other_qty;
      const per = r.this_qty;
      return {
        code: r.code, name: r.name, type: r.type, uom: r.uom, band: r.band,
        perBatch: per, free, onOrder: r.on_order, nextOn: r.next_expected_on,
        now: Math.max(0, Math.floor(free / per + 1e-9)),
        withOrder: Math.max(0, Math.floor((free + r.on_order) / per + 1e-9)),
      };
    })
    .sort((a, b) => a.now - b.now || a.withOrder - b.withOrder || a.code.localeCompare(b.code));
}

/* ── 배치별 수율 · 원가 ─────────────────────────────────────────────────── */

export interface YieldRow {
  wo_id: string; batch_no: string; item_code: string; status: string; made_on: string | null;
  sheets: number; produced: number; sampled: number; scrap: number;
  material: string | null; conv: string | null;
}
export interface BatchYield extends YieldRow {
  /** 장입 한 장에서 나온 개수 */
  perSheet: number | null;
  /** 개당 자재 원가 · 공수 · 설비까지 */
  unitMaterial: number | null; unitTotal: number | null;
  /** 재단 뒤 공정이 남아 원가가 아직 다 들지 않았다 */
  open: boolean;
}

export function batchYields(rows: YieldRow[]): { rows: BatchYield[]; avgPerSheet: number | null; avgUnit: number | null } {
  const out = rows.map((r) => {
    const mat = r.material == null ? null : Number(r.material);
    const conv = r.conv == null ? null : Number(r.conv);
    return {
      ...r,
      perSheet: r.sheets > 0 ? r.produced / r.sheets : null,
      unitMaterial: mat != null && r.produced > 0 ? mat / r.produced : null,
      unitTotal: mat != null && r.produced > 0 ? (mat + (conv ?? 0)) / r.produced : null,
      open: r.status !== 'DONE',
    };
  });
  /* 평균은 끝난 배치만 - 진행 중 배치는 원가가 덜 들어 평균을 끌어내린다. 합 ÷ 합 (배치 평균의 평균이 아니다) */
  const done = out.filter((r) => !r.open);
  const sheets = done.reduce((a, r) => a + r.sheets, 0);
  const made = done.reduce((a, r) => a + r.produced, 0);
  const mat = done.reduce((a, r) => a + (r.material == null ? 0 : Number(r.material)), 0);
  return {
    rows: out,
    avgPerSheet: sheets > 0 ? made / sheets : null,
    avgUnit: made > 0 && done.some((r) => r.material != null) ? mat / made : null,
  };
}
