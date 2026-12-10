import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/session';
import { withActor } from '@/lib/db';
import { ROLE_LABEL } from '@/lib/roles';
import { todayKST } from '@/lib/kst';
import { gateQuestion, normQ } from '@/lib/help/gate';
import { HELP_VOCAB } from '@/lib/help/vocab';
import { menuOf } from '@/lib/help/guide';
import { answerFromDb } from '@/lib/help/facts';
import { canOpen } from '@/lib/access';
import { askClaude, failMessage, helpReady, GUIDE_VER, HELP_MODEL, type AskResult } from '@/lib/help/ask';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/* ---------------------------------------------------------------------------
   사용안내 질문 받기 (사용자 2026-12-10)

   바깥 AI 를 부르는 것은 맨 마지막이다. 그 앞에서 돈이 들지 않는 순서로 걸러 낸다.

     0. DB 답      - «이번 달 몇 배치» 처럼 기간과 숫자를 물으면 DB 가 세어 바로 답한다
                      (lib/help/facts.ts · 사용자 12-10 «DB 먼저 확인해서 답을 하고 그다음
                      그 답이 아니라고 할때 AI 로»). «원하는 답이 아닙니다» 로 다시 물으면
                      (after_db) 건너뛰고, 그 DB 답을 앞선 말로 붙여 AI 에게 묻는다
     1. 거르기      - 프로그램과 무관한 질문 · 인사 · 글쓰기 부탁 (lib/help/gate.ts)
     2. 꺼져 있음   - 열쇠(ANTHROPIC_API_KEY)가 아직 없다
     3. 저장된 답   - 같은 화면 · 같은 역할 · 같은 지식 판에서 같은 질문에 답한 적이 있다.
                      30일 안의 것을 그대로 보여 준다. 앞선 대화가 붙은 질문은 문맥이
                      달라 다시 쓰지 않는다
     4. 하루 한도   - 바깥을 부른 횟수. 사람마다 30번, 전체 300번 (한국 날짜)
     5. 바깥 AI     - 답이 오는 대로 흘려보낸다

   무엇으로 끝났든 help_ask 에 한 줄 남긴다 (0214).

   화면은 결과를 둘로 받는다. JSON(걸렀다 · 저장된 답 · 한도 · 꺼짐 · 오류) 이거나,
   글자 흐름(x-help: stream) 이다.
--------------------------------------------------------------------------- */

const PER_USER_DAY = 30;
const ALL_DAY = 300;

type Outcome = 'ANSWERED' | 'CACHED' | 'BLOCKED' | 'LIMIT' | 'OFF' | 'REFUSED' | 'FAILED' | 'DB';

interface LogRow {
  path: string | null; seat: string; question: string; qNorm: string; outcome: Outcome;
  blockCode?: string | null; answer?: string | null; res?: AskResult | null; ms?: number | null;
  afterDb?: boolean;
}

