/*
 * 전수 감사 5순위 - 동작 다듬기 (2026-12-15 · 사용자 «권고대로 진행»)
 *
 *   LT-01~04 로그인 시도는 확인과 기록을 한 번에 (F-04 · 0220)
 *   OR-01    같은 사람 · 일차의 두 번 누른 시작 (F-05 · 0221)
 *   PT-01~02 발행권은 한 번만 (F-12 · 0222)
 *   SD-01    서명 일자는 작업일부터 그 기록서에 적힌 끝난 날까지 사유 없이 (F-13 · 0223)
 *   NF-01    NaN · Infinity 는 DB 로 가는 한 자리에서 막는다 (F-06)
 *   ZR-01    0행을 바꾸면 «했습니다» 라고 하지 않는다 (F-07)
 *   RS-01    지우기 · 취소 넷에 사람이 적는 사유 (F-09)
 *   SV-01    출고 · 주문 바꾸기는 쓰기 전에 형명 일괄 검토를 지나야 한다 (F-14)
 *   SA-01    서버 동작은 오류를 dbMessage 로 한글 문장으로 돌린다 (F-14)
 *   UC-01    서버 파일은 'use client' 파일에서 함수 · 상수를 가져다 쓰지 않는다 - 리포 전체 (C-04)
 *   EW-01    «임박» 잣대는 설정의 알림 일수 하나로 (C-05)
 *   DP-01    «걸린 시간 칸» 판정 - 화면(br-sheet durationCell)과 DB(br_cell_unit)가 같은 칸을 고른다 (C-08)
 *   BT-01    클라이언트는 lib/br-form 에서 타입만, 칸 글 도우미는 lib/br-text 에서 (C-13)
 *   UL-01    입력 · 고르기 · 글상자는 모두 이름표가 있다 - 리포 전체 (U-14)
 *   UD-01    대화 창은 초점을 가두고 돌려주며, 다시 열 때 지난 알림을 띄우지 않는다 (U-07 · U-08)
 *   UL-02    발주 · 출고 · 멸균 · 수주 · 자재 증감에 찾기 칸, 상한이 있는 목록은 잘림을 알린다 (U-15)
 *   UK-01    본문 건너뛰기 · 기록서 칸 키보드 · 휴대폰 폭 격자 · 상태 표시는 Tag 하나 (U-13 · U-21 · U-22)
 *   (F-10 은 60_auto_written_issue WA-05 · D-05 는 83_help_numbers HN-06 · SQL 조각 끝 줄 주석은 77 SHIP-SQL-02)
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

{
  id: 'NF-01', expect: '확인',
  name: 'DB 로 가는 세 길(rows · one · val)이 모두 숫자가 아닌 숫자를 거른다 - numeric 칸은 NaN 을 받는다 (F-06)',
  async run(t) {
    const s = src('lib/db.ts');
    t.eq((s.match(/client\.query\(sql, finiteParams\(params\) as never\[\]\)/g) ?? []).length, 3, '세 길 모두');
    t.ok(/typeof v === 'number' && !Number\.isFinite\(v\)/.test(s) && s.includes('Array.isArray(v) && v.some(bad)'), '수 · 배열 한 겹');
    t.ok(s.includes("{ code: 'P0001' }") && s.includes('숫자로 적으십시오'), '화면에 문장이 그대로');
    /* 막는 까닭: DB 는 받아 들인다 */
    t.eq(await t.val(`select ('NaN'::numeric > 0)::text`), 'true', 'NaN 은 0 보다 크다 - CHECK (qty > 0) 를 지난다');
  },
},

