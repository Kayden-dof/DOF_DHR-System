/*
 * 전수 감사 5순위 - 동작 다듬기 (2026-12-15 · 사용자 «권고대로 진행»)
 *
 *   LT-01~04 로그인 시도는 확인과 기록을 한 번에 (F-04 · 0220)
 *   OR-01    같은 사람 · 일차의 두 번 누른 시작 (F-05 · 0221)
 *   PT-01~02 발행권은 한 번만 (F-12 · 0222)
 *   SD-01    서명 일자는 작업일부터 그 기록서에 적힌 끝난 날까지 사유 없이 (F-13 · 0223)
 */
import { readFileSync } from 'node:fs';
import { masterData as master, newWorkOrder } from '../fixtures.mjs';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

async function asApp(t, who, fn) {
  await t.setActor(who);
  try { return await t.asRole('app_role', fn); } finally { await t.setActor(null); }
}
const begin = (t, code) => asApp(t, null, () => t.one(`select attempt_id, lock_seconds from login_begin($1)`, [code]));
const failEnd = (t, code, id) => asApp(t, null, () => t.val(`select login_fail_end($1, $2)`, [code, id]));
const locks = (t, code) => t.val(
  `select count(*)::int from audit_log where table_name = 'login_lock' and action = 'LOCK' and new_value->>'login_code' = $1`,
  [code]);
const tries = (t, code) => t.val(`select count(*)::int from login_attempt where login_code = $1`, [code]);

export default [

{
  id: 'LT-01', expect: '거부',
  name: '로그인: 다섯 번이 한꺼번에 와서 아직 아무도 끝나지 않았어도 여섯째는 잠김을 본다 (F-04)',
  async run(t) {
    const u = await t.newUser({ login_code: '890001' });
    void u;
    const got = [];
    for (let i = 0; i < 5; i += 1) got.push(await begin(t, '890001'));
    t.ok(got.every((g) => g.attempt_id && g.lock_seconds === 0), '다섯은 들어간다 (시도 번호를 받는다)');
    t.eq(await tries(t, '890001'), 5, '맞춰 보기 전에 다섯 시도가 먼저 적혔다');
    const sixth = await begin(t, '890001');
    t.eq(sixth.attempt_id, null, '여섯째는 시도 번호가 없다');
    t.ok(sixth.lock_seconds > 0, `여섯째는 잠김 (${sixth.lock_seconds}초)`);
    t.eq(await tries(t, '890001'), 5, '잠긴 시도는 적지 않는다');
  },
},

{
  id: 'LT-02', expect: '확인',
  name: '로그인: 틀린 다섯 시도가 끝나면 다섯째에서 한 번만 잠김이 감사추적에 남는다 (F-04)',
  async run(t) {
    await t.newUser({ login_code: '890002' });
    const ids = [];
    for (let i = 0; i < 5; i += 1) ids.push((await begin(t, '890002')).attempt_id);
    const back = [];
    for (const id of [ids[1], ids[0], ids[4], ids[2], ids[3]]) back.push(await failEnd(t, '890002', id));
    t.ok(back.every((x) => x > 0), '다섯이 다 적힌 뒤라 모두 잠김 초를 받는다');
    t.eq(await locks(t, '890002'), 1, '잠긴 순간은 한 줄');
    t.eq(await failEnd(t, '890002', ids[4]) > 0, true, '다시 불러도');
    t.eq(await locks(t, '890002'), 1, '더 쌓이지 않는다');
  },
},

{
  id: 'LT-03', expect: '확인',
  name: '로그인: 시작한 시도가 맞으면 login_ok 가 지우고 잠김도 기록도 없다 · 번호 없이 끝나면 login_fail 로 적는다 (F-04)',
  async run(t) {
    await t.newUser({ login_code: '890003' });
    for (let i = 0; i < 4; i += 1) await failEnd(t, '890003', (await begin(t, '890003')).attempt_id);
    const fifth = await begin(t, '890003');
    t.eq(fifth.lock_seconds, 0, '넷째까지는 안 잠김');
    await asApp(t, null, () => t.rows(`select login_ok($1)`, ['890003']));
    t.eq(await tries(t, '890003'), 0, '맞으면 지운다');
    t.eq(await locks(t, '890003'), 0, '잠김 기록 없음');
    t.eq(await failEnd(t, '890003', null), 0, '번호 없이 끝남 - 한 번 적고 안 잠김');
    t.eq(await tries(t, '890003'), 1, 'login_fail 로 한 줄');
  },
},

{
  id: 'LT-04', expect: '확인',
  name: '로그인 · 화면 잠금 풀기 · 본인 확인 셋 다 login_begin 으로 시작하고 login_fail_end 로 끝낸다 (F-04)',
  async run(t) {
    for (const f of ['app/login/actions.ts', 'app/lock-action.ts', 'lib/session.ts']) {
      const s = src(f);
      t.ok(s.includes('from login_begin($1)') && s.includes('login_fail_end($1, $2)'), `${f} 새 길`);
      t.ok(!/select login_lock_seconds\(\$1\)/.test(s) && !/select login_fail\(\$1\)/.test(s), `${f} 옛 두 걸음 없음`);
    }
  },
},

{
  id: 'OR-01', expect: '거부',
  name: '같은 사람이 같은 일차에 같은 공정을 마치지 않고 또 시작하면 막는다 - 다른 사람 · 마친 뒤 다시는 된다 (F-05)',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    const op = m.ops['WS-DX2401-01'];
    const start = (who) => t.val(
      `insert into process_record (work_order_id, operation_id, attempt, day_no, work_date, worker_id, started_at)
       values ($1,$2,null,1,(timezone('Asia/Seoul', now()))::date,$3, now()) returning id`, [wo.id, op, who]);   // 회차는 앱처럼 비워 DB 가
    await t.setActor(m.admin);
    try {
      const first = await start(m.worker);
      const e = await t.rejects(() => start(m.worker), { code: '23505' });
      t.eq(e?.constraint, 'process_record_open_uk', '두 번 누른 시작');
      await t.resolves(() => start(m.worker2));
      await t.rows(`update process_record set ended_at = now() where id = $1`, [first]);
      await t.resolves(() => start(m.worker));
    } finally {
      await t.setActor(null);
    }
    t.ok(src('lib/db.ts').includes("process_record_open_uk: '이 공정을 이미 시작했습니다."), '화면 문구');
  },
},

