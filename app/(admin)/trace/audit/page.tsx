import Link from 'next/link';
import { requireUser, hasRole, blocksScreen } from '@/lib/session';
import { withUser } from '@/lib/db';
import Denied from '@/components/denied';
import { PageShell } from '@/components/shell';
import { SubNav } from '../../nav';
import { TRACE_NAV } from '../../sections';
import { tableLabel } from '@/lib/forms';
import AuditTable from '@/components/audit-table';
import { withRefs } from '@/lib/audit-refs';
import { type AuditEntry } from './entry';
import PurgeForm from './purge-form';

export const dynamic = 'force-dynamic';

/*
 * 탭 제목. 화면을 여럿 열어 견주는 일이 있으므로 (사용자 요청) 탭마다 다른
 * 이름이 붙어야 한다. 전부 "DOF DHR" 이면 탭을 여러 개 열어도 어느 것이
 * 무엇인지 알 수 없어 여는 의미가 없다.
 */
export const metadata = { title: '감사추적' };

const PER_PAGE = 50;

const ACTIONS = [
  { code: 'INSERT', label: '등록' },
  { code: 'UPDATE', label: '변경' },
  { code: 'DELETE', label: '삭제' },
  { code: 'PURGE', label: '비우기' },
];

/*
 * 거르는 조건은 건수와 목록이 같이 쓴다.
 *
 * 번호 찾기는 줄에 적힌 글자만 보지 않는다. 자재 투입 · 공정 기록 · 인쇄는 로트나 배치를 번호가 아니라
 * 이음(uuid)으로 가리키므로, 그 번호를 가진 것을 먼저 찾고 그것을 가리키는 줄까지 함께 낸다.
 * 비밀을 떼어 낸 뷰(v_audit_entry)만 뒤지므로 가린 값이 찾기로 새지 않는다.
 */
const FOUND = `with found as materialized (
  select id::text as id from work_order   where $6::text is not null and (lower(batch_no) = lower($6) or lower(wo_no) = lower($6))
  union select id::text from material_lot   where $6::text is not null and lower(lot_no) = lower($6)
  union select id::text from product_lot    where $6::text is not null and lower(lot_no) = lower($6)
  union select id::text from purchase_order where $6::text is not null and lower(po_no) = lower($6)
  union select id::text from equipment      where $6::text is not null and lower(code) = lower($6)
  union select id::text from item           where $6::text is not null and lower(code) = lower($6))`;
const WHERE = `($1::text is null or a.table_name = $1)
          and ($2::text is null or a.action = $2)
          and ($3::uuid is null or a.actor_id = $3)
          and ($4::date is null or a.acted_at >= ($4::date)::timestamp at time zone 'Asia/Seoul')
          and ($5::date is null or a.acted_at < ($5::date + 1)::timestamp at time zone 'Asia/Seoul')
          and ($6::text is null
               or position(lower($6) in lower(coalesce(a.label, '') || ' ' || coalesce(a.reason, '') || ' '
                    || coalesce(a.new_value::text, '') || ' ' || coalesce(a.old_value::text, ''))) > 0
               or a.record_id::text in (select id from found)
               or exists (select 1 from found f
                    where position(f.id in coalesce(a.new_value::text, '') || coalesce(a.old_value::text, '')) > 0))`;

type Search = Promise<{ table?: string; action?: string; actor?: string; page?: string; from?: string; to?: string; q?: string }>;

