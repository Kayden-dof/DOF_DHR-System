/* ---------------------------------------------------------------------------
   설비 검교정 주기 (0126)

   주기와 «기한 없음» 날짜 읽기를 한 곳에 둔다. 화면마다 따로 읽으면 같은
   설비가 화면마다 다르게 보인다 (§10).
--------------------------------------------------------------------------- */

export type CheckCycle = 'ANNUAL' | 'ONCE' | 'NONE';

export const CHECK_CYCLES: { code: CheckCycle; label: string }[] = [
  { code: 'ANNUAL', label: '매년' },
  { code: 'ONCE', label: '최초 설치시 1회' },
  { code: 'NONE', label: '대상 아님' },
];

export const cycleLabel = (c: string | null | undefined) =>
  CHECK_CYCLES.find((x) => x.code === c)?.label ?? '매년';

/** 1회 검교정은 만료일을 9999-12-31 로 적는다 (0126) */
export const NO_EXPIRY = '9999-12-31';

export const isNoExpiry = (d: string | null | undefined) => !!d && d >= '9000-01-01';

/* ---------------------------------------------------------------------------
   만료 갈래. 설비 화면의 거르개와 점검표 인쇄(/print/equipment-check)가 같은 셈을
   쓴다 - 화면에 26대인데 종이에 25대가 찍히면 안 된다.
--------------------------------------------------------------------------- */
export type ExpiryState = 'valid' | 'soon' | 'gone' | 'none';

export function expiryState(
  e: { check_cycle: string; valid_until: string | null; days_left: number | null },
  warnDays: number,
): ExpiryState {
  if (e.check_cycle === 'NONE') return 'none';
  if (e.valid_until === null || (e.days_left ?? -1) < 0) return 'gone';
  return e.days_left !== null && e.days_left <= warnDays ? 'soon' : 'valid';
}

/**
 * 설비가 있는 곳. 배치도에서 정한 방(0125)이 먼저다. 아직 방을 정하지 않은 설비는 비고의
 * «… · 설치 2025-03-25 · 기계실 · 관리 압력» 에서 설치일 다음 토막을 읽는다. 둘 다 없으면
 * null - 지어내지 않고 종이에 빈칸으로 두어 손으로 적게 한다.
 */
export function equipmentPlace(
  e: { room_name: string | null; to_room_name: string | null; note: string | null },
): string | null {
  if (e.room_name) return e.to_room_name ? `${e.room_name}(→ ${e.to_room_name})` : e.room_name;
  const m = /설치\s*\d{4}-\d{2}-\d{2}\s*·\s*([^·]+)/.exec(e.note ?? '');
  const place = m?.[1].trim();
  return place && !place.startsWith('관리 ') ? place : null;
}

/** 점검표 · 정리표 한 줄 (/print/equipment-check · /print/equipment-list) */
export interface CheckSheetRow {
  id: string; code: string; name: string; note: string | null;
  check_cycle: string; check_items: string | null;
  room_code: string | null; room_name: string | null; to_room_name: string | null;
  performed_on: string | null; valid_until: string | null; days_left: number | null;
}
export interface PlaceGroup<T extends CheckSheetRow = CheckSheetRow> { place: string | null; rows: T[] }

/**
 * 장소별로 묶는다. 한 방을 다 돌고 다음 방으로 가도록 방 번호 차례로 놓고, 패스박스처럼
 * 건너편 방이 붙은 곳은 그 방 바로 뒤에 온다. 장소를 모르는 설비는 맨 끝이다.
 */
export function groupByPlace<T extends CheckSheetRow>(rows: T[]): PlaceGroup<T>[] {
  const codeOf = new Map(rows.filter((e) => e.room_name && e.room_code).map((e) => [e.room_name!, e.room_code!]));
  const by = new Map<string | null, T[]>();
  for (const e of rows) {
    const place = equipmentPlace(e);
    by.set(place, [...(by.get(place) ?? []), e]);
  }
  const base = (place: string) => place.split('(→')[0].trim();
  const cmp = (a: string, b: string) => a.localeCompare(b, 'ko', { numeric: true });
  return [...by].map(([place, xs]) => ({ place, rows: xs.slice().sort((a, b) => cmp(a.code, b.code)) }))
    .sort((a, b) => {
      if (a.place === null || b.place === null) return Number(a.place === null) - Number(b.place === null);
      const [x, y] = [base(a.place), base(b.place)];
      const [cx, cy] = [codeOf.get(x), codeOf.get(y)];
      if (!cx !== !cy) return cx ? -1 : 1;
      return (cx && cy ? cmp(cx, cy) : 0) || cmp(x, y) || cmp(a.place, b.place);
    });
}
