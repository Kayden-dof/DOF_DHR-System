import type { NavItem } from './nav';
import type { RoleCode } from '@/lib/roles';
import { canOpen } from '@/lib/access';

/* ---------------------------------------------------------------------------
   구역별 하위 메뉴

   화면마다 제 제목과 제 주 동작을 스스로 낸다. 구역 레이아웃이 제목을 내면
   "자재 / 자재 관리 / 자재 로트" 처럼 제목이 세 겹으로 쌓이고, 설명문도 둘이
   된다. 어느 쪽이 이 화면의 이름인지 읽는 사람이 매번 판단해야 한다.

   레이아웃에는 권한 확인만 남기고 하위 메뉴 목록만 여기서 나눠 쓴다.
--------------------------------------------------------------------------- */

export const PRODUCTION_NAV: NavItem[] = [
  /* 구역 개요 (사용자 2026-11-30 «각 메뉴별 대표 화면이 있으면 좋을거 같고»). 레일은 여는 첫 탭으로 가므로 개요가 먼저 뜬다 */
  { href: '/production/overview', label: '개요' },
  /*
   * 요청 대장(F705)은 작업 지시의 출발점이라 그 앞에 둔다 (사용자 2026-12-17 «출하에 있는게 맞아?? 생산에 있어야 하는거 아냐?»).
   * 12-10 에 출하로 옮겼다가 되돌렸다 - 12-16 부터 발행 폼에서도 요청을 바로 적는다. 인계는 요청 상세에 그대로 있다.
   */
  { href: '/production/requests', label: '요청' },
  { href: '/production', label: '작업 지시' },
  { href: '/production/plan', label: '일정' },
  /*
   * 원액(PBS 등) 제조는 기록서가 있는 제조 일이라 생산에서 찾는다 (메뉴 위치 감사 2026-12-18). 전에는 자재 ›
   * 증감 · 원액 한 탭에 반납 · 폐기와 섞여 있었다. 만든 원액 로트는 지금처럼 자재 로트 · 재고에 그대로 보인다.
   *
   * «제품»(제품표준서 작업대)은 뺐다 - 같은 작업대가 설정 › 제품표준서에도 있어 두 곳이었다. 제품 셋업은
   * 드물게 하는 기준정보 일이라 설정 › 제품 묶음 한 곳에 둔다. /production/setup 은 그리로 넘긴다.
   */
  { href: '/production/solution', label: '원액' },
];

/*
 * 일하는 순서대로 놓는다 (메뉴 위치 감사 2026-12-18): 모자란 것을 보고(소요 · 부족) → 사고(발주) → 받고(입고 · 로트)
 * → 있는 것을 보고(재고) → 반납 · 폐기 · 조정(증감). 품목은 기준정보라 끝. 입고 단추가 «자재 로트» 탭에 있어
 * «입고» 를 찾는 사람이 못 찾았다 - 탭 이름에 입고를 넣는다. 주소는 그대로다.
 */
export const MATERIAL_NAV: NavItem[] = [
  { href: '/material/overview', label: '개요' },
  { href: '/material/needs', label: '소요 · 부족' },
  { href: '/material/orders', label: '발주' },
  { href: '/material', label: '입고 · 로트' },
  { href: '/material/stock', label: '재고' },
  { href: '/material/movement', label: '증감' },
  { href: '/material/items', label: '품목' },
];

/* 설비 목록과 배치도 (0125). 배치도는 방을 그리고 설비를 놓는 자리다 */
export const EQUIPMENT_NAV: NavItem[] = [
  { href: '/equipment', label: '설비' },
  { href: '/equipment/plan', label: '배치도' },
];

export const SHIPPING_NAV: NavItem[] = [
  /* 출하 첫 주소(/shipping)가 개요다 (2026-11-30). 전에는 맨 앞 탭으로 넘기기만 했다 */
  { href: '/shipping', label: '개요' },
  /*
   * 출하 승인은 품질 몫이라 뺐다 (0160 · 사용자 2026-11-25 «생산팀에서만 굴러가는거라서 출하 승인
   * 기능이 … 해당사항이 없거든»). 배치가 끝나면 멸균 위탁 → 회수 · 멸균 보고서 → 출고 차례다.
   */
  /* 발주가 들어오면 주문을 먼저 적는다 (0159 · 사용자 2026-11-25). 출고는 그 주문 줄로 한다 */
  { href: '/shipping/orders', label: '수주' },
  { href: '/shipping/steril', label: '멸균 위탁' },
  { href: '/shipping/ship', label: '출고' },
  /* 한 달 동안 출고한 것을 보기만 (사용자 2026-12-07 «볼수있는 정도의 기능이면 충분») */
  { href: '/shipping/supply', label: '공급내역' },
];

/*
 * 조회는 추적을 위한 자리만 둔다 (사용자 지시 2026-09-01). 원가는 돈 이야기라
 * 경영으로 옮겼다 - 계보를 되짚는 일과 얼마가 드는지 보는 일은 같은 물음이
 * 아니다.
 */