{
  id: 'PT-01', expect: '거부',
  name: '쓴 발행권 표는 하나만 · 고치거나 지울 수 없다 (F-12 · 0222)',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    await t.setActor(m.admin);
    try {
      const rp = await t.val(
        `select id from record_print_log('WORK_ORDER', md5('pt') || md5('pt'),$1,null,null,null,null,1,null)`, [wo.id]);
      await t.asRole('app_role', () => t.rows(`insert into print_ticket_use (nonce, record_print_id) values ('pt-1', $1)`, [rp]));
      await t.rejects(() => t.asRole('app_role', () => t.rows(
        `insert into print_ticket_use (nonce, record_print_id) values ('pt-1', $1)`, [rp])), { code: '23505' });
      await t.rejects(() => t.asRole('app_role', () => t.rows(`update print_ticket_use set used_at = now()`)), { code: '42501' });
      await t.rejects(() => t.rows(`delete from print_ticket_use where nonce = 'pt-1'`), { message: '고치거나 지울 수 없습니다' });
      /* 시연 자료 비우기만 인쇄 대장 줄과 함께 지운다 (08_purge PRG-06 이 이 표가 찬 채로 돈다) */
      t.eq(await t.val(`select confdeltype from pg_constraint where conname = 'print_ticket_use_record_print_id_fkey'`), 'c', '함께 지워짐');
    } finally {
      await t.setActor(null);
    }
  },
},

