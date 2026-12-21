import { OVERVIEW, ENTRIES, type GuideEntry } from './guide-data.ts';
import { normQ } from './gate.ts';
import { EVERYDAY } from './vocab.ts';

/* ---------------------------------------------------------------------------
   사용안내 지식 (사용자 2026-12-10)

   질문창의 바깥 AI 는 코드를 보지 못한다. 이 지식만 보고 답한다. 그래서 화면에
   실제로 있는 이름 · 단추 · 칸 · 오류 문구를 그대로 옮겨 둔다 (./guide-data.ts).

   ── 화면을 고치면 여기도 고친다 ───────────────────────────────────────────
   단추 이름이 바뀌었는데 지식이 옛 이름을 말하면, 질문창이 틀린 길을 가르친다.
   화면을 고치는 커밋에서 그 화면의 지식도 함께 고친다. 권한 표(lib/access.ts)의
   화면이 지식에 빠져 있으면 시험이 잡는다 (81_help_ask).

   지식이 바뀌면 판(GUIDE_VER, ./ask.ts)이 바뀌어 저장된 답을 다시 쓰지 않는다.

   ── 다 보내지 않는다 (값) ─────────────────────────────────────────────────
   지식 전부는 10만 자가 넘는다. 매번 다 보내면 캐시가 식을 때마다(1시간) 그 전부를
   다시 써야 해서 그 값이 질문 값보다 크다. 그래서 둘로 나눈다.
   - BASE_TEXT: 개요 · 공통 · 화면 목록(화면마다 «하는 일» 한 줄). 늘 같아 캐시에 둔다.
   - pickEntries(): 지금 보는 화면 칸 전부 + 질문 낱말에 맞는 화면 두 칸. 질문마다 붙인다.

   이 파일은 node 가 바로 읽는다 (시험). '@/' 경로를 쓰지 않는다.
--------------------------------------------------------------------------- */

export { OVERVIEW, ENTRIES, type GuideEntry };

function entryText(e: GuideEntry): string {
  return `### ${e.path}\n메뉴: ${e.menu}\n${e.body.trim()}`;
}

/** 지식 전부 (판 셈 · 시험용). 바깥으로는 BASE_TEXT + pickEntries() 만 나간다 */
export const GUIDE_TEXT = [OVERVIEW.trim(), ...ENTRIES.map(entryText)].join('\n\n');

const SCREENS = ENTRIES.filter((e) => e.path.startsWith('/'));
const COMMON = ENTRIES.filter((e) => !e.path.startsWith('/'));

function doesLine(e: GuideEntry): string {
  const lines = e.body.split('\n').map((l) => l.trim()).filter(Boolean);
  const l = lines.find((x) => x.startsWith('하는 일'))
    ?? lines.find((x) => !/^(\[|들어오는 길|여는 역할)/.test(x)) ?? '';
  return l.replace(/^하는 일\s*:\s*/, '');
}

/** 캐시에 두는 바탕 글: 개요 · 공통 칸 · 화면 목록 */
export const BASE_TEXT = [
  OVERVIEW.trim(),
  ...COMMON.map(entryText),
  '### 화면 목록 (주소 · 메뉴: 하는 일)\n' + SCREENS.map((e) => `- ${e.path} · ${e.menu}: ${doesLine(e)}`).join('\n'),
].join('\n\n');

/* 화면마다 그 화면을 가리키는 낱말 - 메뉴 이름 조각(무겁게)과 본문의 «» 이름표.
   여러 화면에 두루 나오는 낱말(«로트», «저장»)은 가볍게 친다 (드물수록 무겁다) */
const ok = (w: string) => w.length >= 2 && !EVERYDAY.has(w);
const RAW = SCREENS.map((e) => {
  const menu = new Set(e.menu.split(/[›·,/()]/).map(normQ).filter(ok));
  const label = new Set([...e.body.matchAll(/«([^»]{2,20})»/g)].map((m) => normQ(m[1])).filter(ok));
  return { e, menu, all: new Set([...menu, ...label]) };
});
const DF = new Map<string, number>();
for (const x of RAW) for (const w of x.all) DF.set(w, (DF.get(w) ?? 0) + 1);
const TERMS = RAW.map((x) => ({
  e: x.e,
  terms: [...x.all].map((w) => ({
    w,
    weight: w.length * Math.log((RAW.length + 1) / ((DF.get(w) ?? 1) + 0.5)) * (x.menu.has(w) ? 3 : 1),
  })),
}));

const EXTRA_MAX = 2;          // 질문 낱말로 더 붙이는 화면 수
const EXTRA_CHARS = 9000;     // 그 화면들의 글자 상한 (지금 화면 칸은 따로)

/**
 * 이 질문에 붙일 화면 칸. 지금 보는 화면이 먼저, 그다음 질문 낱말이 가장 많이 겹치는
 * 화면 두 칸까지. 같은 주소 · 같은 질문이면 늘 같은 것을 고른다 (저장된 답 재사용이 맞다).
 */
export function pickEntries(path: string | null | undefined, question: string): GuideEntry[] {
  const here = screenOf(path);
  const q = normQ(question);
  const scored = TERMS
    .filter((x) => x.e !== here)
    .map((x) => ({ e: x.e, score: x.terms.reduce((a, t) => a + (q.includes(t.w) ? t.weight : 0), 0) }))
    .filter((x) => x.score >= 6)
    .sort((a, b) => b.score - a.score || a.e.path.localeCompare(b.e.path));
  const out: GuideEntry[] = here ? [here] : [];
  let extra = 0;
  let chars = 0;
  for (const x of scored) {
    if (extra >= EXTRA_MAX) break;
    if (chars + x.e.body.length > EXTRA_CHARS) continue;
    out.push(x.e);
    extra += 1;
    chars += x.e.body.length;
  }
  return out;
}

export function entriesText(es: GuideEntry[]): string {
  return es.map(entryText).join('\n\n');
}

/* /production/[id] 같은 상세 화면을 실제 주소에 맞춘다 */
const PATTERNS = ENTRIES
  .filter((e) => e.path.startsWith('/'))
  .map((e) => ({
    e,
    re: new RegExp('^' + e.path.replace(/[.*+?^${}()|\\]/g, '\\$&').replace(/\\?\[[^\]]+\\?\]/g, '[^/]+') + '$'),
    dyn: e.path.includes('['),
  }))
  /* 고정 주소를 먼저 본다 - /trace/verify 가 /trace/[kind]/[id] 보다 앞 */
  .sort((a, b) => Number(a.dyn) - Number(b.dyn));

function screenOf(path: string | null | undefined): GuideEntry | null {
  if (!path) return null;
  const p = path.split('?')[0].replace(/\/+$/, '') || '/';
  return PATTERNS.find((x) => x.re.test(p))?.e ?? null;
}

/** 화면 주소 → 메뉴 이름 (예: /production/requests → 생산 › 요청). 모르면 null */
export function menuOf(path: string | null | undefined): string | null {
  return screenOf(path)?.menu ?? null;
}

/** 지식에 그 화면이 있는가 (시험이 권한 표 전부를 묻는다) */
export function hasEntry(path: string): boolean {
  return ENTRIES.some((e) => e.path === path);
}

/** 화면 주소 → 그 화면의 안내 칸 (도움말 서랍 · 사용자 2026-12-21). 모르면 null */
export function guideOf(path: string | null | undefined): GuideEntry | null {
  return screenOf(path);
}
