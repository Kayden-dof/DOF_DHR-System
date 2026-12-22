/*
 * 앱 첫 화면을 고른 역할에 맞게 (사용자 2026-12-22 «앱 첫화면은 역할에 맞게 고쳐줄것»)
 *
 *   AS-01 앱을 켠 것만 가려낸다 - 화면 안 이동 · 새로 고침 · 자료 요청 · 옛 브라우저는 아니다
 *   AS-02 시작 주소가 역할을 묻고, 이미 깔린 앱의 id 는 그대로다
 *   AS-03 현장 틀은 관리자만 돌려보내고, 표시는 밖에서 붙여 올 수 없다
 */
import { readFileSync } from 'node:fs';
import { openedFromOutside } from '../../lib/app-start.ts';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const nav = (site, more = {}) => new Headers({
  'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate', 'sec-fetch-site': site, ...more });

export default [

{
  id: 'AS-01', expect: '통과',
  name: '앱을 켠 것만 가려낸다 (lib/app-start.ts)',
  async run(t) {
    t.eq(openedFromOutside(nav('none')), true, '홈 화면 앱 · 주소창');
    t.eq(openedFromOutside(nav('cross-site')), true, '안드로이드 앱이 띄움');
    t.eq(openedFromOutside(nav('same-origin')), false, '화면 안에서 눌러 옴');
    t.eq(openedFromOutside(nav('none', { 'cache-control': 'max-age=0' })), false, '새로 고침');
    t.eq(openedFromOutside(nav('none', { 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors' })), false, '자료 요청');
    t.eq(openedFromOutside(new Headers()), false, '머리글이 없는 옛 브라우저');
  },
},

{
  id: 'AS-02', expect: '확인',
  name: '시작 주소가 고른 역할의 첫 화면으로 보내고, 깔린 앱의 id 는 그대로',
  async run(t) {
    const m = src('app/manifest.ts');
    t.ok(m.includes("start_url: '/start'"), '시작 주소');
    t.ok(m.includes("id: '/work'"), '전 시작 주소가 곧 깔린 앱의 id');
    t.ok(src('app/start/route.ts').includes('redirect(homePath(user.seat));'), '로그인 직후와 같은 규칙');
  },
},

{
  id: 'AS-03', expect: '확인',
  name: '이미 깔린 앱(/work) - 관리자만 제 첫 화면으로, 표시는 미들웨어만 붙인다',
  async run(t) {
    t.ok(src('app/(work)/layout.tsx').includes(
      "if (isAdmin(seat) && (await headers()).get(OUTSIDE_HEADER) === '1') redirect(homePath(seat));"), '현장 틀');
    t.ok(src('proxy.ts').includes('h.delete(OUTSIDE_HEADER);'), '밖에서 온 값은 지운다');
  },
},

];
