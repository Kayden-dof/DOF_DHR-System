import { unstable_rethrow } from 'next/navigation';
import { Pool, types, type PoolClient } from 'pg';
import { isReadOnly, type RoleCode } from './roles';
import { pgSsl } from './pgssl';
import { FIELD_LABEL, TABLE_LABEL, valueLabel } from './forms';

/* ---------------------------------------------------------------------------
   DB 접근 계층

   원칙 두 가지.

   1) 응용은 반드시 app_role 권한으로 질의한다.
      소유자 권한으로 붙으면 S03의 REVOKE가 통째로 무의미해진다.
      트랜잭션마다 `set local role app_role`을 걸어 구조적으로 강제한다.
      이 모듈을 거치지 않는 질의 경로를 만들지 말 것.

   2) 규칙 판정을 여기서 다시 하지 않는다.
      차단은 DB 계층에 있고(S01~S05, 채번 불변식), 응용은 예외를 받아 그대로
      보여준다. 응용에서 한 번 더 막으면 두 곳이 어긋나는 순간 검증이 깨진다.
--------------------------------------------------------------------------- */

/* ---------------------------------------------------------------------------
   날짜는 글자로 받는다

   node-postgres 는 date 열(OID 1082)을 기본으로 JS Date 로 바꿔 준다. 그 Date
   는 자정 기준이라 표시하는 자리의 시간대에 따라 하루가 밀린다 - §10 이
   `toISOString()` 을 금지하는 것과 같은 함정이고, 이 시스템에서 하루가 밀리면
   유효기한과 승인 만료가 밀린다.

   그리고 이 앱의 날짜는 처음부터 끝까지 'YYYY-MM-DD' 글자다. lib/kst.ts 가
   글자끼리 견주고, 화면이 글자를 자르고, 인쇄가 글자를 찍는다. 그 사이에
   Date 하나가 섞이면 그 자리에서 던진다.

   실제로 그렇게 났다 (2026-09-01) - 공급자 화면이 `select s.*` 로 받은
   approved_until 이 Date 였고, isPastKST 가 .slice 를 부르다 하이드레이션이
   통째로 죽었다. 로컬 시연 자료는 그 열이 전부 비어 있어 드러나지 않았다.

   화면마다 to_char 를 부르는 것으로는 못 닫는다 - 한 곳만 빠뜨리면 그 화면이
   죽고, `select *` 은 새 열이 늘 때마다 다시 열린다. 들어오는 자리에서 닫는다.

   timestamptz(1184) 는 건드리지 않는다. 그건 시각이고 Date 가 맞다.
--------------------------------------------------------------------------- */
types.setTypeParser(1082, (v) => v);          // date
types.setTypeParser(1083, (v) => v);          // time
types.setTypeParser(1266, (v) => v);          // timetz

declare global {
  // eslint-disable-next-line no-var
  var __dhrPool: Pool | undefined;
}

function pool(): Pool {
  if (!globalThis.__dhrPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL이 설정되지 않았습니다');
    }
    globalThis.__dhrPool = new Pool({
      connectionString,
      max: Number(process.env.PGPOOL_MAX ?? 4),
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 15_000,
      // 원격은 인증서를 검증한다. Supabase 자체 CA는 db/supabase-ca.crt로 준다.
      // 검증을 끄려면 PGSSL_NO_VERIFY=1을 명시적으로 세워야 한다.
      ssl: pgSsl(connectionString),
    });
  }
  return globalThis.__dhrPool;
}

/**
 * 역할을 걸지 않은 날 연결.
 *
 * 백업은 전 표를 한 트랜잭션에서 읽으므로 withActor 의 트랜잭션 안에 들어갈
 * 수 없다 (스스로 begin 을 건다). 그래서 클라이언트만 빌려 준다.
 *
 * **이 문으로 들어오는 것은 스스로 역할을 정해야 한다.** 정하지 않으면 소유자
 * (postgres) 로 돈다 - 이 앱의 접속이 원래 소유자이고, 매 트랜잭션의
 * `set local role` 이 그것을 묶는 유일한 줄이기 때문이다.
 *
 * 부르는 자리를 늘리지 않는다. 지금은 백업과 복구 둘뿐이고, 둘 다 그 자리에서
 * 왜 소유자여야 하는지 적어 두었다.
 */
export async function rawClient() {
  return pool().connect();
}

export interface Db {
  rows<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  val<T = unknown>(sql: string, params?: unknown[]): Promise<T | undefined>;
}