async function note(userId: string, r: LogRow): Promise<void> {
  try {
    await withActor(userId, (db) => db.rows(
      `insert into help_ask (user_id, path, seat, question, q_norm, outcome, block_code, answer,
                             guide_ver, model, stop_reason, in_tokens, out_tokens, cache_read, cache_write, ms, after_db)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [userId, r.path, r.seat, r.question, r.qNorm, r.outcome, r.blockCode ?? null, r.answer ?? null,
       GUIDE_VER, r.res?.model ?? (r.outcome === 'FAILED' ? HELP_MODEL : null), r.res?.stopReason ?? null,
       r.res?.inTokens ?? null, r.res?.outTokens ?? null, r.res?.cacheRead ?? null, r.res?.cacheWrite ?? null,
       r.ms ?? null, r.afterDb ?? false]));
  } catch (e) {
    /* 기록을 못 남겨도 답은 준다. 서버 로그에만 남긴다 */
    console.warn('[help] 기록을 남기지 못했습니다', (e as Error).message);
  }
}

const json = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });

const str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '');

export async function POST(req: Request) {
  /* 다른 사이트에서 로그인 쿠키를 실어 보내는 것을 막는다 */
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(req.url).host) {
    return json({ kind: 'error', message: '이 자리에서만 물을 수 있습니다.' }, 403);
  }

  const user = await currentUser();
  if (!user || user.must_change_pin || user.pick) {
    return json({ kind: 'error', message: '다시 로그인해 주십시오.' }, 401);
  }

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* 빈 몸이면 아래에서 «질문을 적어 주십시오» */ }

  const question = str(body.q, 2000).trim();
  const rawPath = str(body.path, 300);
  const path = rawPath.startsWith('/') ? rawPath.split('?')[0] : null;
  const prev = (Array.isArray(body.prev) ? body.prev : [])
    .slice(-2)
    .map((p) => ({ q: str((p as Record<string, unknown>)?.q, 500), a: str((p as Record<string, unknown>)?.a, 2000) }))
    .filter((p) => p.q && p.a);

  const seatCodes = user.seat.length ? user.seat : user.roles;
  const seat = [...seatCodes].sort().join(',');
  const qNorm = normQ(question);
  /* «원하는 답이 아닙니다» 로 다시 묻는 것 - DB 답을 건너뛰고 저장된 답도 쓰지 않는다 */
  const afterDb = body.after_db === true;
  const base = { path, seat, question: question.slice(0, 500), qNorm, afterDb };

  /* 0. DB 답 - 값이 들지 않는다. 세다 실패하면 AI 로 넘긴다 */
  if (!afterDb) {
    const t0 = Date.now();
    const answer = await withActor(user.id, (db) =>
      answerFromDb(db, question, todayKST(), (p) => canOpen(p, seatCodes, user.screens)))
      .catch((e) => { console.warn('[help] DB 로 세지 못했습니다', (e as Error)?.message); return null; });
    if (answer) {
      await note(user.id, { ...base, outcome: 'DB', answer, ms: Date.now() - t0 });
      return json({ kind: 'db', answer });
    }
  }

  /* 1. 거르기 */
  const gate = gateQuestion(question, HELP_VOCAB);
  if (!gate.ok) {
    if (gate.code !== 'EMPTY') await note(user.id, { ...base, outcome: 'BLOCKED', blockCode: gate.code });
    return json({ kind: 'blocked', message: gate.message });
  }

  /* 2. 꺼져 있음 */
  if (!helpReady()) {
    await note(user.id, { ...base, outcome: 'OFF' });
    return json({ kind: 'off', message: '질문창이 아직 켜지지 않았습니다. 시스템관리자에게 알려 주십시오.' });
  }

  /* 3. 저장된 답 · 4. 하루 한도 - 한 번에 묻는다 */
  const look = await withActor(user.id, (db) => db.one<{ answer: string | null; mine: number; total: number }>(
    `select (select answer from help_ask
              where outcome = 'ANSWERED' and stop_reason = 'end_turn' and $5::boolean and not after_db
                and q_norm = $2 and path is not distinct from $3 and seat = $4 and guide_ver = $6
                and asked_at > now() - interval '30 days'
              order by asked_at desc limit 1) as answer,
            count(*) filter (where user_id = $1)::int as mine,
            count(*)::int as total
       from help_ask
      where day = (timezone('Asia/Seoul', now()))::date
        and outcome in ('ANSWERED', 'REFUSED', 'FAILED')`,
    [user.id, qNorm, path, seat, prev.length === 0 && !afterDb, GUIDE_VER]));

  if (look?.answer) {
    await note(user.id, { ...base, outcome: 'CACHED', answer: look.answer });
    return json({ kind: 'cached', answer: look.answer });
  }
  if ((look?.mine ?? 0) >= PER_USER_DAY) {
    await note(user.id, { ...base, outcome: 'LIMIT' });
    return json({ kind: 'limit', message: `오늘 물을 수 있는 ${PER_USER_DAY}번을 다 썼습니다. 내일 다시 물어 주십시오.` });
  }
  if ((look?.total ?? 0) >= ALL_DAY) {
    await note(user.id, { ...base, outcome: 'LIMIT' });
    return json({ kind: 'limit', message: '오늘 전체 질문 한도를 다 썼습니다. 내일 다시 물어 주십시오.' });
  }

  /* 5. 바깥 AI */
  const input = {
    question,
    path,
    menu: menuOf(path),
    roles: seatCodes.map((r) => ROLE_LABEL[r]).join(' · '),
    today: todayKST(),
    prev,
    afterDb,
  };

  const enc = new TextEncoder();
  const started = Date.now();
  const stream = new ReadableStream<Uint8Array>({
    async start(ctrl) {
      let sent = false;
      let res: AskResult | null = null;
      try {
        res = await askClaude(input, (t) => { sent = true; ctrl.enqueue(enc.encode(t)); });
      } catch (e) {
        console.warn('[help] 바깥 AI 호출 실패', (e as Error)?.message);
        ctrl.enqueue(enc.encode((sent ? '\n\n' : '') + failMessage(e)));
      }
      await note(user.id, {
        ...base,
        outcome: !res ? 'FAILED' : res.stopReason === 'refusal' ? 'REFUSED' : 'ANSWERED',
        answer: res?.text ?? null,
        res,
        ms: Date.now() - started,
      });
      ctrl.close();
    },
  });

  return new Response(stream, {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-help': 'stream' },
  });
}