{
  id: 'PT-02', expect: '확인',
  name: '발행권마다 새 표가 들고, 같은 표가 다시 오면 그때 나간 회차를 돌려준다 - 종이 자료 지문에는 표가 없다 (F-12)',
  async run(t) {
    const s = src('lib/print.ts');
    t.ok(s.includes("n: randomBytes(12).toString('base64url')"), '발행권마다 새 표');
    t.ok(s.includes('ticketNonce: t.n'), '발행할 때 표를 넘긴다');
    const at = s.indexOf('if (a.ticketNonce) {');
    const tail = s.slice(at);
    t.ok(at > 0 && tail.indexOf('from print_ticket_use t') < tail.indexOf('const r = await printOnce(db)')
      && tail.indexOf('insert into print_ticket_use') > tail.indexOf('const r = await printOnce(db)'),
      '쓴 표인지 먼저 보고, 인쇄한 뒤 적는다');
    t.ok(/hashtextextended\('print_ticket:' \|\| \$1, 0\)/.test(s), '표마다 차례로');
    const dh = s.slice(s.indexOf('export function dataHash('), s.indexOf('\n}\n', s.indexOf('export function dataHash(')));
    t.ok(!dh.includes('nonce') && !dh.includes('.n'), '자료 지문 셈은 그대로');
  },
},

{
  id: 'SD-01', expect: '확인',
  name: '서명 일자: 작업일부터 그 기록서에 적힌 끝난 날까지는 사유 없이, 그 밖은 사유가 있어야 (F-13 · 0223)',
  async run(t) {
    const m = await master(t);
    const wo = await newWorkOrder(t, m);
    const d = await t.val(
      `insert into mfg_doc (product_code, op_code, kind, doc_no, title, revision, registered_by, form)
       values ('SD-TEST', 'WS-DX2401-03', 'BR', 'F706-SD-03', '서명 일자 시험', 'Rev.00', $1,
               '{"page":{"w":842,"h":595},"pages":[{"texts":[],"tables":[]}]}'::jsonb) returning id`, [m.admin]);
    await t.setActor(m.admin);
    const pr = await t.val(
      `insert into process_record (work_order_id, operation_id, day_no, work_date, worker_id, started_at)
       values ($1,$2,1,current_date,$3, now()) returning id`, [wo.id, m.ops['WS-DX2401-03'], m.worker]);
    await t.setActor(null);
    /* 작업일을 닷새 전으로 (25_br_sign 과 같은 길) */
    await t.rows(`alter table process_record disable trigger process_record_workdate`);
    await t.rows(`update process_record set work_date = current_date - 5 where id = $1`, [pr]);
    await t.rows(`alter table process_record enable trigger process_record_workdate`);
    const day = (n) => t.val(`select (current_date - $1::int)::text`, [n]);
    const md = async (n) => {
      const x = await day(n);
      return `${+x.slice(5, 7)}/${+x.slice(8, 10)}`;
    };
    const w5 = await day(5);
    const asWorker = (fn) => asApp(t, m.worker, fn);
    /* 밤을 넘겨 사흘 전에 끝난 줄 (닷새 전 15:37 ~ 사흘 전 09:42) */
    const span = `${await md(5)} 15:37~${await md(3)} 09:42`;
    await asWorker(() => t.rows(
      `insert into br_entry (process_record_id, doc_id, field, value, entered_by) values ($1,$2,'p0t0r0c1',$3,current_user_id())`,
      [pr, d, span]));
    t.eq(await t.val(`select br_record_last_day($1, $2, $3::date)::text`, [pr, d, w5]), await day(3), '그 기록서의 마지막 날');

    const sign = (field, value, why = null) => asWorker(() => t.rows(
      `insert into br_entry (process_record_id, doc_id, field, value, entered_by, sign, why)
       values ($1,$2,$3,$4,current_user_id(),'date',$5)`, [pr, d, field, value, why]));
    await t.resolves(() => sign('p0t0r0c5', w5));                      // 작업일
    const [d4, d3, d2, d6] = [await day(4), await day(3), await day(2), await day(6)];
    await t.resolves(() => sign('p0t0r1c5', d4));                      // 사이의 날
    await t.resolves(() => sign('p0t0r2c5', d3));                      // 끝난 날 (화면이 채우는 값)
    await t.rejects(() => sign('p0t0r3c5', d2), { message: '사유를 적으십시오' });
    await t.rejects(() => sign('p0t0r4c5', d6), { message: '사유를 적으십시오' });
    await t.resolves(() => sign('p0t0r5c5', d2, '종이를 다음 날 마감'));   // 사유가 있으면 그 밖도
  },
},

];
