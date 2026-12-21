'use client';

import { useEffect } from 'react';
import { THEME_COOKIE, type ThemeArea, type ThemePref } from '@/lib/theme';

/* ---------------------------------------------------------------------------
   테마 맞추기 (lib/theme.ts · 사용자 2026-12-21)

   최상위 틀은 화면을 옮겨 다녀도 다시 그려지지 않는다. 그래서 관리 화면 ↔ 현장 화면 ↔ 종이로
   건너갈 때 <html data-theme> 을 이 조각이 바꾼다. 자리마다의 틀(관리 · 현장 · 인쇄)이 하나씩 둔다.

   «시스템» 이면 운영체제 설정이 바뀌는 것도 따라간다. 계정 값(DB)과 쿠키가 어긋나면 (다른 PC 에서
   고친 경우) 쿠키를 계정 값으로 고친다 - 다음 첫 그림이 맞는 색으로 나온다.
--------------------------------------------------------------------------- */

function apply(theme: 'light' | 'dark') {
  const el = document.documentElement;
  if (el.dataset.theme !== theme) el.dataset.theme = theme;
}

export default function ThemeSync({ area, pref }: { area: ThemeArea | null; pref: ThemePref }) {
  useEffect(() => {
    if (area === null) { apply('light'); return; }

    const name = THEME_COOKIE[area];
    const has = document.cookie.split('; ').find((c) => c.startsWith(name + '='))?.slice(name.length + 1);
    if (has !== pref) {
      document.cookie = `${name}=${pref}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
    }

    if (pref !== 'system') { apply(pref); return; }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => apply(mq.matches ? 'dark' : 'light');
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [area, pref]);
  return null;
}
