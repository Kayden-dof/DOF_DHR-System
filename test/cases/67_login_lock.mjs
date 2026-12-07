// =============================================================================
// 67_login_lock.mjs - 로그인 잠금은 감사추적에 남고, 시스템관리자가 푼다 (0208)
// 근거: 사용자 결정 2026-12-07 «기록 + 관리자 해제» (로그인 실패 잠금 보강)
//
// 잠기는 순간 하나만 감사추적에 남는지, 없는 사번도 남는지, 시스템관리자만 푸는지,
// 푼 사람과 지운 실패 수가 남는지, 안 잠긴 계정을 풀면 아무것도 쌓이지 않는지 본다.
// =============================================================================

const locks = (t, code, action = 'LOCK') => t.val(
  `select count(*)::int from audit_log
    where table_name = 'login_lock' and action = $2 and new_value->>'login_code' = $1`,
  [code, action]);

async function asApp(t, who, fn) {
  await t.setActor(who);
  try { return await t.asRole('app_role', fn); } finally { await t.setActor(null); }
}

async function newAdmin(t, role = 'SYS_ADMIN') {
  const id = await t.newUser({ full_name: `잠금시험${role}` });
  await t.rows(`insert into user_role (user_id, role) values ($1, $2)`, [id, role]);
  return id;
}

export default [

{
  id: 'LK-01', expect: '확인',
  name: '로그인 잠금: 잠기는 순간 한 줄만 감사추적에 남는다',
  async run(t) {
    const u = await t.newUser({ login_code: '880001' });
    for (let i = 0; i < 4; i += 1) await asApp(t, null, () => t.rows(`select login_fail($1)`, ['880001']));
    t.eq(await locks(t, '880001'), 0, '4회 후');
    await asApp(t, null, () => t.rows(`select login_fail($1)`, ['880001']));
    t.eq(await locks(t, '880001'), 1, '5회 후');
    await asApp(t, null, () => t.rows(`select login_fail($1)`, ['880001']));
    t.eq(await locks(t, '880001'), 1, '잠긴 뒤 실패는 더 쌓지 않음');
    const row = await t.one(
      `select record_id::text as rid, actor_id, new_value from audit_log
        where table_name = 'login_lock' and new_value->>'login_code' = '880001'`);
    t.eq(row.rid, u, '대상은 그 계정');
    t.eq(row.actor_id, null, '누가 두드렸는지는 지어내지 않음');
    t.eq(row.new_value.user_known, true, '있는 계정');
  },
},

{
  id: 'LK-02', expect: '확인',
  name: '로그인 잠금: 없는 사번을 두드려 잠겨도 남는다',
  async run(t) {
    for (let i = 0; i < 5; i += 1) await asApp(t, null, () => t.rows(`select login_fail($1)`, ['nobody-77']));
    t.eq(await locks(t, 'nobody-77'), 1, '없는 사번');
    t.eq(await t.val(
      `select (new_value->>'user_known')::boolean from audit_log
        where table_name = 'login_lock' and new_value->>'login_code' = 'nobody-77'`), false, 'user_known');
  },
},

{
  id: 'LK-03', expect: '거부',
  name: '로그인 잠금 해제: 시스템관리자가 아니면 거부된다',
  async run(t) {
    const u = await t.newUser({ login_code: '880003' });
    for (let i = 0; i < 5; i += 1) await t.rows(`select login_fail($1)`, ['880003']);
    const mgr = await newAdmin(t, 'PROD_MGR');
    await t.rejects(() => asApp(t, mgr, () => t.rows(`select login_release($1)`, [u])), { code: '42501' });
    await t.rejects(() => asApp(t, null, () => t.rows(`select login_release($1)`, [u])), { code: '42501' });
    t.ok((await t.val(`select coalesce(login_lock_seconds($1), 0)`, ['880003'])) > 0, '그대로 잠김');
  },
},

{
  id: 'LK-04', expect: '확인',
  name: '로그인 잠금 해제: 시스템관리자가 풀면 잠금이 사라지고 푼 사람이 남는다',
  async run(t) {
    const u = await t.newUser({ login_code: '880004' });
    for (let i = 0; i < 5; i += 1) await t.rows(`select login_fail($1)`, ['880004']);
    const admin = await newAdmin(t);
    const msg = await asApp(t, admin, () => t.val(`select login_release($1)`, [u]));
    t.eq(msg, '로그인 잠금을 풀었습니다.', '메시지');
    t.eq(await t.val(`select coalesce(login_lock_seconds($1), 0)`, ['880004']), 0, '풀린 뒤');
    const row = await t.one(
      `select actor_id::text as actor, record_id::text as rid, old_value from audit_log
        where table_name = 'login_lock' and action = 'UNLOCK' and new_value->>'login_code' = '880004'`);
    t.eq(row.actor, admin, '푼 사람');
    t.eq(row.rid, u, '대상');
    t.eq(row.old_value.failures, 5, '지운 실패 수');
  },
},

{
  id: 'LK-05', expect: '확인',
  name: '로그인 잠금 해제: 안 잠긴 계정을 풀면 아무것도 쌓이지 않는다',
  async run(t) {
    const u = await t.newUser({ login_code: '880005' });
    const admin = await newAdmin(t);
    const msg = await asApp(t, admin, () => t.val(`select login_release($1)`, [u]));
    t.eq(msg, '잠겨 있지 않은 계정입니다.', '메시지');
    t.eq(await locks(t, '880005', 'UNLOCK'), 0, '빈 해제');
  },
},

{
  id: 'LK-06', expect: '권한 거부',
  name: '로그인 잠금 기록은 app_role 이 직접 쓰거나 지울 수 없다 (S03)',
  async run(t) {
    await t.rejects(() => t.asRole('app_role', () => t.rows(
      `insert into audit_log (table_name, record_id, action) values ('login_lock', gen_random_uuid(), 'UNLOCK')`)),
      { code: '42501' });
  },
},

];
