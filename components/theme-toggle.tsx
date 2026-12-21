'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { THEME_PREFS, type ThemeArea, type ThemePref } from '@/lib/theme';
import { saveTheme } from '@/app/ui-pref-actions';

/* ---------------------------------------------------------------------------
   테마 고르기 - 시스템 · 라이트 · 다크 (사용자 2026-12-21)

   세 칸짜리 마디 단추. 누르면 바로 바뀌고 계정에 남는다. 관리 화면은 레일 바닥에,
   현장 화면은 머리 띠에 둔다. 현장 쪽은 손가락 크기(big)로.
--------------------------------------------------------------------------- */

export default function ThemeToggle({ area, pref, big = false, compact = false }: {
  area: ThemeArea; pref: ThemePref; big?: boolean; compact?: boolean;
}) {
  const [cur, setCur] = useState<ThemePref>(pref);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const router = useRouter();

  const pick = (v: ThemePref) => {
    if (v === cur) return;
    const before = cur;
    setCur(v);
    setErr(null);
    /* 먼저 화면부터 바꾼다 - 저장이 늦어도 누른 순간 색이 바뀌어야 눌린 줄 안다 */
    const dark = v === 'dark' || (v === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    start(async () => {
      const r = await saveTheme(area, v);
      if (!r.ok) {
        setCur(before);
        setErr(r.error ?? '테마를 저장하지 못했습니다');
      }
      router.refresh();
    });
  };

  return (
    <div className="dhr-theme" data-big={big || undefined}>
      {!compact && <span className="dhr-theme-label" id={`theme-${area}`}>화면 테마</span>}
      <div role="radiogroup" aria-labelledby={compact ? undefined : `theme-${area}`}
           aria-label={compact ? '화면 테마' : undefined} aria-busy={busy || undefined}
           className="dhr-theme-seg">
        {THEME_PREFS.map((t) => (
          <button key={t.value} type="button" role="radio" aria-checked={cur === t.value}
                  className="dhr-theme-opt" onClick={() => pick(t.value)}>
            {t.label}
          </button>
        ))}
      </div>
      {err && <p className="dhr-theme-err" role="alert">{err}</p>}
    </div>
  );
}
