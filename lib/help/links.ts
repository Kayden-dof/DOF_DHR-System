/* ---------------------------------------------------------------------------
   사용안내 답 속 화면 링크 (사용자 2026-12-10 «안내할때 바로 그 화면으로 갈수있게
   링크를 같이 제공해주는편이 좋겟어»)

   답은 가야 할 화면을 [생산 › 요청](/production/requests) 꼴로 적는다 (./ask.ts RULES).
   질문창은 그 사람이 지금 앉은 역할로 열 수 있는 주소일 때만 누르는 링크로
   그리고, 아니면 이름만 남긴다. 링크를 고르는 것은 답이지만 여는 것은 권한 표다
   (화면 틀이 lib/access.ts canOpen 으로 셈해 넘긴다).

   화면 부품에서도 쓰므로 아무것도 끌어오지 않는다.
--------------------------------------------------------------------------- */

/**
 * 권한 표(ACCESS_ROWS)에 없지만 안내 지식에 있는 주소 → 그 화면이 따르는 권한 표 주소.
 *   내 설정: 관리 쪽(/me)은 누구나 연다(권한 표에 없으면 열림) - 작업자로 앉았으면
 *            화면 틀이 /work/me 로 넘긴다. 현장 쪽은 현장을 여는 사람만.
 *   하위 화면: 시간표는 제품표준서의 문을 따른다 (settings/dmr/timeline/page.tsx).
 *   옮긴 옛 주소: 새 주소로 넘어가므로 새 주소의 문을 따른다.
 * 안내 지식에 고정 주소가 새로 생기면 권한 표에 있거나 여기 있어야 한다 (81 HA-06).
 */
export const LINK_GATES: Readonly<Record<string, string>> = {
  '/me': '/me',
  '/work/me': '/work',
  '/settings/dmr/timeline': '/settings/dmr',
  '/settings/equipment': '/equipment',
  '/shipping/requests': '/production/requests',
  /* 메뉴 위치 감사 2026-12-18 에 옮긴 옛 주소 */
  '/production/setup': '/settings/dmr',
  '/settings/audit': '/trace/audit',
};

/** 이 사람이 지금 열 수 있는 주소. rows 는 권한 표의 주소, can 은 화면 틀의 canOpen */
export function helpLinkPaths(rows: readonly string[], can: (path: string) => boolean): string[] {
  const open = rows.filter(can);
  for (const [p, gate] of Object.entries(LINK_GATES)) if (can(gate)) open.push(p);
  return open;
}

/** [이름](/주소). 이름은 한 줄 40자까지, 주소는 / 로 시작하는 경로 글자만 */
const LINK = /\[([^\]\n]{1,40})\]\((\/[A-Za-z0-9/_-]*)\)/g;

/** 받는 중인 답 끝에 걸린 덜 쓴 링크 («[출하 › 요» · «[생산 › 요청](/prod») */
const PARTIAL = /\[[^\]\n]{0,40}(\](\([^)\s]*)?)?$/;

export type Piece = string | { label: string; href: string };

/**
 * 답 글을 글 조각과 링크로 나눈다. 열 수 없는 주소의 링크는 이름만 남긴다.
 * streaming 이면 끝의 덜 쓴 링크를 숨긴다 - 다 오면 링크로 바뀐다.
 */
export function splitLinks(text: string, open: ReadonlySet<string>, streaming = false): Piece[] {
  const body = streaming ? text.replace(PARTIAL, '') : text;
  const out: Piece[] = [];
  let at = 0;
  for (const m of body.matchAll(LINK)) {
    const [whole, label, href] = m;
    const i = m.index ?? 0;
    if (i > at) out.push(body.slice(at, i));
    out.push(open.has(href) ? { label, href } : label);
    at = i + whole.length;
  }
  if (at < body.length) out.push(body.slice(at));
  /* 이웃한 글 조각은 하나로 */
  return out.reduce<Piece[]>((acc, p) => {
    const last = acc[acc.length - 1];
    if (typeof p === 'string' && typeof last === 'string') acc[acc.length - 1] = last + p;
    else acc.push(p);
    return acc;
  }, []);
}