{
  id: 'ZR-01', expect: '확인',
  name: '발주 취소 · 배치 종료 · 요청 이음 풀기 · 인계 취소는 바뀐 줄을 받아 0행이면 «바꿀 것이 없습니다» (F-07)',
  async run(t) {
    const cases = [
      ['app/(admin)/material/actions.ts', "where id=$1 and status <> 'CANCELLED' returning id", '이미 취소한 발주입니다'],
      ['app/(admin)/production/actions.ts', "where id=$1 and status <> 'CANCELLED' returning id`, [id]);", '취소한 작업 지시는 종료하지 않습니다'],
      ['app/(admin)/production/requests/actions.ts', 'and unlinked_at is null returning id', '이미 푼 이음입니다'],
      ['app/(admin)/production/requests/actions.ts', 'and cancelled_at is null returning id', '이미 취소한 인계입니다'],
    ];
    for (const [f, sql, msg] of cases) {
      const s = src(f);
      t.ok(s.includes(sql) && s.includes(`바꿀 것이 없습니다. ${msg}`), `${f} ${msg}`);
    }
  },
},

{
  id: 'RS-01', expect: '확인',
  name: '자재 로트 지우기 · 발주 취소 · 밸리데이션 이력 지우기 · 라벨 출력 기록 지우기는 사유 칸이 필수이고 감사추적 사유에 붙는다 (F-09)',
  async run(t) {
    const acts = [
      ['app/(admin)/material/actions.ts', '자재 로트 지우기 · ${why}'],
      ['app/(admin)/material/actions.ts', '발주 취소 · ${why}'],
      ['app/(admin)/equipment/actions.ts', '설비 밸리데이션 이력 지우기 · ${why}'],
      ['app/(work)/work/actions.ts', '라벨 출력 기록 지움 · ${why}'],
    ];
    for (const [f, reason] of acts) {
      const s = src(f);
      const at = s.indexOf(reason);
      const head = s.slice(Math.max(0, at - 900), at);
      t.ok(at > 0 && head.includes("String(form.get('reason') ?? '').trim()") && head.includes('if (!why) return { error:'),
        `${f} ${reason.split(' · ')[0]}`);
    }
    const forms = [
      'app/(admin)/material/amend-form.tsx', 'app/(admin)/material/orders/order-forms.tsx',
      'app/(admin)/equipment/equipment-forms.tsx', 'app/(work)/work/[id]/panel/label-print-card.tsx',
    ];
    for (const f of forms) t.ok(/name="reason" required/.test(src(f)), `${f} 사유 칸`);
  },
},

{
  id: 'SV-01', expect: '확인',
  name: '출고 · 출고의 주문 바꾸기는 형명 일괄 검토를 쓰기보다 먼저 돌리고, 한 줄이라도 다르면 막는다 · 멸균은 보고서나 사유 있는 생략 (F-14)',
  async run(t) {
    const s = src('app/(admin)/shipping/actions.ts');
    const gate = 'const bad = (await shipReview(db, lot, line)).find((r) => r.ok === false);\n      if (bad) throw new Error(specMessage(bad));';
    const shipAt = s.indexOf('export async function ship(');
    const relinkAt = s.indexOf('export async function relinkShipment(');
    t.ok(shipAt > 0 && relinkAt > 0, '두 동작');
    const ship = s.slice(shipAt, s.indexOf('\nexport ', shipAt + 10));
    const relink = s.slice(relinkAt, s.indexOf('\nexport ', relinkAt + 10));
    t.ok(ship.includes(gate) && ship.indexOf(gate) < ship.indexOf('insert into shipment'), '출고: 검토 뒤에 적는다');
    t.ok(relink.includes(gate) && relink.indexOf(gate) < relink.indexOf('update shipment set sales_order_line_id'), '주문 바꾸기: 검토 뒤에 바꾼다');
    const r = src('lib/ship-review.ts');
    t.ok(r.includes("lot.report || !lot.skip") && r.includes('ok: !!lot.report') && r.includes("label: '멸균 보고서 생략', expected: null, actual: lot.skip, ok: true"),
      '멸균: 보고서가 있거나 사유 있는 생략이면 맞음');
    t.ok(r.includes('from ship_spec_check($1, $2)') && r.includes('brReview(sets, lot.lot_no, lot.idx, lot.code)'), 'DB 검사 셋 + 재단 기록서 줄');
  },
},

