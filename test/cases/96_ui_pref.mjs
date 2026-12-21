/*
 * 계정별 화면 꾸밈 - 즐겨찾기 · 현황 배치 · 테마 (0228 · 사용자 2026-12-21 Maison UX)
 *
 *   UP-01 본인 행만 쓴다 - 남의 행을 넣거나 고치면 거부, 이관(세션 사용자 없음)은 통과
 *   UP-02 즐겨찾기는 '/' 로 시작하는 주소, 빈칸 · ? · # 없음, 12개까지 · 배치는 객체 · 테마는 셋 중 하나
 *   UP-03 응용은 지울 수 없다 (감사추적을 걸지 않는 대신) · 읽기 전용 세션은 읽기만
 *   UP-04 배치 정리 - 모르는 열쇠 · 겹친 열쇠는 버리고, 숫자 칸이 넷보다 적으면 기본, 새로 생긴 판은 뒤에
 *   UP-05 테마 - 비면 관리 라이트 · 현장 다크, 종이는 늘 라이트 · 다크 층이 라이트 층에 덮이지 않는다
 */
import { readFileSync } from 'node:fs';
import { masterData as master } from '../fixtures.mjs';
import { normalizeBoard, DEFAULT_BOARD, BOARD_PANELS } from '../../lib/ui-pref.ts';
import { themePref, themeArea } from '../../lib/theme.ts';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const put = (t, user, cols) => t.asRole('app_role', () => t.rows(
  `insert into user_ui_pref (user_id, favorites, board, theme, theme_pad) values ($1, $2, $3, $4, $5)
   on conflict (user_id) do update set favorites = excluded.favorites, board = excluded.board,
     theme = excluded.theme, theme_pad = excluded.theme_pad`,
  [user, cols.favorites ?? [], cols.board ?? null, cols.theme ?? null, cols.theme_pad ?? null]));

export default [

{
  id: 'UP-01', expect: '통과',
  name: '본인 행만 쓴다 - 남의 행은 넣기 · 고치기 모두 거부, 이관은 통과',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.worker);
    await put(t, m.worker, { favorites: ['/production'], theme_pad: 'light' });
    t.eq(await t.val(`select theme_pad from user_ui_pref where user_id = $1`, [m.worker]), 'light', '본인 행 저장');
    await t.rejects(() => put(t, m.admin, { favorites: ['/'] }), { message: '본인만' });
    await t.setActor(m.admin);
    await t.rejects(() => t.asRole('app_role', () => t.rows(
      `update user_ui_pref set favorites = '{}' where user_id = $1`, [m.worker])), { message: '본인만' });
    await t.setActor(null);
    await t.resolves(() => t.rows(
      `insert into user_ui_pref (user_id) values ($1) on conflict do nothing`, [m.admin]));
  },
},

{
  id: 'UP-02', expect: '통과',
  name: '값 검사 - 주소 꼴 · 12개 · 배치 객체 · 테마 셋',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    await t.rejects(() => put(t, m.admin, { favorites: ['production'] }), { code: '23514' });
    await t.rejects(() => put(t, m.admin, { favorites: ['/a?x=1'] }), { code: '23514' });
    await t.rejects(() => put(t, m.admin, { favorites: ['/a b'] }), { code: '23514' });
    await t.rejects(() => put(t, m.admin, { favorites: Array.from({ length: 13 }, (_, i) => `/s${i}`) }), { code: '23514' });
    await t.rejects(() => put(t, m.admin, { board: '[1,2]' }), { code: '23514' });
    await t.rejects(() => put(t, m.admin, { theme: 'blue' }), { code: '23514' });
    await t.resolves(() => put(t, m.admin, {
      favorites: ['/', '/production', '/material/orders'],
      board: JSON.stringify({ stats: ['wo_open'], panels: [] }), theme: 'system',
    }));
  },
},

