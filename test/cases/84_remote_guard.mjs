// =============================================================================
// 84_remote_guard.mjs - 시험 실행기는 이 컴퓨터 밖의 DB 에 묻지 않고 붙지 않는다 (전수 감사 C-10)
// 근거: 2026-11-30 운영 .env.deploy 를 읽은 셸에서 npm test 가 운영에 이관 0001~0178 을 다시 올렸다.
//       실행기(run · mutation · concurrency)는 원격 주소면 OQ_REMOTE 에 같은 호스트가 있을 때만 연다.
// =============================================================================

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostOf, isLocalHost } from '../remote-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FAKE = 'postgres://u:p@db.example.invalid:5432/x';

function launch(script, extra = {}) {
  const env = { ...process.env, DATABASE_URL: FAKE, ...extra };
  delete env.MIGRATION_DATABASE_URL;
  if (!('OQ_REMOTE' in extra)) delete env.OQ_REMOTE;
  return spawnSync(process.execPath, [path.join(ROOT, 'test', script)],
    { cwd: ROOT, env, encoding: 'utf8', timeout: 30_000 });
}

export default [

{
  id: 'GUARD-01', expect: '통과',
  name: '주소 가르기 - localhost · 127.0.0.1 · ::1 · *.localhost 만 이 컴퓨터, 읽을 수 없는 주소는 원격',
  async run(t) {
    t.ok(isLocalHost(hostOf('postgres://postgres:postgres@localhost:54330/dhr')), 'localhost');
    t.ok(isLocalHost(hostOf('postgres://a:b@127.0.0.1:5432/x')), '127.0.0.1');
    t.ok(isLocalHost(hostOf('postgres://a:b@[::1]:5432/x')), '::1');
    t.ok(isLocalHost(hostOf('postgres://a:b@db.localhost:5432/x')), '*.localhost');
    t.ok(!isLocalHost(hostOf('postgres://a:b@aws-0-ap.pooler.supabase.com:6543/postgres')), '원격 풀러는 이 컴퓨터가 아니다');
    t.ok(!isLocalHost(hostOf('postgres://a:b@localhost.evil.com:5432/x')), 'localhost 로 시작하는 남의 이름은 원격');
    t.ok(!isLocalHost(hostOf('이건 주소가 아님')), '읽을 수 없는 주소는 원격으로 본다');
  },
},

{
  id: 'GUARD-02', expect: '통과',
  name: '원격 주소면 run · mutation · concurrency 가 붙지 않고 2 로 끝나며 까닭을 말한다',
  async run(t) {
    for (const s of ['run.mjs', 'mutation.mjs', 'concurrency.mjs']) {
      const r = launch(s);
      t.ok(r.status === 2, `${s} 는 2 로 끝난다 (지금 ${r.status})`);
      t.ok(/붙지 않고 멈춥니다/.test(r.stderr ?? ''), `${s} 는 멈춘 까닭을 찍는다`);
    }
  },
},

{
  id: 'GUARD-03', expect: '통과',
  name: 'OQ_REMOTE 가 다른 호스트면 여전히 멈춘다 - 한 번 적어 둔 값이 다른 서버를 열지 않는다',
  async run(t) {
    const r = launch('run.mjs', { OQ_REMOTE: 'other.example.invalid' });
    t.ok(r.status === 2 && /붙지 않고 멈춥니다/.test(r.stderr ?? ''), '다른 호스트 이름으로는 지나가지 못한다');
  },
},

];