{
  id: 'SA-01', expect: '확인',
  name: '서버 동작(use server)은 오류를 dbMessage 로 돌린다 - 아니면 같은 파일 도우미로 넘기거나, 따로 다루는 몇 곳만 (F-14)',
  async run(t) {
    const root = fileURLToPath(new URL('../../app/', import.meta.url));
    const files = [];
    (function walk(d) {
      for (const n of readdirSync(d)) {
        const p = path.join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/actions?\.ts$/.test(n)) files.push(p);
      }
    })(root);
    /* 로그인 셋은 오류를 문장으로 따로 고르고(로그인 실패를 알리지 않음), dayGaps 는 null 로 «확인하지 못했습니다» (F-08),
       로그아웃은 세션을 지우고 옮겨 갈 뿐이다 */
    const own = new Set(['login', 'pickRole', 'unlock', 'dayGaps', 'logout']);
    let seen = 0;
    const bad = [];
    for (const f of files) {
      const s = readFileSync(f, 'utf8');
      if (!/^['"]use server['"]/m.test(s)) continue;
      const re = /export async function (\w+)\(/g;
      const at = [];
      let m;
      while ((m = re.exec(s))) at.push([m.index, m[1]]);
      for (let i = 0; i < at.length; i += 1) {
        const body = s.slice(at[i][0], i + 1 < at.length ? at[i + 1][0] : s.length);
        seen += 1;
        if (body.includes('dbMessage(') || own.has(at[i][1])) continue;
        const to = /^[^{]*\{\s*return (\w+)\(/.exec(body)?.[1];
        if (to && new RegExp(`function ${to}\\(`).test(s)) continue;
        bad.push(`${path.relative(root, f)} ${at[i][1]}`);
      }
    }
    t.ok(seen > 100, `서버 동작 ${seen}개를 보았다`);
    t.eq(bad, [], 'dbMessage 없는 동작');
  },
},

{
  id: 'UC-01', expect: '확인',
  name: "서버 파일은 'use client' 파일에서 함수 · 상수를 가져다 쓰지 않는다 - 컴포넌트와 타입만 (C-04 · 운영 React 441 · 빌드 실패 «PURPOSES.map»)",
  async run(t) {
    const ROOT = fileURLToPath(new URL('../../', import.meta.url));
    const all = [];
    for (const top of ['app', 'lib', 'components']) {
      (function walk(d) {
        for (const n of readdirSync(d)) {
          const p = path.join(d, n);
          if (statSync(p).isDirectory()) walk(p);
          else if (/\.(ts|tsx)$/.test(n)) all.push(p);
        }
      })(path.join(ROOT, top));
    }
    const text = new Map(all.map((f) => [f, readFileSync(f, 'utf8')]));
    const isClient = (f) => /^\s*['"]use client['"]/m.test(text.get(f).replace(/^\s*(\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*/g, ''));
    const client = new Set(all.filter(isClient));
    /* 서버에서만 도는 것이 확실한 파일: 화면 · 틀 · API · 서버 동작 · DB 를 읽는 파일 */
    const isServer = (f) => !client.has(f) && (
      /^(page|layout|route|not-found|error)\.tsx?$/.test(path.basename(f))
      || /^\s*['"]use server['"]/m.test(text.get(f))
      || /from ['"](@\/lib\/db|\.\.?\/db|server-only)['"]/.test(text.get(f)));
    const resolve = (from, spec) => {
      const base = spec.startsWith('@/') ? path.join(ROOT, spec.slice(2))
        : spec.startsWith('.') ? path.resolve(path.dirname(from), spec) : null;
      if (!base) return null;
      for (const ext of ['', '.ts', '.tsx', path.sep + 'index.ts', path.sep + 'index.tsx']) {
        if (text.has(base + ext)) return base + ext;
      }
      return null;
    };
    let checked = 0;
    const bad = [];
    for (const f of all.filter(isServer)) {
      const s = text.get(f);
      for (const m of s.matchAll(/import\s+(type\s+)?(?:(\w+)\s*,?\s*)?(?:\{([^}]*)\})?\s*from\s*['"]([^'"]+)['"]/g)) {
        if (m[1]) continue;                              // import type { ... }
        const target = resolve(f, m[4]);
        if (!target || !client.has(target)) continue;
        checked += 1;
        const names = [m[2], ...(m[3] ?? '').split(',')]
          .map((x) => (x ?? '').trim()).filter((x) => x && !x.startsWith('type '))
          .map((x) => x.split(/\s+as\s+/)[0]);
        /* 컴포넌트(대문자로 시작 · 소문자가 섞임)만 된다. 소문자 함수 · 대문자 상수(PURPOSES)는 서버에서 부르면 깨진다 */
        for (const n of names) {
          if (!/^[A-Z](?=.*[a-z])/.test(n)) bad.push(`${path.relative(ROOT, f)} ← ${n} (${path.relative(ROOT, target)})`);
        }
      }
    }
    t.ok(client.size > 50 && checked > 30, `살핀 'use client' 파일 ${client.size} · 서버에서 가져다 쓰는 곳 ${checked}`);
    t.eq(bad, [], "서버가 'use client' 파일에서 가져다 쓰는 함수 · 상수 - 공용 lib 로 옮길 것");
  },
},

{
  id: 'EW-01', expect: '확인',
  name: '«임박» 잣대는 설정 › 회사의 알림 일수 하나로 - SQL 에 30 을 박지 않는다 (C-05)',
  async run(t) {
    t.ok(src('lib/brand.ts').includes("export const EXPIRY_WARN_SQL = 'coalesce((select expiry_warn_days from org_brand limit 1), 30)'"),
         '설정을 읽는 SQL 조각 하나');
    const ROOT = fileURLToPath(new URL('../../app/', import.meta.url));
    const bad = [];
    (function walk(d) {
      for (const n of readdirSync(d)) {
        const p = path.join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(n) && /(expiry_date|valid_until)\s*<\s*\(timezone\('Asia\/Seoul', now\(\)\)\)::date \+ \d+/.test(readFileSync(p, 'utf8'))) bad.push(n);
      }
    })(ROOT);
    t.eq(bad, [], '기한 · 유효기간 비교에 박힌 일수');
    /* 설정을 바꾸면 SQL 조각이 그 값을 쓴다 */
    const before = await t.val(`select expiry_warn_days from org_brand limit 1`);
    await t.setActor((await master(t)).admin);
    try {
      await t.rows(`update org_brand set expiry_warn_days = 45`);
      t.eq(Number(await t.val(`select coalesce((select expiry_warn_days from org_brand limit 1), 30)`)), 45, '설정값을 읽는다');
    } finally {
      await t.rows(`update org_brand set expiry_warn_days = $1`, [before]);
      await t.setActor(null);
    }
  },
},

{
  id: 'DP-01', expect: '확인',
  name: '«걸린 시간 칸» 판정 - 화면(br-sheet durationCell)과 DB(br_cell_unit)가 같은 칸을 고른다 (C-08 · 0181)',
  async run(t) {
    const { fillForm } = await import('../../lib/br-form.ts');
    /* 화면 잣대는 원본에서 읽는다 - 'use client' 파일이라 가져올 수 없다 */
    const sheet = src('app/(work)/work/[id]/br-sheet.tsx');
    const re = new RegExp(/const durationCell = \(c: FormCell\) => c\.k === 'number' && \/(.+?)\/\.test/.exec(sheet)[1]);
    const W = 100;
    const table = (ncol, rows) => ({ x: 0, y: 0, w: ncol * W, cols: Array(ncol).fill(W), rows: rows.map((cells) => ({ h: 20, cells })) });
    const row = (a, b, c, d = undefined) => [{ c: 0, t: a }, { c: 1, t: b }, { c: 2, t: c }, d ? { c: 3, t: d } : { c: 3 }, { c: 4 }, { c: 5 }];
    /* 운영 양식에 있는 모양 - 기준 칸에서 빌린 분 · 시간 · min, 칸에 찍힌 min · h, 시간이 아닌 단위 */
    const form = { page: { w: 842, h: 595 }, pages: [{ texts: [], tables: [table(6, [
      [{ c: 0, t: '세부공정' }, { c: 1, t: '관리항목' }, { c: 2, t: '허용범위' }, { c: 3, t: '결과' }, { c: 4, t: '작업(검사)자' }, { c: 5, t: '일자' }],
      row('H2O2 처리', '처리 시간', '30 ~ 35 분'),
      row('교반', '교반 시간', '1 ~ 2 시간'),
      row('초음파', '처리 시간', '10 min'),
      row('건조', '건조 시간', '24', 'h'),
      row('건조2', '건조 시간', '30', 'min'),
      row('칭량', '무게', '160 g'),
      row('세척', '회전수', '65 rpm'),
      row('확인', '수량', '1 ~ 20 장'),
    ])] }] };
    const BASE = { batchNo: 'B261221-01', productLotNo: null, productModel: null, rawItemCode: 'RM-006', rawLotNo: 'R1',
      sheets: 12, loadUnit: '장', worker: '갑', workDate: '2026-12-21', issues: [], notes: [], noLotCodes: [] };
    const pages = fillForm(form, BASE).pages;
    const nums = pages.flatMap((pg, pi) => pg.tables.flatMap((tb, ti) => tb.rows.flatMap((r, ri) =>
      r.cells.filter((c) => c.k === 'number').map((c) => ({ id: `p${pi}t${ti}r${ri}c${c.c}`, u: c.u ?? '' })))));
    const diff = [];
    let dur = 0;
    for (const c of nums) {
      const screen = re.test(c.u.trim());
      const db = (await t.val(`select br_cell_unit($1::jsonb, $2)`, [JSON.stringify(form), c.id])) !== null;
      if (screen) dur += 1;
      if (screen !== db) diff.push(`${c.id} 단위 «${c.u}» 화면 ${screen} · DB ${db}`);
    }
    t.ok(dur >= 5 && nums.length - dur >= 3, `시간 칸 ${dur} · 시간이 아닌 수치 칸 ${nums.length - dur}`);
    t.eq(diff, [], '두 잣대가 다르게 고른 칸');
  },
},

{
  id: 'BT-01', expect: '확인',
  name: "클라이언트('use client')는 lib/br-form 에서 타입만 가져가고 칸 글 도우미는 lib/br-text 에서 (C-13)",
  async run(t) {
    const ROOT = fileURLToPath(new URL('../../', import.meta.url));
    const bad = [];
    let clients = 0;
    for (const top of ['app', 'components']) {
      (function walk(d) {
        for (const n of readdirSync(d)) {
          const p = path.join(d, n);
          if (statSync(p).isDirectory()) { walk(p); continue; }
          if (!/\.tsx?$/.test(n)) continue;
          const s = readFileSync(p, 'utf8');
          if (!/^\s*['"]use client['"]/.test(s)) continue;
          for (const m of s.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]@\/lib\/br-form['"]/g)) {
            clients += 1;
            const vals = m[1] ? [] : m[2].split(',').map((x) => x.trim()).filter((x) => x && !x.startsWith('type '));
            if (vals.length) bad.push(`${path.relative(ROOT, p)} ← ${vals.join(', ')}`);
          }
        }
      })(path.join(ROOT, top));
    }
    t.ok(clients >= 2, `br-form 을 가져가는 클라이언트 ${clients}`);
    t.eq(bad, [], 'br-form 에서 값을 가져가는 클라이언트');
    const { blankTokens, isPageLabel } = await import('../../lib/br-form.ts');
    t.eq(blankTokens('____ : ____').filter((x) => x.k).map((x) => x.k).join(','), 'hh,mm', 'br-form 이 그대로 다시 내보낸다');
    t.eq(isPageLabel('1 / 2'), true, '쪽 번호');
  },
},

{
  id: 'UL-01', expect: '확인',
  name: '입력 · 고르기 · 글상자는 모두 이름표가 있다 - aria-label · 이어진 label · 감싼 label 가운데 하나 (U-14)',
  async run(t) {
    const ROOT = fileURLToPath(new URL('../../', import.meta.url));
    /* 태그 끝 찾기: 중괄호 안의 > (화살표 함수 =>) 는 태그 끝이 아니다 */
    const tagEnd = (s, i) => {
      let depth = 0, q = null;
      for (let j = i; j < s.length; j += 1) {
        const c = s[j];
        if (q) { if (c === q) q = null; continue; }
        if (c === '"' || ((c === "'" || c === '`') && depth > 0)) { q = c; continue; }
        if (c === '{') depth += 1;
        else if (c === '}') depth -= 1;
        else if (c === '>' && depth === 0) return j;
      }
      return s.length;
    };
    const bad = [];
    let seen = 0;
    for (const top of ['app', 'components']) {
      (function walk(d) {
        for (const n of readdirSync(d)) {
          const p = path.join(d, n);
          if (statSync(p).isDirectory()) { walk(p); continue; }
          if (!n.endsWith('.tsx')) continue;
          const s = readFileSync(p, 'utf8');
          for (const m of s.matchAll(/<(input|select|textarea)\b/g)) {
            const a = s.slice(m.index + m[0].length, tagEnd(s, m.index + m[0].length));
            if (/type="(hidden|submit|checkbox|radio|file)"/.test(a)) continue;
            seen += 1;
            if (/aria-label|aria-labelledby|\{\.\.\./.test(a) || /\bid=/.test(a)) continue;
            const before = s.slice(Math.max(0, m.index - 400), m.index);
            if (before.lastIndexOf('<label') > before.lastIndexOf('</label>')) continue;
            bad.push(`${path.relative(ROOT, p)}:${s.slice(0, m.index).split('\n').length}`);
          }
        }
      })(path.join(ROOT, top));
    }
    t.ok(seen > 100, `본 입력 ${seen}`);
    t.eq(bad, [], '이름표 없는 입력');
  },
},

{
  id: 'UD-01', expect: '확인',
  name: '대화 창은 열 때 초점을 들이고 Tab 을 가두며 닫으면 돌려준다 · 다시 열 때 지난 결과를 띄우지 않는다 (U-07 · U-08)',
  async run(t) {
    const dlg = src('components/dialog.tsx');
    t.ok(/e\.key !== 'Tab'/.test(dlg) && /last\.focus\(\)/.test(dlg) && /first\.focus\(\)/.test(dlg), 'Tab 이 창 안에서 돈다');
    t.ok(/opener\?\.isConnected\) opener\.focus/.test(dlg), '닫으면 연 단추로 초점이 돌아간다');
    t.ok(/ref=\{box\} tabIndex=\{-1\}/.test(dlg), '창 자체가 초점을 받는다');
    t.ok(/markOpened\(states\)/.test(dlg), '여는 순간의 결과를 적는다');
    t.ok(/if \(openedBefore\(state\)\) return null;/.test(src('components/ui.tsx')), 'Msg 는 적힌 결과를 그리지 않는다');
    const { markOpened, openedBefore } = await import('../../components/dialog-notice.ts');
    const old = { ok: true, message: '저장했습니다' };
    t.eq(openedBefore(old), false, '열기 전 결과는 보인다');
    markOpened([old, {}]);
    t.eq(openedBefore(old), true, '열 때 있던 결과는 숨는다');
    t.eq(openedBefore({ ok: true, message: '저장했습니다' }), false, '연 뒤에 낸 새 결과는 보인다');
  },
},

{
  id: 'UL-02', expect: '확인',
  name: '발주 · 출고 · 멸균 · 수주 · 자재 증감에 찾기 칸이 있고 SQL 이 그 말로 거른다 · 상한 있는 목록은 Truncated 로 알린다 (U-15)',
  async run(t) {
    for (const f of ['app/(admin)/material/orders/page.tsx', 'app/(admin)/shipping/ship/page.tsx',
      'app/(admin)/shipping/steril/page.tsx', 'app/(admin)/shipping/orders/page.tsx', 'app/(admin)/material/movement/page.tsx']) {
      const s = src(f);
      t.ok(/<ListSearch q=\{q\}/.test(s), `${f} 찾기 칸`);
      t.ok(/\$1::text is null/.test(s) && /ilike concat\('%', \$1::text, '%'\)/.test(s), `${f} 찾는 말로 거른다`);
    }
    const capped = ['app/(admin)/material/page.tsx', 'app/(admin)/material/orders/page.tsx', 'app/(admin)/material/movement/page.tsx',
      'app/(admin)/production/page.tsx', 'app/(admin)/production/requests/page.tsx', 'app/(admin)/production/solution/page.tsx',
      'app/(admin)/shipping/ship/page.tsx', 'app/(admin)/shipping/steril/page.tsx', 'app/(admin)/shipping/orders/page.tsx',
      'app/(admin)/trace/page.tsx', 'app/(admin)/board/cost/page.tsx'];
    for (const f of capped) t.ok(/<Truncated shown=/.test(src(f)), `${f} 잘림 알림`);
  },
},

{
  id: 'UK-01', expect: '확인',
  name: '본문 건너뛰기 · 기록서 칸 키보드 · 휴대폰 폭을 넘지 않는 격자 · 상태 표시는 Tag 하나 (U-13 · U-21 · U-22)',
  async run(t) {
    for (const f of ['app/(admin)/layout.tsx', 'app/(work)/layout.tsx']) {
      const s = src(f);
      t.ok(/href="#main" className="qd-skip"/.test(s) && /<main id="main" tabIndex=\{-1\}/.test(s), `${f} 본문 건너뛰기`);
    }
    const pf = src('components/print-frame.tsx');
    t.ok(/tabIndex: 0, role: 'button'/.test(pf) && /e\.key === 'Enter' \|\| e\.key === ' '/.test(pf), '누를 수 있는 기록서 칸은 Tab · Enter 로 연다');
    const ROOT = fileURLToPath(new URL('../../', import.meta.url));
    const wide = [], chips = [];
    for (const top of ['app', 'components']) {
      (function walk(d) {
        for (const n of readdirSync(d)) {
          const p = path.join(d, n);
          if (statSync(p).isDirectory()) { walk(p); continue; }
          if (!n.endsWith('.tsx')) continue;
          const s = readFileSync(p, 'utf8');
          /* 최소 폭이 휴대폰 본문 폭(320px)보다 넓은데 min(…, 100%) 로 감싸지 않은 격자 */
          for (const g of s.matchAll(/gridTemplateColumns:\s*'[^']*?minmax\((\d+(?:\.\d+)?)(rem|px)/g)) {
            if (Number(g[1]) * (g[2] === 'rem' ? 16 : 1) > 320) wide.push(path.relative(ROOT, p));
          }
          if (/className="chip[^"]*\b(bg-warn-bg|bg-danger-bg|bg-ok|bg-brand-soft)\b/.test(s)) chips.push(path.relative(ROOT, p));
        }
      })(path.join(ROOT, top));
    }
    t.eq(wide, [], '휴대폰 폭보다 넓은 격자 칸 최소 폭은 min(…, 100%) 로 감싼다');
    t.eq(chips, [], '상태 표시를 손으로 만든 chip 대신 Tag');
  },
},

];
