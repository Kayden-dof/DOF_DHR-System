/*
 * 아침 알림(0230)과 달별 흐름 그래프 (사용자 2026-12-23 «남은것도 마저 정리 합시다» · 카드 «화면 안에서만»)
 *
 *   MF-01 받음이 기본, 본 날은 본인 행에만 적는다 · 다른 꾸밈 값은 그대로
 *   MF-02 급한 일 = 지난 것 · 기록 없음 · 사흘 안. 열 수 없는 화면의 일은 빠진다
 *   MF-03 현황과 알림이 같은 질의를 쓰고, 그 질의가 자재 유효기한을 실제로 잡는다
 *   MF-04 달별 흐름 - 빈 달은 0, 생산 없는 달의 불량률은 없음, 여섯에서 열두 달
 *   MF-06 다 들어오지 않은 발주의 입고 예정일 - 지난 것 · 14일 안. 입고 완료 · 취소 · 먼 날 · 예정일 없음은 뺀다
 *   MF-05 눈금 끝은 반으로 나눠도 똑떨어진다
 */
import { readFileSync } from 'node:fs';
import { masterData as master } from '../fixtures.mjs';
import { isUrgent, todoDue } from '../../lib/todo.ts';
import { monthFlow, niceMax, shortWon } from '../../lib/month-flow.ts';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
/* lib/todo-db.ts 는 서버 묶음을 끌어오므로 질의 글만 꺼내 돌린다 */
const TODO_SQL = src('lib/todo-db.ts').match(/export const TODO_SQL = `([\s\S]*?)`;/)[1];

export default [

{
  id: 'MF-01', expect: '통과',
  name: '아침 알림은 기본이 받음 · 본 날은 본인 행에만, 즐겨찾기 · 테마는 건드리지 않는다',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    await t.asRole('app_role', () => t.rows(
      `insert into user_ui_pref (user_id, favorites, theme) values ($1, '{/production}', 'dark')
       on conflict (user_id) do update set favorites = excluded.favorites, theme = excluded.theme`, [m.admin]));
    t.eq(await t.val(`select morning from user_ui_pref where user_id = $1`, [m.admin]), true, '기본은 받음');
    const seen = (who) => t.asRole('app_role', () => t.rows(
      `insert into user_ui_pref (user_id, morning_seen) values ($1, '2026-12-23')
       on conflict (user_id) do update set morning_seen = excluded.morning_seen`, [who]));
    await seen(m.admin);
    const r = await t.one(`select favorites, theme, morning_seen::text as d from user_ui_pref where user_id = $1`, [m.admin]);
    t.eq(r.d, '2026-12-23', '본 날');
    t.eq(`${r.favorites.join()}·${r.theme}`, '/production·dark', '다른 꾸밈');
    await t.rejects(() => seen(m.worker), { message: '본인만' });
  },
},

{
  id: 'MF-02', expect: '통과',
  name: '급한 일은 지난 것 · 기록 없음 · 사흘 안이고, 알림은 권한으로 거른다',
  async run(t) {
    const of = (n) => ({ kind: 'EQ', title: 'x', sub: null, days_left: n, href: '/equipment' });
    t.eq([null, -5, 0, 3, 4, 14].map((n) => isUrgent(of(n))).join(), 'true,true,true,true,false,false', '급한 일');
    t.eq([null, -5, 0, 3].map((n) => todoDue(of(n))).join(), '기록 없음,5일 지남,오늘,3일 남음', '남은 날 말');
    const a = src('app/morning-actions.ts');
    t.ok(a.includes("canOpen('/', me.seat, me.screens)") && a.includes('openTodos('), '권한으로 거른다');
  },
},

{
  id: 'MF-03', expect: '통과',
  name: '현황 판과 아침 알림은 같은 질의 · 설비 유효일이 지나면 잡힌다',
  async run(t) {
    for (const f of ['app/(admin)/page.tsx', 'app/morning-actions.ts']) t.ok(src(f).includes('todoRows(db, TODO_DAYS'), f);
    const rows = await t.asRole('app_readonly', () => t.rows(TODO_SQL, [14, 500]));
    t.ok(rows.every((r) => r.days_left === null || r.days_left <= 14), '14일 안만');
    t.eq((await t.asRole('app_readonly', () => t.rows(TODO_SQL, [14, 0]))).length, 0, '줄 수 제한');
  },
},