export default async function AuditPage({ searchParams }: { searchParams: Search }) {
  const user = await requireUser();
  if (blocksScreen(user, '/trace/audit')) {
    return <Denied what="감사추적 조회" need="시스템관리자 또는 생산관리자" />;
  }

  const sp = await searchParams;
  const table = sp.table || null;
  const action = sp.action || null;
  const actor = sp.actor || null;
  /* 기간과 번호 (사용자 2026-12-23 · 전체 UX 점검 7). 날짜 꼴이 아니면 없는 것으로 */
  const day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
  const from = day(sp.from);
  const to = day(sp.to);
  const q = sp.q?.trim().slice(0, 60) || null;
  const page = Math.max(1, Number(sp.page ?? 1) || 1);

  /*
   * 비우기 자리에 적을 사실 (UI/UX 검수 2026-11-11). 시스템관리자에게만 읽는다.
   * 읽지 못해도 화면은 그린다 - 그때는 건수가 '?' 로 나온다.
   */
  const purge = hasRole(user, 'SYS_ADMIN')
    ? await withUser(user, (db) => db.one<{
        audit: number; login: number; backupAt: string | null; backupDays: number | null;
      }>(
        `select (select count(*)::int from audit_log) as audit,
                (select count(*)::int from login_attempt) as login,
                (select to_char(timezone('Asia/Seoul', max(taken_at)), 'YYYY-MM-DD HH24:MI')
                   from backup_log) as "backupAt",
                (select (current_date - (timezone('Asia/Seoul', max(taken_at)))::date)
                   from backup_log) as "backupDays"`)).catch(() => null)
    : null;

  const data = await withUser(user, async (db) => ({
    total: await db.val<number>(
      `${FOUND} select count(*)::int from v_audit_entry a where ${WHERE}`,
      [table, action, actor, from, to, q],
    ),
    entries: await db.rows<AuditEntry>(
      /*
       * 대상 칸에 uuid 앞 8자리를 찍고 있었다. 034ace74 가 무엇인지 사람은 알
       * 수 없고, 감사추적은 사람이 읽으라고 있는 화면이다.
       *
       * 남겨 둔 값 안에 사람이 아는 번호가 이미 들어 있다. 로트번호 · 배치번호 ·
       * 품목 코드 · 이름. 그것을 꺼내 보여 주고, 없을 때만 uuid 로 떨어진다.
       * 변경 기록이면 바뀌기 전 값에도 같은 번호가 있으므로 양쪽을 본다.
       */
      /*
       * 비밀 컬럼은 서버에서 떼어 낸다.
       *
       * 가리는 코드가 entry.tsx 안에만 있었다. 그건 'use client' 파일이라
       * 서버가 값을 통째로 직렬화해 브라우저로 보낸 뒤 화면에서만 덮는
       * 구조였다. 페이지 소스에 원본이 그대로 있었고, 감사추적은 열람자에게도
       * 열려 있는 화면이다 (3차 검수 결함 2).
       *
       * 0060 이 트리거 쪽에서 아예 담지 않게 했으므로 앞으로 쌓이는 행에는
       * 값이 없다. 그 전에 쌓인 행은 audit_log 를 고칠 수 없어 그대로 있는데,
       * 여기서 떼어 내면 화면으로는 나가지 않는다.
       */
      /*
       * 사람이 아는 번호를 찾아내는 셈은 v_audit_entry 가 갖는다 (0077).
       * 여기와 현황 화면이 각자 찾으면 갈라진다 (§10). 비밀도 그 뷰에서
       * 이미 떼어 내므로 화면으로는 나가지 않는다.
       */
      `${FOUND}
       select id::text as id, table_name, record_id::text as record_id, action,
              acted_at, reason, actor_name, old_value, new_value, label
         from v_audit_entry a
        where ${WHERE}
        order by a.id desc   /* 번호로. 별칭 id(글자)로 정렬하면 999 가 1000 보다 앞선다 (감사 C-09) */
        limit $7 offset $8`,
      [table, action, actor, from, to, q, PER_PAGE, (page - 1) * PER_PAGE],
    ),
    tables: await db.rows<{ table_name: string }>(
      /*
       * 화면에는 한글 이름이 뜨는데 목록은 영문 순으로 늘어서 있었다. 자재
       * 로트가 '자'가 아니라 'm' 자리에 있으면 눈으로 찾지 못한다.
       * 정렬은 화면에서 한다 - 옮긴 말이 lib/forms.ts 에 있다.
       */
      `select distinct table_name from audit_log`,
    ),
    actors: await db.rows<{ id: string; full_name: string }>(
      `select distinct u.id, u.full_name
         from audit_log a join app_user u on u.id = a.actor_id
        order by u.full_name`,
    ),
  }));
  /* 다른 표를 가리키는 번호를 이름으로 (lib/audit-refs.ts) */
  const entries = await withRefs(user, data.entries);

  const total = data.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const qs = (over: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    const merged = { table, action, actor, from, to, q, page, ...over };
    for (const [k, v] of Object.entries(merged)) {
      if (v !== null && v !== undefined && v !== '' && !(k === 'page' && v === 1)) {
        p.set(k, String(v));
      }
    }
    const s = p.toString();
    return s ? `/trace/audit?${s}` : '/trace/audit';
  };

  return (
    <PageShell
      section="조회"
      title="감사추적"
      lede="등록 · 변경 · 삭제가 모두 이전 값과 함께 남습니다. 기록 한 줄을 고치거나 골라 지울 수는 없고, 시스템관리자만 전체를 한꺼번에 비울 수 있습니다."
      /*
       * 조회 구역의 하위 탭이다 (메뉴 위치 감사 2026-12-18). 설정 › 사람 아래 있을 때는 경영열람 레일에
       * 설정이 없어 열 권한이 있어도 들어갈 길이 없었다. 못 여는 탭은 SubNav 가 뺀다.
       */
      nav={<SubNav items={TRACE_NAV} />}
    >

      {/* ---------------------------------------------------------------------
          거르개

          표가 스물넷이라 조각으로 늘어놓으니 세 줄짜리 벽이 되고, 스물넷이 전부
          같은 무게라 눈이 걸릴 데가 없었다. 표는 고르는 것이지 훑는 것이 아니므로
          목록에서 고르게 한다. 자바스크립트 없이 폼 제출로 넘긴다.

          작업과 수행자는 서넛뿐이라 조각 그대로 둔다. 지금 무엇으로 걸러 보고
          있는지가 한눈에 보이는 편이 낫다.
      --------------------------------------------------------------------- */}
      <div className="card flex flex-wrap items-center gap-2 py-3">
        <form className="flex flex-wrap items-center gap-2">
          {action && <input type="hidden" name="action" value={action} />}
          {actor && <input type="hidden" name="actor" value={actor} />}
          <label htmlFor="tbl" className="text-xs font-semibold tracking-wide text-muted">
            표
          </label>
          <select id="tbl" name="table" defaultValue={table ?? ''}
                  className="input w-44">
            <option value="">전체</option>
            {[...data.tables].sort((a, b) =>
              tableLabel(a.table_name).localeCompare(tableLabel(b.table_name), 'ko')
            ).map((t) => (
              <option key={t.table_name} value={t.table_name}>
                {tableLabel(t.table_name)}
              </option>
            ))}
          </select>
          <label htmlFor="from" className="ml-2 text-xs font-semibold tracking-wide text-muted">기간</label>
          <input id="from" type="date" name="from" defaultValue={from ?? ''} aria-label="기간 시작" className="input tnum w-40" />
          <span aria-hidden className="text-faint">~</span>
          <input id="to" type="date" name="to" defaultValue={to ?? ''} aria-label="기간 끝" className="input tnum w-40" />
          <label htmlFor="q" className="ml-2 text-xs font-semibold tracking-wide text-muted">번호</label>
          <input id="q" type="search" name="q" defaultValue={q ?? ''} autoComplete="off"
                 placeholder="배치 · 로트 · 발주 · 설비" className="input w-52" />
          <button className="btn-primary">찾기</button>
          {(table || action || actor || from || to || q) && (
            <Link href="/trace/audit" className="qd-text-action">모두 풀기</Link>
          )}
        </form>
        <span className="h-0 w-full" />
        <Filters
          label="작업"
          current={action}
          all="전체"
          base={(v) => qs({ action: v, page: 1 })}
          options={ACTIONS.map((a) => ({ code: a.code, label: a.label }))}
        />
        {data.actors.length > 0 && (
          <>
            <span className="h-5 w-px bg-line" />
            <Filters
              label="수행자"
              current={actor}
              all="전체"
              base={(v) => qs({ actor: v, page: 1 })}
              options={data.actors.map((a) => ({ code: a.id, label: a.full_name }))}
            />
          </>
        )}
        <span className="ml-auto text-xs tnum text-muted">
          {total}건 · {page}/{pages} 쪽
        </span>
      </div>

      {/* 목록 --------------------------------------------------------------- */}
      <div className="card overflow-hidden">
        {data.entries.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-faint">
            해당하는 기록이 없습니다.
            {/* 거른 결과가 빈 것이면 푸는 길을 둔다 (UI/UX 검수 2026-11-11) */}
            {(table || action || actor || from || to || q) && (
              <> <Link href="/trace/audit" className="qd-text-action">모두 풀기</Link></>
            )}
          </p>
        ) : (
          <AuditTable entries={entries} />
        )}
      </div>

      {pages > 1 && (
        <div className="flex items-center justify-center gap-2">
          {page > 1 && (
            <Link href={qs({ page: page - 1 })} className="btn-ghost">
              이전
            </Link>
          )}
          <span className="text-xs tnum text-muted">
            {page} / {pages}
          </span>
          {page < pages && (
            <Link href={qs({ page: page + 1 })} className="btn-ghost">
              다음
            </Link>
          )}
        </div>
      )}

      {hasRole(user, 'SYS_ADMIN') && (
        <PurgeForm auditCount={purge?.audit ?? null} loginCount={purge?.login ?? null}
                   lastBackup={purge?.backupAt
                     ? { at: purge.backupAt, daysAgo: purge.backupDays ?? 0 } : null} />
      )}
    </PageShell>
  );
}

function Filters({
  label, current, all, options, base,
}: {
  label: string;
  current: string | null;
  all: string;
  options: { code: string; label: string }[];
  base: (v: string | undefined) => string;
}) {
  return (
    // 표 이름이 20종 넘는다. 한 줄에 밀어 넣으면 오른쪽이 잘려 안 보이는 거르개가
    // 생긴다. 줄바꿈해서 전부 보이게 둔다.
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-10 shrink-0 text-xs font-semibold tracking-wide text-muted">
        {label}
      </span>
      <Link
        href={base(undefined)}
        className={`chip ${!current
          ? 'bg-brand text-on-accent'
          : 'bg-surface-sub text-muted ring-1 ring-line hover:text-ink'}`}
      >
        {all}
      </Link>
      {options.map((o) => (
        <Link
          key={o.code}
          href={base(o.code)}
          className={`chip ${current === o.code
            ? 'bg-brand text-on-accent'
            : 'bg-surface-sub text-muted ring-1 ring-line hover:text-ink'}`}
        >
          {o.label}
        </Link>
      ))}
    </div>
  );
}
