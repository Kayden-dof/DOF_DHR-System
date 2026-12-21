/* ---------------------------------------------------------------------------
   화면 테마 - 라이트 · 다크 · 시스템 (사용자 2026-12-21)

   «관리자나 대표 화면도 라이트모드 다크모드 시스템모드가 있었으면 좋겠음.
    작업자 화면이 기본 다크 모드이긴 할텐데..»

   자리(area)가 둘이다. 관리 화면(desk)과 현장 화면(pad)은 따로 고른다 - 같은 사람이
   사무실 PC 에서는 라이트, 현장 패드에서는 다크를 쓴다.
     desk  비면 라이트 (지금까지 그대로)
     pad   비면 다크  (현장은 어두운 방 · 장갑 낀 손 · 눈부심)
   종이(인쇄 · 미리보기)는 늘 라이트다 - 뽑힌 종이와 화면이 같은 색이라야 한다.

   값은 계정(user_ui_pref.theme · theme_pad · 0228)에 두고, 쿠키에 한 벌 더 적는다.
   쿠키는 첫 그림을 맞는 색으로 그리려고 쓴다 - DB 를 읽기 전(로그인 화면 · 최상위 틀)에
   알아야 깜빡이지 않는다. 둘이 어긋나면 DB 가 이기고 쿠키를 고친다 (components/theme-sync).
--------------------------------------------------------------------------- */

export type ThemePref = 'light' | 'dark' | 'system';
export type ThemeArea = 'desk' | 'pad';

export const THEME_PREFS: { value: ThemePref; label: string }[] = [
  { value: 'system', label: '시스템' },
  { value: 'light',  label: '라이트' },
  { value: 'dark',   label: '다크' },
];

export const THEME_COOKIE: Record<ThemeArea, string> = { desk: 'dhr-theme', pad: 'dhr-theme-pad' };
export const THEME_DEFAULT: Record<ThemeArea, ThemePref> = { desk: 'light', pad: 'dark' };

export function themePref(raw: unknown, area: ThemeArea): ThemePref {
  return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : THEME_DEFAULT[area];
}

/** 주소가 어느 자리인가. 종이는 null (늘 라이트) */
export function themeArea(path: string | null | undefined): ThemeArea | null {
  const p = path ?? '';
  if (p === '/print' || p.startsWith('/print/')) return null;
  if (p === '/work' || p.startsWith('/work/')) return 'pad';
  return 'desk';
}

/** 시스템을 따를 때 첫 그림 전에 도는 한 줄 (최상위 틀 <head>) */
export const SYSTEM_THEME_SCRIPT =
  "try{document.documentElement.dataset.theme=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}catch(e){}";
