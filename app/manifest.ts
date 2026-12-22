import type { MetadataRoute } from 'next';
import { getBrand, darkTone } from '@/lib/brand';

/* ---------------------------------------------------------------------------
   앱 설치 정보 (PWA)

   현장 패드에서 홈 화면에 걸어 두고 브라우저 껍데기 없이 전체 화면으로 쓰기
   위한 것이다. 얻는 것은 셋이다.

     · 주소창과 탭 줄이 사라져 세로 100px 남짓을 기록 화면이 되찾는다
     · 홈 화면 아이콘 한 번으로 들어간다. 주소를 외우거나 즐겨찾기를 뒤지지
       않는다
     · standalone 이라 작업 중에 다른 사이트로 새어 나갈 길이 없다

   ── 오프라인은 넣지 않는다 ────────────────────────────────────────────────
   PWA 하면 따라오는 오프라인 캐시를 일부러 넣지 않는다. 이 시스템에서 그건
   기능이 아니라 위험이다.

     · 캐시된 화면은 낡은 자재 잔량과 낡은 잠금 상태를 보여 준다. 그 화면을
       믿고 기록하면 틀린 기록이 남는다
     · 오프라인 쓰기를 큐에 쌓으면, 작업자는 저장된 줄 알고 손을 떼는데 실제로
       저장되지 않았을 수 있다. 나중에 올라가면서 S04 잠금에 막히면 그 기록은
       갈 곳이 없다
     · 인쇄물이 정본이다 (§1). 종이에 찍힌 값과 화면 값이 갈라지는 길을
       스스로 만들 이유가 없다

   그래서 서비스 워커를 두지 않는다. 연결이 끊기면 브라우저가 끊겼다고 말하고,
   그게 맞는 동작이다. 끊긴 채로 기록을 받는 것보다 낫다.

   설치는 서비스 워커 없이도 된다. 크롬 계열은 manifest 와 아이콘만으로 설치를
   허용하고, iOS 는 원래 apple-touch-icon 과 메타 태그로만 홈 화면에 걸린다.

   ── 이름 · 색 · 아이콘은 설정에서 온다 (§2.0) ─────────────────────────────
   전에는 'DOF DHR' 과 남보라 #342C68, DOF 아이콘 파일 셋이 여기 박혀 있었다.
   다른 제조소가 받아 홈 화면에 걸면 남의 회사 아이콘이 걸린다.

   아이콘은 app/app-icon 이 설정의 로고로 정사각을 그린다 (2026-11-26). 전에는 올린
   로고를 그대로 «512x512» 라 적어 걸었는데, 로고가 1359×827 가로 그림이라 기기마다
   찌그러지거나 설치 단추가 뜨지 않았다. 로고를 올리지 않았으면 아이콘을 아예 내지
   않는다. 그러면 설치 단추가 안 뜨는 기기가 있는데, 남의 로고를 걸어 두는 것보다
   낫다. 지어내지 않는다.

   ── 설치 단추 ─────────────────────────────────────────────────────────────
   «내 설정» 의 «앱으로 설치» (components/install-app.tsx). 크롬 · 엣지는 그 자리에서
   설치하고, iPad · iPhone 은 Safari 의 «홈 화면에 추가» 를 안내한다.
--------------------------------------------------------------------------- */

/*
 * 설정을 읽으므로 미리 구우면 안 된다. 빌드하던 때의 설정이 그대로 굳어
 * 로고를 나중에 올려도 홈 화면 아이콘이 비어 있었다 (2026-09-01 확인).
 */
export const dynamic = 'force-dynamic';

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const b = await getBrand();
  const short = [b.companyName, b.systemName].filter(Boolean).join(' ') || 'DHR';
  const long = b.systemTagline ? `${short} \u00b7 ${b.systemTagline}` : short;
  const dark = darkTone(b.brandColor);
  const v = b.logoUpdatedAt ?? '0';

  return {
    name: long,
    short_name: short,
    description: b.systemTagline || undefined,

    /*
     * 고른 역할의 첫 화면으로 들어간다 (사용자 2026-12-22 · app/start/route.ts).
     * 전에는 /work 로 박아 두어 생산관리자가 앱을 켜도 작업자 화면이 먼저 떴다.
     *
     * id 는 전 시작 주소 그대로 못 박는다. 적지 않으면 start_url 이 곧 id 라, 이미
     * 깔린 앱이 다른 앱으로 읽혀 새 설정을 받지 못한다.
     */
    id: '/work',
    start_url: '/start',
    scope: '/',

    display: 'standalone',
    orientation: 'any',          // 패드를 눕혀 쓰기도 하고 세워 쓰기도 한다
    lang: 'ko',
    dir: 'ltr',

    /* 뜨는 동안의 바탕. 현장 화면의 머리띠와 같은 톤이라야 이어져 보인다 */
    background_color: dark,
    theme_color: dark,

    /*
     * 정사각 아이콘 셋. maskable 은 안드로이드가 원 · 둥근 네모로 잘라 쓰는 것이라
     * 로고를 안쪽 60% 에만 앉힌 것을 따로 낸다 (잘려도 글자가 남는다).
     */
    icons: b.hasLogo
      ? [
          { src: `/app-icon?s=192&v=${v}`, sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: `/app-icon?s=512&v=${v}`, sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: `/app-icon?s=512&mask=1&v=${v}`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ]
      : [],

    /* 홈 화면 아이콘을 길게 눌렀을 때 나오는 바로가기 */
    shortcuts: [
      /* list 는 일부러 고른 길이라는 표시다. 없으면 관리자를 첫 화면으로 돌려보낸다 */
      { name: '작업할 배치', url: '/work?list=1' },
      { name: '관리 화면', url: '/' },
    ],
  };
}
