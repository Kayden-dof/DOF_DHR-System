'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';

/* ---------------------------------------------------------------------------
   따라다니는 뒤로가기

   홈 화면에 걸어 전체 화면으로 쓰면 (PWA standalone) 브라우저 주소창이 없다.
   주소창이 없으면 뒤로가기 단추도 없다. 안드로이드는 기기 제스처가 남지만
   iPad 는 화면 왼쪽 가장자리를 쓸어야 하고, 장갑 낀 손으로 가장자리 제스처는
   잘 안 먹는다. 그래서 화면 안에 둔다 (사용자 요청).

   ── 어디에 두는가 ─────────────────────────────────────────────────────────
   오른쪽 아래. 패드를 두 손으로 들면 엄지가 닿는 자리이고, 글을 왼쪽부터
   읽으므로 내용을 가장 적게 가린다. 표의 오른쪽 끝 열을 가릴 수 있어 바닥에서
   충분히 띄우고, 홈 인디케이터가 있는 기기에서는 그만큼 더 올린다
   (safe-area-inset).

   ── 모든 화면에 둔다 ──────────────────────────────────────────────────────
   처음에는 각 영역의 첫 화면에서 숨겼는데, 그러면 화면을 옮길 때마다 단추가
   나타났다 사라진다. 늘 있는 자리에 늘 있어야 손이 먼저 간다 (사용자 지시).
   그래서 로그인 화면만 빼고 어디서나 같은 자리에 둔다.

   앞이 없을 때는 뒤로 가지 않고 그 영역의 첫 화면으로 올라간다. 히스토리가
   비었다고 앱 바깥으로 나가 버리면 현장에서는 앱이 꺼진 것처럼 보인다.
--------------------------------------------------------------------------- */

/** 로그인 앞뒤 화면. 여기엔 돌아갈 앱이 없다 */
const OUTSIDE = new Set(['/login', '/no-role']);

export function useBack() {
  const router = useRouter();
  const path = usePathname();
  const [hasPrev, setHasPrev] = useState(true);

  useEffect(() => {
    // 이 앱에 바로 들어온 화면이면 앞이 없다
    setHasPrev(window.history.length > 1);
  }, [path]);

  /* 현장 화면은 현장 목록으로, 관리 화면은 현황으로 올라간다 */
  const home = path.startsWith('/work') ? '/work' : '/';

  function go() {
    if (hasPrev) { router.back(); return; }
    if (path !== home) { router.push(home); return; }
    // 첫 화면에 바로 들어왔다. 갈 곳이 없으므로 아무것도 하지 않는다
  }
  return { go, path };
}

export function BackIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="none"
         stroke="currentColor" strokeWidth="2.25"
         strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 5 L8 12 L15 19" />
    </svg>
  );
}

/**
 * 현장 머리 줄의 «뒤로» (디자인 감사 18 · 2026-12-23). 떠 있던 단추가 공정 타일과 바닥글을 덮었고, 배치 화면에는
 * «배치 목록으로» 가 따로 있어 같은 일을 하는 것이 둘이었다. 머리 줄은 늘 붙어 있으므로 어디까지 내려가도 같은
 * 자리에 있다. 배치 화면에서는 앞 화면이 무엇이든 배치 목록으로 간다. 첫 화면에는 갈 곳이 없어 그리지 않는다.
 */
export function FieldBack() {
  const { go, path } = useBack();
  const router = useRouter();
  if (path === '/work') return null;
  const batch = /^\/work\/[^/]+$/.test(path) && path !== '/work/me';
  return (
    <button type="button" onClick={batch ? () => router.push('/work') : go}
            aria-label={batch ? '배치 목록으로' : '뒤로'} className="field-back no-select">
      <BackIcon />
      <span className="max-sm:sr-only">{batch ? '배치 목록' : '뒤로'}</span>
    </button>
  );
}

/**
 * narrow - 넓은 화면(1024px 이상)에서는 띄우지 않는다. 관리 화면은 머리 띠의 «뒤로»(components/page-bar.tsx)가
 * 대신한다. 떠 있는 단추가 표 끝의 «고치기» · «지우기» 를 덮었다 (사용자 2026-12-23 · 전체 UX 점검 3).
 */
export default function BackFab({ narrow = false }: { narrow?: boolean }) {
  const { go, path } = useBack();
  if (OUTSIDE.has(path)) return null;

  return (
    <button
      type="button"
      onClick={go}
      aria-label="뒤로"
      title="뒤로"
      className={`back-fab${narrow ? ' back-fab--narrow' : ''}`}
    >
      <BackIcon />
    </button>
  );
}
