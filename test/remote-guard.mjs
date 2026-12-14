// =============================================================================
// remote-guard.mjs - 시험 실행기가 원격 DB 에 붙기 전의 문 (전수 감사 C-10)
//
// 2026-11-30 운영 .env.deploy 를 읽은 셸에서 npm test 가 돌아, 시험 실행기가 묻지 않고
// 운영에 붙어 이관 0001~0178 을 다시 올렸다 (함수 · 뷰 7개와 최소 재고선 두 값이 옛 것으로).
// 그 뒤로 막는 것은 «다른 셸에서 돌린다» 는 사람 쪽 규칙뿐이었다. 이 문이 그것을 코드로 옮긴다.
//
//   이 컴퓨터(localhost · 127.0.0.1 · ::1 · *.localhost) 주소면 그대로 연다.
//   그 밖의 주소는 OQ_REMOTE 에 같은 호스트 이름을 적어야만 연다 (정본 OQ 를 실제 PG 에 돌릴 때).
//     OQ_REMOTE=db.example.com DATABASE_URL=postgres://...@db.example.com/... node test/run.mjs
// =============================================================================

const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** 주소의 호스트. 읽을 수 없으면 null (그것도 원격으로 본다). */
export function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

export function isLocalHost(host) {
  return !!host && (LOCAL.has(host) || host.endsWith('.localhost'));
}

/**
 * 원격 주소면 OQ_REMOTE 가 같은 호스트일 때만 지나간다. 아니면 까닭을 찍고 2 로 끝낸다.
 * 연결을 열기 전에 부른다.
 */
export function guardRemote(url, who) {
  const host = hostOf(url);
  if (isLocalHost(host)) return;
  const allow = (process.env.OQ_REMOTE ?? '').trim().toLowerCase();
  if (host && allow === host) return;
  console.error(
    `${who}: 이 컴퓨터 밖의 DB 로 보이는 주소입니다 (호스트 ${host ?? '읽을 수 없음'}). 붙지 않고 멈춥니다.\n` +
    '  운영 .env.deploy 를 읽은 셸이라면 DATABASE_URL 을 빼고 다시 돌리십시오:\n' +
    '    env -u DATABASE_URL -u MIGRATION_DATABASE_URL npm test\n' +
    '  정말 그 서버에 대고 돌려야 하면(정본 OQ) 같은 호스트 이름을 OQ_REMOTE 에 적습니다:\n' +
    `    OQ_REMOTE=${host ?? '<호스트>'} DATABASE_URL=... node test/run.mjs`);
  process.exit(2);
}