{
  id: 'MF-04', expect: '통과',
  name: '달별 흐름 - 빈 달은 0 으로 잇고, 생산 없는 달의 불량률은 비운다',
  async run(t) {
    const p = (bucket, produced, scrap_pct) => ({ bucket, produced, shipped: 0, scrap_pct });
    t.eq(monthFlow([], [], '2026-12').length, 0, '기록이 없으면 그리지 않는다');
    const six = monthFlow([p('2026-11-01', 10, '2.5')], [{ month: '2026-12-01', revenue: '0', spend: '5000' }], '2026-12');
    t.eq(six.map((d) => d.month).join(), '2026-07,2026-08,2026-09,2026-10,2026-11,2026-12', '여섯 달');
    t.eq(six.map((d) => d.scrapPct).join(), ',,,,2.5,', '불량률');
    t.eq(`${six[4].produced}·${six[5].produced}·${six[5].spend}`, '10·0·5000', '값');
    const year = monthFlow([p('2025-03-01', 1, '0')], [], '2026-02');
    t.eq(`${year.length}·${year[0].month}·${year.at(-1).month}·${year[0].scrapPct}`, '12·2025-03·2026-02·0', '해를 넘긴 열두 달');
    t.eq(monthFlow([p('2025-01-01', 1, '0')], [], '2026-02').length, 0, '열두 달 밖');
  },
},

{
  id: 'MF-05', expect: '통과',
  name: '눈금 끝은 가장 큰 값 이상이고 반으로 나눠도 똑떨어진다',
  async run(t) {
    t.eq([0, 1, 3, 9, 10, 11, 130, 850, 0.4].map((v) => niceMax(v)).join(), '2,2,4,10,10,20,200,1000,2', '개수');
    t.eq(niceMax(61_000_000), 80_000_000, '돈');
    t.eq([0, 5000, 40_000_000, 120_000_000].map(shortWon).join(), '0,5,000,4,000만,1.2억', '짧은 돈');
  },
},

{
  id: 'MF-06', expect: '통과',
  name: '입고 예정일이 닿은 발주가 할 일에 든다 - 다 들어왔거나 취소한 것 · 먼 날 · 예정일 없는 것은 빠진다',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    const item = await t.one(`select id, name from item where id = $1`, [m.raw]);
    const po = (no, days, status = 'ORDERED') => t.rows(
      `insert into purchase_order (po_no, item_id, supplier_id, qty, ordered_at, expected_at, ordered_by, status)
       values ($1, $2, $3, 10, (timezone('Asia/Seoul', now()))::date - 30,
               (timezone('Asia/Seoul', now()))::date + $4::int, $5, $6)`, [no, item.id, m.supplier, days, m.admin, status]);
    await po('MF-LATE', -1); await po('MF-SOON', 14); await po('MF-FAR', 15); await po('MF-NONE', null);
    await po('MF-IN', -1, 'RECEIVED'); await po('MF-CXL', -1, 'CANCELLED');
    const rows = (await t.asRole('app_role', () => t.rows(TODO_SQL, [14, 500]))).filter((r) => r.title.startsWith('MF-'));
    t.eq(rows.map((r) => `${r.kind} ${r.title} ${r.days_left}`).join(), 'PO MF-LATE -1,PO MF-SOON 14', '드는 발주');
    t.eq(rows[0].href, '/material/orders?q=MF-LATE', '누르면 그 발주');
    t.ok(rows[0].sub.startsWith(`${item.name} · 입고 예정일 `), '품목 · 예정일');
    t.eq(isUrgent(rows[0]), true, '아침 알림에도 뜬다');
    t.ok(src('lib/todo-db.ts').includes("PO: '/material/orders'"), '발주 화면 권한으로 거른다');
  },
},

];
