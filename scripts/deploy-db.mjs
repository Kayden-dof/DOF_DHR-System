// =============================================================================
// deploy-db.mjs - 원격 DB(Supabase 등)에 M0 스키마를 올린다
//
//   node scripts/deploy-db.mjs
//
// .env.local 또는 환경변수의 DATABASE_URL을 쓴다. 마이그레이션 6종을 순서대로
// 적용하고, 계정이 하나도 없으면 초기 시스템관리자를 만든다.
//
// 이미 올린 이관은 다시 돌리지 않는다 (2026-12-07). 올린 파일은 schema_migration
// 표에 이름과 해시로 남고, 다음 실행은 그 표에 없는 파일만 순서대로 올린다.
// 파일 하나가 한 트랜잭션이라 중간에 실패하면 그 파일은 통째로 안 들어간다.
//
//   npm run deploy:db -- --prod --plan          올릴 파일만 보여 준다 (아무것도 안 바꿈)
//   npm run deploy:db -- --prod                 새 파일만 올린다
//   npm run deploy:db -- --prod --baseline=0208 이력 표가 없는 DB 에서 0208 까지를
//                                               "이미 올라가 있음" 으로 적는다 (한 번만)
//
// 초기 관리자 비밀번호는 인자로 받지 않는다. 무작위로 만들어 화면에 한 번만
// 찍고 저장하지 않는다. 로그인 후 즉시 바꿀 것.
// =============================================================================

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { randomInt, createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { hashPin } from './pin.mjs';
import { pgSsl } from './pgssl.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/*
 * 환경이 이미 준 접속 정보를 먼저 붙잡아 둔다.
 *
 * 전에는 .env.deploy 를 읽어 MIGRATION_DATABASE_URL 을 채운 뒤 그것을 먼저
 * 골랐다. 그래서 --env-file=.env.local 로 불러도 .env.deploy 가 이겨 운영으로
 * 갔다. 로컬에 올린 줄 알고 운영을 고치는 길이 열려 있었던 셈이고, 실제로
 * 그렇게 두 번 돌았다 (2026-08-31).
 *
 * 사람이 이번 실행에 대고 직접 준 값이 파일보다 세다. 아무것도 주지 않으면
 * 종전대로 .env.deploy 로 간다.
 */
const GIVEN = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL || null;

// .env.deploy 를 먼저 읽는다. 로컬 개발용 .env.local 은 scripts/dev.mjs 가
// 매번 덮어쓰므로 원격 접속 정보는 따로 둔다. 섞이면 로컬 개발 중에 운영
// DB를 가리키는 사고가 난다.
for (const f of ['.env.deploy', '.env.local']) {
  const envPath = path.join(ROOT, f);
  if (!existsSync(envPath)) continue;
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

const URL_ = GIVEN || process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
const SOURCE = GIVEN ? '실행할 때 준 값' : '.env.deploy';

/* ---------------------------------------------------------------------------
   운영을 치려면 그렇다고 말해야 한다 (2026-09-01)

   인자 없이 부르면 .env.deploy 로 갔다. 그러니까 `npm run deploy:db` 한 줄이
   조용히 운영 DB 를 고쳤다.

   실제로 그것 때문에 화면이 죽었다. 이관 하나를 만들고 무심코 그 명령을
   돌려 운영에 그것만 올라갔고, 다음 이관은 로컬에만 넣은 채 코드를 배포했다.
   운영에는 없는 표를 화면이 찾았다 (사용자 발견).

   되돌릴 수 없는 조작 앞에서는 기본값이 안전한 쪽이어야 한다. 이제 운영은
   --prod 를 붙여야 간다. 빠뜨리면 아무 일도 일어나지 않고, 그래서 빠뜨린 것을
   그 자리에서 안다.

   이것은 §10 이 금지하는 예외 플래그가 아니다. 무엇을 건너뛰는 것이 아니라
   어디를 가리키는지 밝히는 것이다.
--------------------------------------------------------------------------- */
const PROD = process.argv.includes('--prod');
/* 계획만 본다. 접속해서 읽기만 하고 아무것도 쓰지 않는다 */
const PLAN = process.argv.includes('--plan');
/* 이력 표가 없는 DB 를 처음 맞출 때만 쓴다. 값은 이관 번호 네 자리 */
const BASELINE = (process.argv.find((a) => a.startsWith('--baseline=')) ?? '').slice('--baseline='.length) || null;
if (BASELINE && !/^\d{4}$/.test(BASELINE)) {
  console.error(`--baseline 은 이관 번호 네 자리입니다 (예: --baseline=0208). 받은 값: ${BASELINE}`);
  process.exit(2);
}
const remote = !!URL_ && !/localhost|127\.0\.0\.1/.test(URL_);

if (remote && !PROD) {
  console.error('이 접속 정보는 운영을 가리킵니다.');
  console.error(`  ${URL_.replace(/\/\/[^@]*@/, '//***@')}`);
  console.error('');
  console.error('운영 DB 에 이관을 올리려면 그렇다고 적어야 합니다:');
  console.error('  npm run deploy:db -- --prod');
  console.error('');
  console.error('로컬에 올리려는 것이었다면:');
  console.error('  node --env-file=.env.local scripts/deploy-db.mjs');
  process.exit(2);
}
if (!URL_) {
  console.error(
    'DATABASE_URL이 없다.\n' +
    '  .env.deploy 에 넣고 다시 실행할 것.\n' +
    '  Supabase 대시보드 → Connect → Session pooler(포트 5432) URI를 쓴다.',
  );
  process.exit(2);
}

const client = new pg.Client({ connectionString: URL_, ssl: pgSsl(URL_, ROOT) });

const mask = URL_.replace(/\/\/[^@]*@/, '//***@');
console.log(`대상 : ${mask}`);
/* 어디에 올리는지를 근거와 함께 말한다. 잘못 짚으면 되돌릴 수 없다 */
console.log(`근거 : ${SOURCE}`);

await client.connect();

const info = await client.query(
  `select version() as v, current_user as u, current_database() as d,
          to_char(timezone('Asia/Seoul', now()), 'YYYY-MM-DD HH24:MI:SS') as t`,
);
console.log(`엔진 : ${info.rows[0].v.split(' on ')[0]}`);
console.log(`접속 : ${info.rows[0].u} @ ${info.rows[0].d}`);
console.log(`시각 : ${info.rows[0].t} (Asia/Seoul)\n`);

/* --- 이관 계정 ----------------------------------------------------------------
 *
 * 이관이 기준정보를 고치면 감사추적에 남는데, 그 줄에 행위자가 비어 있었다.
 * 운영 DB 를 확인해 보니 dmr_operation 수정 12건과 device_master 수정 3건이
 * 누가 했는지 알 수 없는 채로 있었다 (감사 지적 7). 제품표준서 구조가 그렇게
 * 바뀌어 있으면 조사에서 답할 말이 없다.
 *
 * 사람이 아니라 이관이 한 일이라는 것을 남긴다. 실제 사람의 계정을 빌리면
 * 그 사람이 한 일로 읽히므로 그것이 더 나쁘다. 로그인할 수 없는 계정이라
 * 이 이름으로 화면에 들어올 수는 없다.
 */
const MIGRATOR = process.env.MIGRATOR_LOGIN_CODE || '000001';
if (!PLAN) try {
  const has = await client.query(
    `select 1 from information_schema.tables
      where table_schema = 'public' and table_name = 'app_user'`);
  if (has.rowCount) {
    const m = await client.query(
      `insert into app_user (login_code, full_name, pin_hash, can_login)
       values ($1, '스키마 이관', null, false)
       on conflict (login_code) do update set full_name = excluded.full_name
       returning id`, [MIGRATOR]);
    await client.query(`select set_config('app.user_id', $1, false)`, [m.rows[0].id]);
    console.log(`행위자 : 스키마 이관 (${MIGRATOR})\n`);
  }
} catch (e) {
  /* 첫 배포에는 표가 아직 없다. 이관을 세우는 것이 먼저다 */
  console.log(`행위자 : 아직 없음 (${e.code ?? ''})\n`);
}

// --- 마이그레이션 -------------------------------------------------------------
/*
 * 올린 것은 다시 돌리지 않는다 (사용자 2026-12-07 «응 고쳐줘»).
 *
 * 전에는 0001 부터 전부 다시 돌렸다. 이관이 모두 멱등하다는 전제였는데 그
 * 전제가 깨졌다 - 0179 를 다시 돌리면 운영에서 멈추고, 그 앞까지 다시 돈
 * 옛 이관이 뒤에서 고친 함수 · 뷰를 옛 정의로 덮었다 (2026-11-30). 그 뒤로
 * 운영은 한 파일씩 손으로 올렸고 이 명령은 쓸 수 없었다.
 *
 * 이제 올린 파일은 schema_migration 에 이름과 해시로 남고, 그 표에 없는 파일만
 * 순서대로 올린다. 파일 하나가 한 트랜잭션이다 - 실패하면 그 파일은 하나도 안
 * 들어가고 이력에도 안 남으며, 거기서 멈춘다.
 *
 * 이미 올린 파일의 내용이 바뀌었으면(해시가 다르면) 알린다. 다시 돌리지는
 * 않는다 - 바뀐 것을 운영에 넣으려면 새 번호의 이관으로 쓴다.
 */
const sha = (text) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
const mdir = path.join(ROOT, 'db', 'migrations');
const files = readdirSync(mdir).filter((f) => f.endsWith('.sql')).sort()
  .map((name) => {
    const text = readFileSync(path.join(mdir, name), 'utf8');
    return { name, text, hash: sha(text) };
  });

const exists = async (table) => (await client.query(
  `select 1 from information_schema.tables where table_schema = 'public' and table_name = $1`,
  [table])).rowCount > 0;

const hasLedger = await exists('schema_migration');
const hasSchema = await exists('app_user');

async function makeLedger() {
  await client.query(`
    create table if not exists schema_migration (
      name        text primary key,
      sha256      text        not null,
      applied_at  timestamptz not null default now(),
      -- 'APPLY' 이 명령이 돌렸다 · 'BASELINE' 이력 표 이전에 이미 올라가 있던 것으로 적었다
      how         text        not null check (how in ('APPLY', 'BASELINE'))
    )`);
  /* 앱이 만질 표가 아니다. 이관 계정(소유자)만 쓴다 */
  await client.query(`revoke all on schema_migration from public`);
  for (const r of ['app_role', 'app_readonly']) {
    const has = await client.query(`select 1 from pg_roles where rolname = $1`, [r]);
    if (has.rowCount) await client.query(`revoke all on schema_migration from ${r}`);
  }
}

/* --- 이력 표가 없는 DB --- */
if (!hasLedger) {
  if (hasSchema && !BASELINE) {
    console.error('이 DB 에는 스키마가 있는데 이관 이력 표(schema_migration)가 없습니다.');
    console.error('어디까지 올라가 있는지 모르는 채로 돌리면 옛 이관이 다시 돌아 새 정의를 덮습니다.');
    console.error('');
    console.error('어디까지 올라가 있는지 확인한 뒤, 그 번호로 한 번만 적어 두십시오:');
    console.error('  npm run deploy:db -- --prod --baseline=0208');
    await client.end();
    process.exit(1);
  }
  if (!hasSchema && BASELINE) {
    console.error('빈 DB 입니다. --baseline 없이 돌리면 처음부터 올립니다.');
    await client.end();
    process.exit(1);
  }
}
if (hasLedger && BASELINE) {
  console.error('이관 이력 표가 이미 있습니다. --baseline 은 처음 한 번만 씁니다.');
  await client.end();
  process.exit(1);
}

if (BASELINE) {
  const upto = files.filter((f) => f.name.slice(0, 4) <= BASELINE);
  if (!upto.length || upto[upto.length - 1].name.slice(0, 4) !== BASELINE) {
    console.error(`이관 ${BASELINE} 파일이 없습니다.`);
    await client.end();
    process.exit(1);
  }
  console.log(`이력 표를 만들고 ${upto[0].name} ~ ${upto[upto.length - 1].name} (${upto.length}개)를 «이미 올라감» 으로 적습니다.`);
  if (PLAN) {
    console.log('(계획만 - 아무것도 바꾸지 않았습니다)');
    await client.end();
    process.exit(0);
  }
  await client.query('begin');
  try {
    await makeLedger();
    for (const f of upto) {
      await client.query(
        `insert into schema_migration (name, sha256, how) values ($1, $2, 'BASELINE')`,
        [f.name, f.hash]);
    }
    await client.query('commit');
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    console.error(`  실패  이력 표 적기\n        ${e.message}`);
    await client.end();
    process.exit(1);
  }
  console.log('  적음\n');
}

const done = new Map();
if (hasLedger || BASELINE) {
  for (const r of (await client.query(`select name, sha256 from schema_migration`)).rows) {
    done.set(r.name, r.sha256);
  }
}

const changed = files.filter((f) => done.has(f.name) && done.get(f.name) !== f.hash);
const gone = [...done.keys()].filter((n) => !files.some((f) => f.name === n));
const pending = files.filter((f) => !done.has(f.name));

if (changed.length) {
  console.log(`  ⚠ 올린 뒤 내용이 바뀐 이관 ${changed.length}개 - 다시 돌리지 않습니다. 운영에 넣으려면 새 번호로 쓰십시오.`);
  for (const f of changed) console.log(`      ${f.name}`);
}
if (gone.length) {
  console.log(`  ⚠ 이력에는 있는데 파일이 없는 이관 ${gone.length}개`);
  for (const n of gone) console.log(`      ${n}`);
}

console.log(`올린 이관 ${done.size}개 · 새로 올릴 이관 ${pending.length}개`);
for (const f of pending) console.log(`  예정  ${f.name}`);

if (PLAN) {
  console.log('\n(계획만 - 아무것도 바꾸지 않았습니다)');
  await client.end();
  process.exit(0);
}

if (!hasLedger && !BASELINE) await makeLedger();   // 빈 DB - 처음부터 올린다

for (const f of pending) {
  await client.query('begin');
  try {
    await client.query(f.text);
    await client.query(
      `insert into schema_migration (name, sha256, how) values ($1, $2, 'APPLY')`,
      [f.name, f.hash]);
    await client.query('commit');
    console.log(`  적용  ${f.name}`);
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    console.error(`  실패  ${f.name}\n        ${e.message}`);
    console.error('        이 파일은 하나도 들어가지 않았습니다. 뒤의 파일도 올리지 않았습니다.');
    await client.end();
    process.exit(1);
  }
}

// --- 확인 ---------------------------------------------------------------------
const check = await client.query(`
  select
    (select count(*)::int from pg_tables where schemaname = 'public'
      and tablename in ('app_user','user_role','audit_log','numbering_rule','numbering_counter')) as tables,
    (select count(*)::int from pg_roles where rolname = 'app_role')                                as app_role,
    (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in ('next_number','preview_number','render_number','trg_audit','has_role','current_user_id')) as funcs,
    (select count(*)::int from information_schema.role_table_grants
      where table_schema = 'public' and grantee in ('anon','authenticated','service_role'))         as api_grants,
    (select count(*)::int from app_user)                                                            as users
`);
const c = check.rows[0];
console.log(`\n  표 ${c.tables}/5 · app_role ${c.app_role ? '있음' : '없음'} · 함수 ${c.funcs}/6`);
console.log(`  API 역할(anon 등) 권한 ${c.api_grants}건 ${c.api_grants === 0 ? '노출 없음' : '⚠ 남아 있음'}`);

if (c.tables !== 5 || !c.app_role || c.funcs < 6) {
  console.error('\n스키마가 온전하지 않다. 위 오류를 확인할 것.');
  await client.end();
  process.exit(1);
}

// --- 응용 경로 확인 -------------------------------------------------------------
// lib/db.ts 는 모든 질의를 `set local role app_role` 아래에서 돌린다.
// 이 계정이 app_role 멤버가 아니면 앱의 첫 질의부터 42501로 막힌다.
// 스키마만 확인하면 놓치는 지점이라 실제 경로를 그대로 밟아 본다.
try {
  await client.query('begin');
  await client.query('set local role app_role');
  await client.query(`select set_config('app.user_id', '', true)`);
  await client.query('select 1 from app_user limit 1');
  await client.query('commit');
  console.log('  응용 경로(set local role app_role) 정상');
} catch (e) {
  await client.query('rollback').catch(() => undefined);
  console.error(`
응용 경로 실패: ${e.code} ${e.message}`);
  console.error('  접속 계정이 app_role 멤버가 아니다. 0001_app_role.sql 의 GRANT를 확인할 것.');
  await client.end();
  process.exit(1);
}

// --- 초기 관리자 ---------------------------------------------------------------
if (c.users === 0) {
  // 사내 사번이 6자리다. 개발 계정으로 만든다 - 비밀번호 초기화가 개발 계정만
  // 할 수 있는 일이라, 첫 계정이 개발 계정이 아니면 아무도 초기화를 못 한다.
  const loginCode = process.env.SEED_LOGIN_CODE || '000000';
  const pin = String(randomInt(100000, 1000000));
  const id = (
    await client.query(
      `insert into app_user (login_code, full_name, pin_hash, is_developer)
       values ($1,$2,$3,true) returning id`,
      [loginCode, process.env.SEED_FULL_NAME || '개발 계정', await hashPin(pin)],
    )
  ).rows[0].id;
  await client.query(`insert into user_role (user_id, role) values ($1,'SYS_ADMIN')`, [id]);

  console.log('\n  ──────────────────────────────────────────');
  console.log(`   개발 계정  로그인 ${loginCode} / 비밀번호 ${pin}`);
  console.log('   이 값은 저장되지 않는다. 지금 적어 두고');
  console.log('   로그인 후 사용자 화면에서 즉시 변경할 것.');
  console.log('  ──────────────────────────────────────────');
  /*
   * 이 계정은 개발 계정이다. 그래야 비밀번호 초기화가 가능하다. 다만 개발
   * 계정 표시는 끌 수 없으므로 (0052), 실무에 들어가기 전에 운영용 관리자를
   * 따로 세워야 한다. 여기서 말해 두지 않으면 IQ-19 에서 처음 알게 된다.
   */
  console.log('   * 이 계정은 개발 계정이다. 표시는 끌 수 없다.');
  console.log('     실무 착수 전에 운영용 시스템관리자를 따로 만들고,');
  console.log('     기준정보는 그 계정으로 등록할 것.');
} else {
  console.log(`  계정 ${c.users}건 - 초기 관리자 생성을 건너뛴다.`);
}

console.log('\n완료. 다음은 채번 규칙 등록이다 (현황 화면이 미등록 대상을 알려준다).');
await client.end();