{
  id: 'UP-03', expect: '통과',
  name: '지우기 권한 없음 · 읽기 전용 세션은 읽기만 · 감사추적 트리거 없음',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    await put(t, m.admin, { theme: 'dark' });
    await t.rejects(() => t.asRole('app_role', () => t.rows(
      `delete from user_ui_pref where user_id = $1`, [m.admin])), { code: '42501' });
    t.eq(await t.asRole('app_readonly', () => t.val(
      `select theme from user_ui_pref where user_id = $1`, [m.admin])), 'dark', '읽기 전용도 읽는다');
    await t.rejects(() => t.asRole('app_readonly', () => t.rows(
      `update user_ui_pref set theme = 'light' where user_id = $1`, [m.admin])), { code: '42501' });
    t.eq(await t.val(`select count(*)::int from pg_trigger
                       where tgrelid = 'user_ui_pref'::regclass and tgname like '%audit%'`), 0, '감사추적 없음');
  },
},

{
  id: 'UP-04', expect: '통과',
  name: '현황 배치 정리 (lib/ui-pref.ts normalizeBoard)',
  async run(t) {
    t.eq(normalizeBoard(null).stats, DEFAULT_BOARD.stats, '없으면 기본 숫자 칸');
    t.eq(normalizeBoard({ stats: ['wo_open', 'x', 'wo_open'] }).stats, DEFAULT_BOARD.stats, '넷보다 적으면 기본');
    const b = normalizeBoard({
      stats: ['so_open', 'eq_due', 'reorder', 'expiring', 'nope', 'so_open'],
      panels: [{ id: 'recent', wide: false }, { id: 'bogus', wide: true }, { id: 'recent', wide: true }],
      hidden: ['todo', 'batches'],
    });
    t.eq(b.stats, ['so_open', 'eq_due', 'reorder', 'expiring'], '모르는 · 겹친 열쇠는 버림');
    t.eq(b.panels[0], { id: 'recent', wide: false }, '저장한 판 차례 · 폭');
    t.ok(!b.panels.some((p) => p.id === 'todo' || p.id === 'batches'), '꺼 둔 판은 빠짐');
    t.eq(b.panels.length, BOARD_PANELS.length - 2, '저장 뒤 새로 생긴 판(목록에도 꺼 둔 것에도 없는 것)은 뒤에 붙음');
    t.eq(normalizeBoard({ stats: DEFAULT_BOARD.stats, panels: [], hidden: BOARD_PANELS.map((p) => p.id) }).panels.length, 0, '판을 다 꺼도 된다 (숫자 띠만)');
  },
},

{
  id: 'UP-05', expect: '통과',
  name: '테마 - 비면 관리 라이트 · 현장 다크, 종이는 늘 라이트, 다크 층이 덮이지 않는다',
  async run(t) {
    t.eq(themePref(null, 'desk'), 'light', '관리 기본 라이트');
    t.eq(themePref(null, 'pad'), 'dark', '현장 기본 다크');
    t.eq(themePref('system', 'pad'), 'system', '시스템');
    t.eq(themePref('blue', 'desk'), 'light', '모르는 값은 기본');
    t.eq(themeArea('/work/123'), 'pad', '현장 주소');
    t.eq(themeArea('/production'), 'desk', '관리 주소');
    t.eq(themeArea('/print/trace'), null, '종이');
    /* 예전엔 라이트 층이 html:root[data-theme] 로 다크까지 덮어 다크를 골라도 밝게 나왔다 */
    for (const f of ['app/dof.palette.css', 'app/dof-design.b4.css']) {
      t.ok(!/html:root\[data-theme\]\s*[,{]/.test(src(f)), `${f} 가 다크를 덮지 않는다`);
    }
    t.ok(src('app/dof-design.ux.css').includes("html:root[data-theme='dark'] {"), '다크 층');
    t.ok(src('app/print/layout.tsx').includes('<ThemeSync area={null} pref="light" />'), '종이는 라이트로 맞춤');
    t.ok(!src('app/layout.tsx').includes('data-theme="light"'), '최상위 틀이 라이트로 박지 않는다');
  },
},

];
