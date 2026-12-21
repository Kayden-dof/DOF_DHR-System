/* ---------------------------------------------------------------------------
   제조기록서 칸 글 도우미 - 빈칸(밑줄) · □ · 쪽 번호를 읽는 작은 함수들

   현장 기록서 화면(br-sheet · 'use client')과 인쇄 틀이 이것들만 쓰는데, 전에는 1,600줄 lib/br-form 을
   통째로 가져갔다 (전수 감사 C-13). DB · 서버를 부르지 않는 순수 함수만 둔다. br-form 은 이 파일을
   가져다 쓰고 그대로 다시 내보낸다 - 서버 쪽 가져오기는 바뀌지 않는다.
--------------------------------------------------------------------------- */

/** 빈칸 글의 자리 (밑줄 · □) 종류 - 현장 편집기가 칸 모양을 고르고 수치를 가린다 */
export type SlotKind = 'box' | 'hh' | 'mm' | 'y' | 'mo' | 'd' | 'n' | 'x' | 'a';
export interface BlankToken { s?: string; i?: number; k?: SlotKind; b?: string }
const SLOT_UNIT = /^\s*\(?\s*(EA|ea|개|mL|L|℃|bar|kg|g|회|분|곳|단계|rpm|mTorr|단위|%|ppm|ng\/mg|[μµ]g\/g|cm|mm)(?![A-Za-z가-힣])/;
/**
 * 빈칸 글을 글 조각과 자리로 나눈다. 자리 차례(i)가 값 "a|b|c" 의 차례다.
 *   hh · mm   «____ : ____» 시각
 *   y · mo · d «____ . ____ . ____» 날짜
 *   n         뒤에 단위가 붙었거나 «pH ___» · «1: ___» · «___ x ___» - 수치만
 *   x         번호 · 이름 («번호 ___» · «PC03___» · «GM ___ - ___») - 글
 *   a         그 밖 (가리지 않는다)
 *   box       □ (bx 칸만)
 */
export function blankTokens(tpl: string, boxes = false): BlankToken[] {
  const bits = tpl.split(boxes ? /(_{2,}|□)/ : /(_{2,})/);
  const out: BlankToken[] = [];
  let i = 0;
  const isBlank = (b?: string) => !!b && /^_{2,}$/.test(b);
  bits.forEach((b, j) => {
    if (j % 2 === 0) { out.push({ s: b }); return; }
    if (b === '□') { out.push({ i: i++, k: 'box', b }); return; }
    const before = bits[j - 1] ?? '';
    const after = bits[j + 1] ?? '';
    const k: SlotKind =
      /^\s*:\s*$/.test(after) && isBlank(bits[j + 2]) ? 'hh'
      : /^\s*:\s*$/.test(before) && isBlank(bits[j - 2]) ? 'mm'
      : /^\s*\.\s*$/.test(after) && isBlank(bits[j + 2]) && !(/^\s*\.\s*$/.test(before) && isBlank(bits[j - 2])) ? 'y'
      : /^\s*\.\s*$/.test(before) && isBlank(bits[j - 2]) ? (/^\s*\.\s*$/.test(after) && isBlank(bits[j + 2]) ? 'mo' : 'd')
      : /(번호|처명|PC0\d?|확인\s*\d|\bB|GM|PD|\(|-)\s*$/.test(before) || /^\s*-/.test(after) ? 'x'
      : SLOT_UNIT.test(after) || /(pH|NO\.|\d:|[x×]|PC0\d{5})\s*$/.test(before) || /^\s*[x×]\s*$/.test(after) ? 'n'
      : 'a';
    out.push({ i: i++, k, b });
  });
  return out;
}

/** 글 안의 빈칸(밑줄) 수 */
export const blankCount = (s: string) => s.match(/_{2,}/g)?.length ?? 0;

/** 두 빈칸 사이가 쉼표뿐이면 가로 · 세로 짝이다 (샘플링 «____ , ____ cm₂») */
export const pairSep = (s: string) => /^\s*,\s*$/.test(s);

/**
 * 보기 안에 덧붙여 적을 빈자리가 있는가 (충진시간 : ~ : · ____ 분).
 * 빈자리가 둘 이상이면 'fill' - 칸마다 따로 적는다 (완제품 검사 샘플링 «□ 2ea ____ , ____ cm₂»).
 */
export const optionBlank = (o: string): 'time' | 'number' | 'fill' | null =>
  /:\s*~\s*:/.test(o) ? 'time'
    : (o.match(/_{2,}/g)?.length ?? 0) > 1 ? 'fill'
    : /_{2,}/.test(o) ? 'number' : null;

/** 머리 · 꼬리 글 가운데 쪽 번호 ("1 / 2", "1 / __") */
export const isPageLabel = (t: string) => /^\d+\s*\/\s*(\d+|_+)$/.test(t.trim());
