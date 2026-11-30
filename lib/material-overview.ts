/* ---------------------------------------------------------------------------
   자재 개요 - 발주가 필요한 자재 한 목록 (순수 함수 · 구역 개요 2026-11-30)

   사용자 2026-11-30 «수주에 따른 부족 수량 및 발주 필요 마감일, 그리고 발주 필요한 경우라면 발주 링크 등..»

   두 출처를 품목 한 줄로 합친다.
     ORDER  수주 · 일정 - 열린 수주를 생산 차례대로 놓은 모자람 (order_material_check · 0188)
     MIN    재고선 아래 - v_reorder_alert (발주 탭 · 현황 띠와 같은 뷰), 모자람 = 기준선 - 보유 - 발주중
   원료의 두께 구간 줄은 구간마다 따로 두고, 재고선(구간 없음)은 구간 없는 줄과만 합친다.
   둘 다 걸리면 이유 둘, 모자람은 큰 쪽. 차례는 발주 마감 이른 순, 마감을 모르는 줄은 뒤.
--------------------------------------------------------------------------- */

import type { StockRow } from './order-plan-db';

export type NeedReason = 'ORDER' | 'MIN';

export interface NeedLine {
  itemId: string; code: string; name: string; type: string; uom: string; band: string | null;
  need: number | null; stock: number; onOrder: number; short: number;
  orderBy: string | null; leadDays: number | null;
  reasons: NeedReason[];
  /** 원액 - 사지 않고 만든다 */
  solution: boolean;
}

export interface ReorderAlert {
  id: string; code: string; name: string; usage_uom: string;
  on_hand: string; on_order: string; min_stock: string; lead_days: number | null;
}

export function mergeNeeds(short: StockRow[], alerts: ReorderAlert[]): NeedLine[] {
  const out = new Map<string, NeedLine>();
  for (const r of short) {
    if (!(r.short > 0)) continue;
    out.set(`${r.item_id}|${r.band ?? ''}`, {
      itemId: r.item_id, code: r.code, name: r.name, type: r.type, uom: r.uom, band: r.band,
      need: r.need, stock: r.stock, onOrder: r.on_order, short: r.short,
      orderBy: r.order_by, leadDays: r.lead_days, reasons: ['ORDER'], solution: r.type === 'SOLUTION',
    });
  }
  for (const a of alerts) {
    const gap = Number(a.min_stock) - Number(a.on_hand) - Number(a.on_order);
    if (!(gap > 0)) continue;
    const k = `${a.id}|`;
    const hit = out.get(k);
    if (hit) {
      hit.reasons.push('MIN');
      hit.short = Math.max(hit.short, gap);
      continue;
    }
    out.set(k, {
      itemId: a.id, code: a.code, name: a.name, type: '', uom: a.usage_uom, band: null,
      need: null, stock: Number(a.on_hand), onOrder: Number(a.on_order), short: gap,
      orderBy: null, leadDays: a.lead_days, reasons: ['MIN'], solution: false,
    });
  }
  return [...out.values()].sort((a, b) =>
    (a.orderBy ?? '9999-12-31').localeCompare(b.orderBy ?? '9999-12-31')
    || a.code.localeCompare(b.code)
    || Number(a.band === null) - Number(b.band === null) || (a.band ?? '').localeCompare(b.band ?? ''));
}

/** 화면이 쓰는 목록. 수주 셈을 못 읽었으면(null) 그 몫 없이 재고선 아래만 */
export function overviewNeeds(short: StockRow[] | null, alerts: ReorderAlert[]): NeedLine[] {
  return mergeNeeds(short ?? [], alerts);
}