export const TRACE_NAV: NavItem[] = [
  { href: '/trace', label: '계보 추적' },
  /* 하위 탭에 없어 주소를 알아야 들어갔다 (차림표 점검 2026-12-10) */
  { href: '/trace/verify', label: '인쇄물 조회' },
  /*
   * 감사추적 - 누가 언제 무엇을 고쳤는지 되짚는 자리라 조회에 둔다 (메뉴 위치 감사 2026-12-18). 설정 › 사람에
   * 있을 때는 경영열람 레일에 설정이 없어 열 권한이 있어도 들어갈 길이 없었다. /settings/audit 은 넘긴다.
   */
  { href: '/trace/audit', label: '감사추적' },
];

/**
 * 경영. 원가는 품질책임자에게만 막힌다 - 그쪽이 보는 것은 돈이 아니라 기준이다.
 * 못 여는 탭을 보이지 않게 한다 - 눌러서 막히는 것보다 낫다.
 */
export function boardNav(canSeeCost: boolean): NavItem[] {
  return canSeeCost
    ? [{ href: '/board', label: '경영 현황' }, { href: '/board/cost', label: '원가' }]
    : [{ href: '/board', label: '경영 현황' }];
}

/*
 * 넷으로 묶는다 (UI/UX 검수 2026-11-11 «설정 탭 13개 한 줄»). 열세 칸이 한 줄에
 * 섞여 있어 품목 옆에 형명 체계, 백업 옆에 권한이 왔다. 무엇을 다루는가로 묶고
 * 자주 여는 묶음을 앞에 둔다. 주소와 칸 수는 그대로다 - 한 번에 가는 길이 줄지 않는다.
 */
export const SETTINGS_NAV: NavItem[] = [
  { href: '/settings', label: '개요' },
  { href: '/settings/product', label: '제품 세우기', group: '제품' },
  { href: '/settings/dmr', label: '제품표준서', group: '제품' },
  /* 완제품 사용기간(유효기한 근거)은 공급자 화면 안에 있었다 - 제품 기준정보라 여기로 (메뉴 위치 감사 2026-12-18) */
  { href: '/settings/shelf-life', label: '사용기간', group: '제품' },
  { href: '/settings/model', label: '형명 체계', group: '제품' },
  { href: '/settings/docs', label: '문서 대조', group: '제품' },
  /* 자재 › 품목(사들이는 자재만)과 이름이 같아 헷갈렸다 - 여기는 완제품까지 (차림표 점검 2026-12-10) */
  { href: '/settings/items', label: '품목 전체', group: '자재' },
  { href: '/settings/suppliers', label: '공급자', group: '자재' },
  { href: '/settings/users', label: '사용자', group: '사람' },
  { href: '/settings/access', label: '권한', group: '사람' },
  { href: '/settings/brand', label: '회사 표시', group: '시스템' },
  { href: '/settings/numbering', label: '채번 규칙', group: '시스템' },
  { href: '/settings/backup', label: '백업', group: '시스템' },
];

/**
 * 설정 하위 차림표. 그 사람이 못 여는 자리는 빼고 낸다.
 *
 * 못 여는 자리를 보여 주고 눌렀을 때 막는 것보다 아예 보이지 않는 편이 낫다 -
 * 경영의 원가 탭을 역할에 따라 낸 것과 같은 규율이다.
 *
 * ── 목록을 손으로 들지 않는다 ─────────────────────────────────────────────
 * 전에는 "시스템관리자만 여는 셋" 을 여기에 따로 적어 두었다. 역할마다 여는
 * 자리가 달라지자(생산관리자 · 품질책임자) 그 목록으로는 더 이상 답할 수 없고,
 * 무엇보다 **화면의 판정과 여기의 목록이 서로 모르는 사이**였다.
 *
 * 이제 권한 매트릭스(lib/access.ts)에서 그대로 읽는다. 그 표는 npm run access
 * 가 실제로 두드려 대조하므로, 차림표가 화면의 판정과 갈라질 수 없다.
 */
export function settingsNav(roles: RoleCode[], screens?: ReadonlyMap<string, boolean>): NavItem[] {
  return SETTINGS_NAV.filter((n) => canOpen(n.href, roles, screens));
}

/*
 * 레일의 구역 칸과 그 하위 탭 (사용자 결정 2026-11-27 · 경영 화면 점검).
 *
 * 구역 칸은 그 안에 여는 탭이 하나라도 있으면 내고, 누르면 여는 첫 탭으로 바로 간다. 경영열람은
 * 자재에서 재고만, 출하에서 수주만 연다 - 구역 첫 화면(/material)이 닫혀 있다고 구역째 감추면
 * 열어 준 탭에 갈 길이 없다. 출하가 먼저 쓰던 방식(첫 탭으로 바로)을 구역 전부에 건다.
 */
export const SECTION_TABS: Record<string, NavItem[]> = {
  '/production': PRODUCTION_NAV,
  '/material': MATERIAL_NAV,
  '/equipment': EQUIPMENT_NAV,
  '/shipping': SHIPPING_NAV,
};
