/* ---------------------------------------------------------------------------
   계정별 화면 꾸밈 - 즐겨찾기 · 현황 배치 (0228 · 사용자 2026-12-21)

   Maison 대시보드의 UX 를 옮긴 것이다. 사람마다 자주 여는 화면을 별로 찍어 레일 맨 위에
   두고, 현황 첫 화면의 숫자 칸과 판을 골라 차례 · 폭을 바꾼다. 저장은 계정에 한다
   (user_ui_pref) - 다른 PC 에서도 같은 현황이 보인다.

   이 파일은 화면(클라이언트)과 서버가 같이 읽는다. DB 를 부르지 않는다.
--------------------------------------------------------------------------- */

export const FAVORITE_MAX = 12;

/** 현황 숫자 칸 열쇠 - 화면(app/(admin)/page.tsx)의 stats 와 같은 차례가 기본이다 */
export const BOARD_STATS = [
  { key: 'wo_open',        label: '진행 중인 배치' },
  { key: 'open_records',   label: '마감 안 된 공정' },
  { key: 'unprinted_days', label: '미마감 일차' },
  { key: 'await_release',  label: '출고 대기' },
  { key: 'expiring',       label: '기한 임박 자재' },
  { key: 'reorder',        label: '최소 재고선 아래' },
  { key: 'eq_due',         label: '설비 밸리데이션' },
  { key: 'so_open',        label: '출고할 수주' },
] as const;

/** 현황 판 - 기본 차례 */
export const BOARD_PANELS = [
  { id: 'todo',     label: '오늘 조치할 일', note: '기한이 14일 안이거나 지난 일 모음' },
  { id: 'batches',  label: '진행 중인 배치', note: '발행 · 진행 중 · 재단 완료 배치' },
  { id: 'expiring', label: '유효기한 임박',  note: '쓸 수 있는 자재 로트 가운데 기한이 다가온 것' },
  { id: 'pending',  label: '마감 대기',      note: '기록서를 아직 내지 않은 일차' },
  { id: 'recent',   label: '최근 활동',      note: '감사추적 최근 줄' },
] as const;

export type StatKey = (typeof BOARD_STATS)[number]['key'];
export type PanelId = (typeof BOARD_PANELS)[number]['id'];

/** 숫자 칸은 넷 이상 (한 줄을 채운다) · 여덟까지 (있는 것 전부) */
export const STAT_MIN = 4;

export interface BoardPanel { id: PanelId; wide: boolean }
export interface BoardLayout { stats: StatKey[]; panels: BoardPanel[] }

export const DEFAULT_BOARD: BoardLayout = {
  stats: BOARD_STATS.map((s) => s.key),
  panels: BOARD_PANELS.map((p) => ({ id: p.id, wide: true })),
};

const STAT_SET = new Set<string>(BOARD_STATS.map((s) => s.key));
const PANEL_SET = new Set<string>(BOARD_PANELS.map((p) => p.id));

/**
 * 저장된 값(또는 화면이 보낸 값)을 믿을 수 있는 배치로. 모르는 열쇠 · 겹친 열쇠는 버린다.
 *  - 숫자 칸이 넷보다 적으면 숫자 칸만 기본으로 돌아간다.
 *  - 판은 하나도 없어도 된다 (숫자 띠만). 꺼 둔 판은 hidden 에 적어 둔다 - 그래야 저장한 뒤에
 *    코드에 새로 생긴 판을 «꺼 둔 것» 과 가려서 맨 뒤에 붙여 보인다.
 */
export function normalizeBoard(raw: unknown): BoardLayout & { hidden: PanelId[] } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

  const stats: StatKey[] = [];
  for (const k of Array.isArray(r.stats) ? r.stats : []) {
    if (typeof k === 'string' && STAT_SET.has(k) && !stats.includes(k as StatKey)) stats.push(k as StatKey);
  }

  if (!Array.isArray(r.panels)) {
    return { stats: stats.length >= STAT_MIN ? stats : DEFAULT_BOARD.stats, panels: DEFAULT_BOARD.panels, hidden: [] };
  }
  const panels: BoardPanel[] = [];
  for (const p of r.panels) {
    const id = p && typeof p === 'object' ? (p as { id?: unknown }).id : undefined;
    if (typeof id === 'string' && PANEL_SET.has(id) && !panels.some((x) => x.id === id)) {
      panels.push({ id: id as PanelId, wide: (p as { wide?: unknown }).wide !== false });
    }
  }
  const hidden: PanelId[] = [];
  for (const h of Array.isArray(r.hidden) ? r.hidden : []) {
    if (typeof h === 'string' && PANEL_SET.has(h) && !panels.some((x) => x.id === h)
        && !hidden.includes(h as PanelId)) hidden.push(h as PanelId);
  }
  for (const p of BOARD_PANELS) {
    if (!panels.some((x) => x.id === p.id) && !hidden.includes(p.id)) panels.push({ id: p.id, wide: true });
  }
  return { stats: stats.length >= STAT_MIN ? stats : DEFAULT_BOARD.stats, panels, hidden };
}

/** 즐겨찾기 주소 목록을 믿을 수 있는 꼴로 ('/' 로 시작 · 빈칸 · ? · # 없음 · 겹침 없음 · 12개) */
export function normalizeFavorites(raw: unknown): string[] {
  const out: string[] = [];
  for (const p of Array.isArray(raw) ? raw : []) {
    if (typeof p !== 'string') continue;
    if (!/^\/[^\s?#]*$/.test(p) || out.includes(p)) continue;
    out.push(p);
    if (out.length >= FAVORITE_MAX) break;
  }
  return out;
}
