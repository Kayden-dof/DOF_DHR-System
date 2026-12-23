/* ---------------------------------------------------------------------------
   오늘 조치할 일 - 화면과 서버가 같이 읽는 것 (사용자 2026-12-21 · 아침 알림 2026-12-23)
--------------------------------------------------------------------------- */

/** 현황 판이 모으는 날수 */
export const TODO_DAYS = 14;
/** 아침 알림이 급하다고 보는 날수. 현황 판이 주황으로 적는 것과 같다 */
export const URGENT_DAYS = 3;

export const TODO_KIND: Record<string, string> = {
  EQ: '설비', LOT: '자재', PO: '발주', SO: '수주', REQ: '요청', PLAN: '배치 계획',
};
export interface TodoRow { kind: string; title: string; sub: string | null; days_left: number | null; href: string }

/** 지났거나, 기록이 없거나, 사흘 안이다 */
export const isUrgent = (t: TodoRow) => t.days_left === null || t.days_left <= URGENT_DAYS;

/** 남은 날을 사람 말로 */
export function todoDue(t: TodoRow): string {
  const n = t.days_left;
  return n === null ? '기록 없음' : n === 0 ? '오늘' : n < 0 ? `${-n}일 지남` : `${n}일 남음`;
}
