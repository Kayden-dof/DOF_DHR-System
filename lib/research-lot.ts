/* ---------------------------------------------------------------------------
   연구용 시약 로트 (0198)

   현장 투입 · 기록서 투입 · 관리 강제 투입의 로트 목록은 연구용 샘플 배치에서 품목마다 «rs:품목 id» 줄을
   낸다 - 그 품목의 연구용 로트가 아직 없어도 고를 수 있게. 투입 직전에 여기서 진짜 로트 id 로 바꾼다
   (research_lot_for 가 없으면 만든다). 연구용 배치인지 · 정식 배치에 쓰지 않는지는 DB 가 본다.
   세 액션이 같은 길을 지나야 한다 - 하나라도 빠지면 «rs:…» 가 uuid 자리로 가서 실패한다 (0198 최종 검토 I-2).
--------------------------------------------------------------------------- */

/** lib/db.ts 의 Db 와 시험 도구가 둘 다 맞는 모양 */
interface ValDb {
  val<T = unknown>(sql: string, params?: unknown[]): Promise<T | null | undefined>;
}

/** 고른 값이 «rs:품목 id» 면 그 품목의 연구용 로트 id, 아니면 그대로 */
export async function resolveLotId(db: ValDb, picked: string): Promise<string> {
  if (!picked.startsWith('rs:')) return picked;
  const id = await db.val<string>(`select research_lot_for($1)::text`, [picked.slice(3)]);
  if (!id) throw new Error('연구용 로트를 만들지 못했습니다');
  return id;
}