/*
 * 숫자가 아닌 숫자(NaN · Infinity)는 DB 에 보내지 않는다 (전수 감사 F-06).
 *
 * 화면 칸은 Number(form.get(...)) 로 읽는 곳이 마흔 곳 가까이다. «abc» 는 NaN, «1e999» 는 Infinity 가 되고,
 * numeric 칸은 둘 다 받아 «0 보다 커야» 같은 CHECK 도 지나간다(NaN 은 어떤 수보다 크다). 칸마다 고치면 새로 만든
 * 칸에서 또 빠진다 - DB 로 가는 이 한 자리에서 막는다. 배열 값(ids · qtys)은 한 겹 안까지 본다.
 * 화면에는 raise exception 과 같은 길(P0001)로 문장이 그대로 나간다.
 */
function finiteParams(params: unknown[]): unknown[] {
  const bad = (v: unknown) => typeof v === 'number' && !Number.isFinite(v);
  for (const v of params) {
    if (bad(v) || (Array.isArray(v) && v.some(bad))) {
      throw Object.assign(new Error('숫자로 적어야 하는 칸에 숫자가 아닌 값이 있습니다. 숫자로 적으십시오'),
                          { code: 'P0001' });
    }
  }
  return params;
}

function wrap(client: PoolClient): Db {
  return {
    async rows(sql, params = []) {
      const r = await client.query(sql, finiteParams(params) as never[]);
      return r.rows;
    },
    async one(sql, params = []) {
      const r = await client.query(sql, finiteParams(params) as never[]);
      return r.rows[0];
    },
    async val(sql, params = []) {
      const r = await client.query(sql, finiteParams(params) as never[]);
      return r.rows[0] ? (Object.values(r.rows[0])[0] as never) : undefined;
    },
  };
}

/**
 * 한 요청의 DB 작업을 하나의 트랜잭션으로 묶는다.
 * actorId는 audit_log.actor_id로 남는다. null이면 "누가"가 비므로 로그인
 * 조회처럼 쓰기가 없는 경로에만 null을 넘길 것.
 */
