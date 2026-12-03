/* ---------------------------------------------------------------------------
   현장 준비 카드 «챙길 것» 의 재고 칸

   화면에 이미 온 로트를 품목마다 더한다 (새 질의를 만들지 않는다 - 준비 카드 머리말).
   연구용 샘플 배치면 lots 에 품목마다 «연구용 RS-…» 줄이 하나 온다 (page.tsx · qty_available 0 · research).
   그 품목은 연구용 로트를 쓰고 연구용 로트는 재고가 줄지 않으므로(0198) 모자랄 수 없다 - 정식 재고가
   적다고 «모자람» 을 띄우면 틀린 경고다 (사용자 2026-12-03 B261201-01 점검에서 찾음).
   원재료 · 완제품은 연구용 줄이 없으니 연구용 배치에서도 정식 재고로 본다.
--------------------------------------------------------------------------- */

export interface PrepLot { item_id: string; qty_available: string | number; research?: boolean }
export interface PrepStock {
  /** 정식 로트 잔여의 합 */
  have: number;
  /** 이 품목에 연구용 로트 줄이 있다 - 재고 무제한 */
  research: boolean;
}

/** 품목 id → 재고 */
export function prepStock(lots: PrepLot[]): Map<string, PrepStock> {
  const m = new Map<string, PrepStock>();
  for (const l of lots) {
    const cur = m.get(l.item_id) ?? { have: 0, research: false };
    if (l.research) cur.research = true;
    else cur.have += Number(l.qty_available);
    m.set(l.item_id, cur);
  }
  return m;
}

/** 모자람을 짚을지 - 양을 알고, 연구용이 아니고, 정식 재고가 필요량보다 적을 때만 */
export function prepShort(s: PrepStock | undefined, need: { known: boolean; qty: number }): boolean {
  if (!need.known || s?.research) return false;
  return (s?.have ?? 0) < need.qty;
}
