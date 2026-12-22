/* ---------------------------------------------------------------------------
   앱을 켠 것인가 (사용자 2026-12-22 «앱 첫화면은 역할에 맞게»)

   앱 시작 주소는 전에 /work 로 박혀 있었다. 이미 깔린 앱(홈 화면 앱 · 안드로이드
   앱)은 그 주소를 계속 들고 있으므로 manifest 만 고쳐서는 바뀌지 않는다. 그래서
   /work 목록이 밖에서 곧장 열렸는지를 미들웨어(proxy.ts)가 여기에 묻고, 현장 틀
   (app/(work)/layout.tsx)이 관리자를 제 첫 화면으로 보낸다.

   화면 안에서 눌러 온 것(same-origin)과 새로 고친 것(cache-control)은 켠 것이
   아니다 - 현장 화면을 보던 관리자를 내쫓지 않는다. 머리글이 없는 옛 브라우저는
   모르는 것이므로 그대로 둔다.
--------------------------------------------------------------------------- */
export function openedFromOutside(h: Pick<Headers, 'get'>): boolean {
  if (h.get('sec-fetch-dest') !== 'document' || h.get('sec-fetch-mode') !== 'navigate') return false;
  /* 안드로이드 앱이 띄우면 cross-site, 홈 화면 앱 · 주소창은 none 으로 온다 */
  const site = h.get('sec-fetch-site');
  if (site !== 'none' && site !== 'cross-site') return false;
  return !/max-age=0|no-cache/.test(h.get('cache-control') ?? '');
}