export async function withActor<T>(
  actorId: string | null,
  fn: (db: Db) => Promise<T>,
  opts: { readOnly?: boolean; reason?: string } = {},
): Promise<T> {
  const client = await pool().connect();
  try {
    /*
     * 열람자 세션은 읽기 전용 역할로 돈다 (app_readonly · 0043).
     *
     * 화면 게이트에 넣지 않는 것만으로도 지금은 막힌다. 그런데 그건 내가
     * 게이트를 하나도 빠뜨리지 않는다는 데 기대는 방식이고, §1 이 그걸
     * 검증으로 치지 않는다고 못 박고 있다. 응용에 구멍이 생겨도 쓰기는
     * DB 에서 거부되어야 한다.
     *
     * begin 과 역할을 한 번에 보낸다 (최적화 2026-11-25). 값이 없는 고정 문장이라
     * 단순 질의 하나에 둘을 실을 수 있다. 전에는 문장마다 풀러를 한 번씩 오갔다.
     */
    await client.query(opts.readOnly ? 'begin; set local role app_readonly'
                                     : 'begin; set local role app_role');
    /*
     * 트랜잭션 로컬(3번째 인자 true)로 세팅한다. 커넥션 풀러가 세션을
     * 재사용하므로 세션 GUC로 두면 다음 요청의 감사기록에 남의 id가 찍힌다.
     *
     * app.change_reason - 왜 바꿨는가. 주면 감사추적에 남고 (0061), 주지 않으면
     * 비어 있다. 트랜잭션 로컬이라 다음 요청으로 새지 않는다.
     *
     * 값은 자리표($n)로 넘기고, 둘을 한 select 에 묶어 한 번만 오간다.
     */
    await client.query('select set_config($1, $2, true), set_config($3, $4, true)',
                       ['app.user_id', actorId ?? '', 'app.change_reason', opts.reason ?? '']);
    const out = await fn(wrap(client));
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/* ---------------------------------------------------------------------------
   로그인한 사람으로 질의한다

   withActor 를 직접 부르면 역할을 고르는 판단이 화면마다 흩어진다. 한 군데서
   정한다 - 순수 열람자면 읽기 전용, 그 밖에는 응용 역할.

   열람자에 다른 역할이 함께 붙어 있으면 그쪽 권한으로 돈다. 섞인 계정을 읽기
   전용으로 묶으면 그 사람이 원래 하던 일을 못 하게 된다.
--------------------------------------------------------------------------- */
export async function withUser<T>(
  user: { id: string; roles: RoleCode[] },
  fn: (db: Db) => Promise<T>,
): Promise<T> {
  return withActor(user.id, fn, { readOnly: isReadOnly(user.roles) });
}

/* ---------------------------------------------------------------------------
   예외 해석

   DB가 한글로 던지는 메시지(S03, 채번 불변식, 개발계정 QP 금지 …)는 사람이
   읽으라고 쓴 문장이므로 그대로 올린다. 제약 위반은 SQLSTATE로 분간해
   어느 항목이 문제인지만 붙여 준다.
--------------------------------------------------------------------------- */

interface PgError {
  code?: string;
  message?: string;
  detail?: string;
  column?: string;
  constraint?: string;
  table?: string;
}

const CONSTRAINT_LABEL: Record<string, string> = {
  app_user_login_code_key: '이미 쓰이고 있는 사번입니다',
  numbering_rule_active_uniq:
    '같은 대상·품목에 활성 규칙이 이미 있습니다. 기존 규칙을 내린 뒤 등록하십시오',
  numbering_rule_seq_width_check: '순번 자릿수는 1~10 사이여야 합니다',
  user_role_pkey: '이미 부여된 역할입니다',
  /* 잠금 시간은 정해 둔 값만 (0157 · lib/idle-lock.ts) */
  app_user_idle_lock_desk_min_check: '관리 화면 잠금 시간은 정해 둔 값 가운데에서 고릅니다',
  app_user_idle_lock_pad_min_check: '현장 화면 잠금 시간은 30분까지, 정해 둔 값 가운데에서 고릅니다',
  /* 수주 (0159) */
  sales_order_live_uk: '이 거래처에 같은 고객 발주번호의 주문이 이미 있습니다',
  sales_order_line_live_uk: '한 주문서에 같은 형명은 한 줄만 적습니다 (취소한 줄은 세지 않습니다)',
  sales_order_line_qty_check: '주문 수량은 1 이상이어야 합니다',
  customer_biz_no_uk: '같은 사업자등록번호의 거래처가 이미 있습니다',
  /* 두 번 누른 시작 (0221) */
  process_record_open_uk: '이 공정을 이미 시작했습니다. 열린 기록에 이어 적으십시오.',
};

const COLUMN_LABEL: Record<string, string> = {
  login_code: '사번',
  full_name: '이름',
  pattern: '패턴',
  effective_from: '시행일',
  target: '채번 대상',
  seq_width: '순번 자릿수',
};

export function dbMessage(e: unknown): string {
  /*
   * Next 의 내부 제어 흐름을 먼저 돌려보낸다.
   *
   * redirect() 와 notFound() 는 값을 돌려주지 않고 예외를 던져서 흐름을
   * 끊는다. 그런데 서버 액션 대부분이 requireUser() 를 try 안에서 부르고
   * catch 에서 이 함수를 쓰므로, 세션이 끊긴 뒤 단추를 누르면 로그인 화면으로
   * 가는 대신 현장 패드에 "NEXT_REDIRECT" 라는 영문이 뜨고 갇혔다
   * (3차 검수 결함 4).
   *
   * unstable_rethrow 는 그 목적으로 Next 가 내놓은 함수다. Next 의 오류면
   * 다시 던지고, 아니면 아무것도 하지 않는다. 오류를 다루기 전에 부른다.
   *
   * 여기 한 곳에 두면 액션마다 기억할 필요가 없다. 액션은 마흔 개가 넘고,
   * 새로 만들 때 빠뜨리는 쪽이 늘 이긴다.
   */
  unstable_rethrow(e);

  const err = e as PgError;
  const code = err?.code;

  if (code === 'P0001') {
    // raise exception. 사양이 정한 문장이다. 머리의 규정 번호(«S04: ») 만 뗀다 (전수 감사 U-02)
    return plain(err.message) || '규칙에 의해 거부되었습니다';
  }
  if (code === '42501') {
    /* 뒤에 붙던 영문 DB 문구(permission denied for table …)는 화면에 내지 않는다 (전수 감사 U-02) */
    return '권한이 없어 거부되었습니다';
  }
  if (code === '23505') {
    return CONSTRAINT_LABEL[err.constraint ?? ''] ?? duplicate(err);
  }
  if (code === '23502') {
    const col = COLUMN_LABEL[err.column ?? ''] ?? err.column ?? '필수 항목';
    return `${col}은(는) 비워 둘 수 없습니다`;
  }
  if (code === '23503') {
    return '참조하는 대상이 존재하지 않습니다';
  }
  if (code === '23514') {
    /* 트리거가 검사 위반 갈래로 낸 사양 문장(제약 이름 없음, «S02: …»)은 그대로 보인다.
       표의 검사가 막던 자리를 트리거로 옮긴 곳이다 (0144 · 0198 성적서 없는 입고) */
    if (!err.constraint && err.message && /^S\d{2}:/.test(err.message)) return plain(err.message);
    return CONSTRAINT_LABEL[err.constraint ?? ''] ?? '허용 범위를 벗어난 값입니다';
  }
  if (code === '22P02') {
    return '값의 형식이 올바르지 않습니다';
  }
  if (code === '22003') return '숫자가 너무 큽니다';
  if (code === '22007' || code === '22008') return '날짜 · 시각의 형식이 올바르지 않습니다';
  if (code === '40001' || code === '40P01') return '다른 저장과 겹쳤습니다. 한 번 더 누르십시오.';
  if (code === '57014') return '시간이 오래 걸려 멈췄습니다. 한 번 더 누르십시오.';
  /*
   * 한글 문장(응용이 던진 Error · 트리거가 낸 그 밖의 문장)은 그대로, 영문 DB · 연결 문구는 화면에 내지 않고
   * 한글 한 줄과 오류 코드로 (전수 감사 U-02). 원문은 서버 기록에 남긴다.
   */
  const msg = plain(err?.message);
  if (msg && /[가-힣]/.test(msg)) return msg;
  console.error('dbMessage', code ?? '-', err?.message);
  return code ? `처리하지 못했습니다 (오류 코드 ${code})` : '처리하지 못했습니다. 잠시 뒤 한 번 더 누르십시오.';
}

/*
 * 겹친 값은 어느 칸의 무슨 값인지까지 말한다 (사용자 2026-12-23 · 전체 UX 점검 5). «이미 등록된 값입니다» 만으로는
 * 칸이 여럿인 폼에서 무엇을 고쳐야 하는지 알 수 없었다. 칸과 값은 DB 가 detail 에 적어 준다
 * («Key (po_no)=(PO-261125-01) already exists.»). 번호로 된 이음 열(…_id)은 사람이 읽을 값이 아니라 뺀다.
 */
export function duplicate(err: { detail?: string; table?: string }): string {
  const m = /^Key \((.+)\)=\((.*)\) already exists/.exec(err.detail ?? '');
  if (!m) return '이미 등록된 값입니다';
  const cols = m[1].split(', ').map((c) => c.replace(/^(?:lower|upper|btrim)\((\w+)(?:::text)?\)$/, '$1'));
  const vals = m[2].split(', ');
  if (cols.length !== vals.length) return '이미 등록된 값입니다';
  const seen = cols.map((c, i) => ({ c, v: vals[i] }))
    .filter(({ c, v }) => FIELD_LABEL[c] && !/_id$|^id$/.test(c) && v && v !== 'null' && !/^[tf]$/.test(v));
  if (!seen.length) return '이미 등록된 값입니다';
  const of = err.table && TABLE_LABEL[err.table] ? `${TABLE_LABEL[err.table]} ` : '';
  const name = ({ c }: { c: string }) => {
    const label = FIELD_LABEL[c];
    /* «코드» · «이름» 처럼 어느 것의 칸인지 모르는 이름에만 표 이름을 앞에 붙인다 */
    return /^(code|name|seq|revision|label|title|status|kind|type)$/.test(c) ? `${of}${label}` : label;
  };
  return `이미 있는 ${seen.map(name).join(' · ')}입니다 (${seen.map((x) =>
    valueLabel(err.table ?? '', x.c, x.v) ?? x.v).join(' · ')})`;
}

/** 사양 문장 머리의 규정 번호 «S04: » 를 뗀다. 번호는 감사추적 · DB 문장에 남는다 */
function plain(m: string | undefined): string {
  return (m ?? '').replace(/^S\d{2}:\s*/, '').trim();
}

/** 서버 액션의 공통 반환 형태. */
export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

export async function action(fn: () => Promise<string | void>): Promise<ActionResult> {
  try {
    const message = await fn();
    return { ok: true, message: message ?? undefined };
  } catch (e) {
    return { ok: false, error: dbMessage(e) };
  }
}
