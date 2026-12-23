import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireUser, hasRole } from '@/lib/session';
import { withActor } from '@/lib/db';
import { WO_STATUS_LABEL } from '@/lib/forms';
import { Tag } from '@/components/ui';
import ScanBox from './scan-box';

export const dynamic = 'force-dynamic';

/*
 * 탭 제목. 화면을 여럿 열어 견주는 일이 있으므로 (사용자 요청) 탭마다 다른
 * 이름이 붙어야 한다. 전부 "DOF DHR" 이면 탭을 여러 개 열어도 어느 것이
 * 무엇인지 알 수 없어 여는 의미가 없다.
 */
export const metadata = { title: '현장' };

/** 찍거나 친 값에 걸린 배치 (2026-09-11) */
interface Candidate {
  id: string; batch_no: string; wo_no: string; status: string;
  item_name: string; issued_at: Date; exact: boolean; open: boolean;
}

/*
 * 현장이 손댈 수 있는 상태 (사용자 지시 2026-09-11).
 *
 * 끝난 배치와 취소된 배치는 여기 없다. 찾는 자리와 고르는 자리가 같은 목록을
 * 봐야 하므로 한 곳에 적는다 - 둘이 갈라지면 목록에 없는 것이 검색으로는
 * 열리는 상태가 생긴다.
 */
const LIVE = "('ISSUED','IN_PROCESS','CUT')";

interface BatchTile {
  id: string; batch_no: string; wo_no: string; status: string; sheet_count: number;
  /* 화면의 낱말이 제품에서 나온다 (0101) */
  load_unit: string | null;
  item_name: string; item_code: string;
  raw_lot_no: string; thickness_band: string | null;
  issued_at: Date;
  my_records: number; my_open: number; my_locked_days: number;
  /** 연구용 샘플 배치 (0197) - 상세 화면과 같은 꼬리표 (연결 감사 3-14) */
  research: boolean;
  total_records: number; lot_count: number; last_day: number | null;
  last_day_open: boolean;
}

/** 지난 배치 - 보기 전용으로 여는 목록 (사용자 2026-12-17) */
interface PastTile {
  id: string; batch_no: string; wo_no: string; item_name: string;
  dmr_revision: string; research: boolean;
  first_date: string | null; last_date: string | null;
  total_records: number; lot_count: number; last_day: number | null;
}

/* ---------------------------------------------------------------------------
   현장 첫 화면

   지금 손댈 수 있는 배치만 큰 타일로 보여 준다. 목록을 뒤지게 하지 않는다.
   진행 중인 것이 위로 온다.
--------------------------------------------------------------------------- */
export default async function WorkHome(
  { searchParams }: { searchParams: Promise<{ scan?: string }> },
) {
  const user = await requireUser();

  /*
   * 찍은 종이로 배치를 연다 (사용자 요청 2026-09-11).
   *
   * 목록에서 눈으로 고르면 옆 배치를 누른다 - `B260811-01` 과 `B260811-02`
   * 처럼 한 글자만 다르면 더 그렇다. 손에 든 종이를 찍으면 그 종이의 배치가
   * 열린다.
   *
   * 스캐너는 대문자로 친다. 대장의 식별자는 소문자다.
   * **읽기만 한다** - 인쇄 대장에 아무것도 남기지 않는다 (§7.1).
   *
   * ── 손으로도 칠 수 있어야 한다 (사용자 지적 2026-09-11) ────────────────
   * 스캐너가 안 되는 날 남는 길이 **열두 자리 16진수**뿐이면 그건 사람이 칠
   * 물건이 아니다. 같은 칸이 **배치번호와 지시서번호**도 받는다 - 둘 다 모든
   * 종이 맨 위에 큼직하게 찍혀 있고 뜻이 있는 글자라 치기 쉽다.
   *
   * 칸을 늘리지 않는다. 칸이 둘이면 "어디에 치지" 가 생긴다.
   */
  const scan = (await searchParams).scan?.trim() ?? '';

  /*
   * ── 다 치지 않아도 찾는다 (사용자 요청 2026-09-11) ─────────────────────
   *
   * `810-02` 나 `260810` 만 쳐도 찾는다. 준비실에서 장갑 낀 손으로 긴 번호를
   * 한 글자도 안 틀리게 치라는 것은 무리다.
   *
   * **다만 여럿이 걸리면 열지 않는다.** 아무거나 하나를 골라 열면 그것이야말로
   * 엉뚱한 배치를 여는 새 실수다. 하나일 때만 열고, 여럿이면 걸린 것들을
   * 보여 주고 사람이 고른다.
   *
   * 두 글자 아래로는 부분 찾기를 하지 않는다 - `0` 하나로 전부가 걸리면
   * 고르는 일이 목록을 훑는 일과 같아진다.
   */
  /*
   * 관리자 역할을 함께 가진 사람은 찍거나 친 끝난 배치도 연다 (사용자 2026-12-10 «관리자 권한을 같이 가진
   * 경우에는 종료된 배치도 볼수있게»). B261201-01 은 재단 결과 없이 종료돼 현장에서 열 길이 없었다.
   * 지금 고른 역할이 아니라 가진 역할로 본다. 취소된 배치는 그대로 닫는다. 고르기 목록은 진행 중인 것만.
   */
  const seeDone = hasRole(user, 'PROD_MGR', 'SYS_ADMIN');
  const candidates = scan === '' ? [] : await withActor(user.id, (db) =>
    db.rows<Candidate>(
      `select w.id, w.batch_no, w.wo_no, w.status::text as status,
              i.name as item_name, w.issued_at,
              /* 정확히 맞은 것이 먼저다 */
              (upper(w.batch_no) = upper($1) or upper(w.wo_no) = upper($1)
               or exists (select 1 from v_print_lookup v
                           where v.work_order_id = w.id
                             and v.short_hash = lower($1))) as exact,
              (w.status::text in ${LIVE} or ($2::boolean and w.status::text = 'DONE')) as open
         from work_order w
         join device_master dm on dm.id = w.device_master_id
         join item i on i.id = dm.item_id
        where upper(w.batch_no) = upper($1)
           or upper(w.wo_no)    = upper($1)
           or exists (select 1 from v_print_lookup v
                       where v.work_order_id = w.id and v.short_hash = lower($1))
           or (length($1) >= 2 and (w.batch_no ilike '%' || $1 || '%'
                                    or w.wo_no  ilike '%' || $1 || '%'))
        order by open desc, exact desc, w.issued_at desc
        limit 12`, [scan, seeDone]));

  /*
   * ── 끝난 배치는 열지 않는다 (사용자 지시 2026-09-11) ────────────────────
   *
   * 현장 화면에서 여는 배치는 지금 손댈 수 있는 것뿐이다. 종료된 배치가
   * 후보에 섞이면 고르는 자리에서 그것을 누를 수 있고, 그러면 이미 끝난
   * 묶음을 열어 놓고 오늘 것을 찾는다.
   *
   * 다만 **못 찾았다고 하지 않는다.** 손에 든 종이를 찍었는데 못 찾았다고
   * 하면 스캐너를 의심하며 같은 동작을 되풀이한다. 걸리기는 걸렸고 끝난
   * 배치라는 사실을 그대로 말한다 - 판정이 아니라 상태다.
   */
  const live = candidates.filter((c) => c.open);
  const closed = candidates.filter((c) => !c.open);

  /* 정확히 맞은 것이 있으면 그것 하나로 본다 - 부분 일치가 끼어들지 않는다 */
  const exact = live.filter((c) => c.exact);
  const picked = exact.length > 0 ? exact : live;
  if (picked.length === 1) redirect(`/work/${picked[0].id}`);

  const batches = await withActor(user.id, (db) =>
    db.rows<BatchTile>(
      `select wo.id, wo.batch_no, wo.wo_no, wo.status::text as status, wo.sheet_count,
              dm.load_unit,
              i.name as item_name, i.code as item_code,
              ml.lot_no as raw_lot_no, ml.thickness_band, wo.issued_at,
              (select count(*)::int from process_record pr
                where pr.work_order_id = wo.id and pr.worker_id = $1) as my_records,
              (select count(*)::int from process_record pr
                where pr.work_order_id = wo.id and pr.worker_id = $1
                  and pr.ended_at is null) as my_open,
              wo_is_research(wo.id) as research,
              (select count(*)::int from day_lock dl
                where dl.work_order_id = wo.id and dl.worker_id = $1) as my_locked_days,
              (select count(*)::int from process_record pr
                where pr.work_order_id = wo.id) as total_records,
              (select count(*)::int from product_lot pl
                where pl.work_order_id = wo.id) as lot_count,
              (select max(pr.day_no) from process_record pr
                where pr.work_order_id = wo.id) as last_day,
              /*
               * 마지막 일차가 아직 열려 있는가. 누군가의 그 날 묶음이 잠기지
               * 않았으면 이어서 기록하는 날이고, 전부 잠겼으면 다음 날이 새로
               * 시작된다. 타일이 "몇 일차를 할 차례인지"를 이걸로 말한다.
               */
              exists (select 1 from process_record pr
                where pr.work_order_id = wo.id
                  and pr.day_no = (select max(day_no) from process_record
                                    where work_order_id = wo.id)
                  and not is_locked(wo.id, pr.day_no, pr.worker_id)) as last_day_open
         from work_order wo
         join device_master dm on dm.id = wo.device_master_id
         join item i on i.id = dm.item_id
         join material_lot ml on ml.id = wo.material_lot_id
        where wo.status::text in ${LIVE}
        order by (wo.status = 'IN_PROCESS') desc, wo.issued_at desc`,
      [user.id]),
  );

  /*
   * 지난 배치 (사용자 2026-12-17 «여기서 쓰진 못해도 구버전 배치를 볼수있게»).
   *
   * 종료된 배치를 **보기 전용**으로 연다 (?view=1). 적는 자리는 열지 않는다 - 종료 뒤
   * 정정은 지금처럼 관리자 역할이 찍어서 연다. 취소된 배치는 넣지 않는다. 날짜는 공정
   * 기록의 작업일에서 읽는다 (work_order 에는 종료 시각 칸이 없다).
   */
  const past = await withActor(user.id, (db) =>
    db.rows<PastTile>(
      `select wo.id, wo.batch_no, wo.wo_no, i.name as item_name, wo.dmr_revision,
              wo_is_research(wo.id) as research,
              (select to_char(min(pr.work_date), 'YYYY-MM-DD') from process_record pr
                where pr.work_order_id = wo.id) as first_date,
              (select to_char(max(pr.work_date), 'YYYY-MM-DD') from process_record pr
                where pr.work_order_id = wo.id) as last_date,
              (select count(*)::int from process_record pr
                where pr.work_order_id = wo.id) as total_records,
              (select count(*)::int from product_lot pl
                where pl.work_order_id = wo.id) as lot_count,
              (select max(pr.day_no) from process_record pr
                where pr.work_order_id = wo.id) as last_day
         from work_order wo
         join device_master dm on dm.id = wo.device_master_id
         join item i on i.id = dm.item_id
        where wo.status::text = 'DONE'
        order by wo.issued_at desc
        limit 60`));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-ink">작업할 배치</h1>
        <p className="mt-1.5 text-sm text-muted">
          {user.full_name} 님. 배치를 선택하여 공정 기록을 작성하십시오.
        </p>
      </div>

      {/*
        * 스캔 칸을 목록보다 위에 둔다. 찍는 것이 기본이고 눈으로 고르는 것은
        * 스캐너가 없을 때의 갈래다.
        */}
      <ScanBox />
      {scan !== '' && picked.length === 0 && closed.length > 0 && (
        <p className="card bg-warn-bg px-4 py-3 text-base leading-relaxed text-ink">
          <b className="font-mono">{closed.map((c) => c.batch_no).join(', ')}</b>
          {closed.length > 1 ? ' · 모두 ' : ' · '}
          <b>끝난 배치</b>입니다. 현장 화면에서는 기록을 더하지 않고 보기만 합니다.
          {closed.some((c) => c.status === 'DONE') && (
            <span className="mt-2 flex flex-wrap gap-2">
              {closed.filter((c) => c.status === 'DONE').map((c) => (
                <Link key={c.id} href={`/work/${c.id}?view=1`} className="btn-ghost">
                  <span className="font-mono">{c.batch_no}</span>&nbsp;보기 전용으로 열기
                </Link>
              ))}
            </span>
          )}
        </p>
      )}
      {scan !== '' && picked.length === 0 && closed.length === 0 && (
        <p className="card bg-warn-bg px-4 py-3 text-base leading-relaxed text-ink">
          <b>{scan}</b> 로는 진행 중인 배치를 찾지 못했습니다. 종이 아래쪽 바코드를
          다시 찍거나, 종이 맨 위의 배치번호(<span className="font-mono">B…</span>)를
          치거나, 아래에서 배치를 고르십시오.
        </p>
      )}

      {/*
        * 여럿이 걸렸다. 아무거나 열지 않고 사람이 고른다 - 잘못 열면 그것이
        * 없애려던 실수 그 자체다.
        */}
      {picked.length > 1 && (
        <section className="card py-4">
          <p className="text-base leading-relaxed text-ink">
            <b className="font-mono">{scan}</b> 에 {picked.length}건이 걸렸습니다.
            어느 것입니까?
          </p>
          <div className="mt-3 grid gap-2" style={{
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(18rem, 100%), 1fr))' }}>
            {picked.map((c) => (
              <Link key={c.id} href={`/work/${c.id}`} className="tile no-select gap-0.5">
                <span className="font-mono text-lg font-semibold text-ink">{c.batch_no}</span>
                <span className="text-sm text-muted">
                  {c.item_name} · {WO_STATUS_LABEL[c.status] ?? c.status}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/*
        * 배치 목록은 **접어 둔다** (사용자 지적 2026-09-11).
        *
        * 목록이 펼쳐져 있으면 아무도 찍지 않는다. 그런데 목록을 눈으로 훑어
        * 고르는 그 동작이 바로 없애려던 실수 자리다 - 배치번호가 한 글자만
        * 다르면 손이 옆으로 간다.
        *
        * 그래서 찍는 것이 기본이고, 목록은 **스캐너가 안 될 때 펴는 자리**다.
        * 없애지는 않는다 - 길을 하나만 두면 그 길이 막혔을 때 손이 묶인다.
        */}
      <details className="group">
        {/*
          * 스캐너가 안 될 때 쓰는 길이라 현장 규칙(56px)대로 세운다 (디자인 점검
          * 2026-11-06). 전에는 36px 짜리 글줄이라, 기계가 말을 안 듣는 바로 그때
          * 장갑 낀 손이 가장 작은 것을 겨냥해야 했다.
          */}
        <summary className="flex h-[var(--tap)] cursor-pointer list-none items-center justify-between gap-3 rounded-lg
                            border border-ctl px-5 text-base text-muted transition-colors
                            hover:bg-surface-sub [&::-webkit-details-marker]:hidden">
          <span>스캐너가 안 됩니까? <b className="text-ink">배치 고르기</b></span>
          <span className="flex items-center gap-2">
            <span className="tnum">{batches.length}건</span>
            <svg viewBox="0 0 24 24" aria-hidden className="size-5 transition-transform group-open:rotate-180"
                 fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </span>
        </summary>
        <div className="mt-3">
      {batches.length === 0 ? (
        <div className="card py-10 text-center">
          <p className="text-lg font-semibold text-ink">진행 중인 배치가 없습니다.</p>
          <p className="mt-2 text-sm text-muted">
            작업 지시가 발행되면 여기에 나타납니다.
          </p>
        </div>
      ) : (
        <div
          // auto-fit 이라 배치가 하나뿐이면 그 하나가 화면을 다 쓴다.
          // auto-fill 이면 빈 칸을 남겨 두어 타일이 한쪽에 몰린다.
          className="grid gap-3.5"
          /* 칸의 최소 폭이 화면보다 넓으면 휴대폰에서 가로로 넘친다 - 화면 폭을 넘지 않게 (전수 감사 U-22) */
          style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(24rem, 100%), 1fr))' }}
        >
          {batches.map((b) => (
            <Link key={b.id} href={`/work/${b.id}`}
                  className="tile no-select relative gap-0 overflow-hidden p-0">
              {/* 진행 상태는 아래 조각이 글자로 말한다. 왼쪽 띠는 걷었다 (Q-Design) */}

              {/*
                * 현장에서 이 타일을 보는 이유는 하나다. "이 배치, 몇 일차를 할
                * 차례인가." 그 답을 타일에서 가장 큰 글자로 둔다. 마지막 일차가
                * 아직 잠기지 않았으면 그 날을 이어서, 전부 잠겼으면 다음 날을
                * 새로 시작한다.
                */}
              <div className="flex items-stretch gap-4 px-5 pb-3 pt-4">
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-xl font-semibold tracking-tight text-ink">
                    {b.batch_no}
                  </div>
                  <div className="mt-0.5 text-base text-body">{b.item_name}</div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    <Tag tone={b.status === 'IN_PROCESS' ? 'brand' : 'info'}>
                      {WO_STATUS_LABEL[b.status] ?? b.status}
                    </Tag>
                    {b.research && <Tag tone="warn">연구용 샘플</Tag>}
                    {b.my_open > 0 && <Tag tone="warn">마감 전 {b.my_open}</Tag>}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-center justify-center rounded-lg bg-brand-tint px-4 py-2">
                  <span className="text-3xl font-semibold leading-none tnum text-brand-deep">
                    {b.last_day === null ? 1 : b.last_day_open ? b.last_day : b.last_day + 1}
                    <span className="ml-0.5 text-base font-semibold">일차</span>
                  </span>
                  <span className="mt-1 text-xs font-semibold text-brand">
                    {b.last_day !== null && b.last_day_open ? '이어서 기록' : '새로 시작'}
                  </span>
                </div>
              </div>

              <dl className="grid grid-cols-3 gap-px border-t border-line-soft bg-line-soft">
                {[
                  ['장입', `${b.sheet_count}${b.load_unit ?? ''}`],
                  ['내 기록', `${b.my_records}건`],
                  b.lot_count > 0
                    ? ['제품 로트', `${b.lot_count}건`]
                    : ['마감 일차', `${b.my_locked_days}일`],
                ].map(([k, v]) => (
                  <div key={k} className="bg-surface px-5 py-2.5">
                    <dt className="text-xs text-muted">{k}</dt>
                    <dd className="mt-0.5 text-base font-semibold tnum text-ink">{v}</dd>
                  </div>
                ))}
              </dl>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line-soft px-5 py-2.5 text-sm text-muted">
                <span>원재료 <span className="font-mono text-body">{b.raw_lot_no}</span></span>
                {b.thickness_band && <span>구간 {b.thickness_band}</span>}
                {b.last_day && <span className="tnum">{b.last_day}일차까지 기록</span>}
              </div>
            </Link>
          ))}
        </div>
      )}
        </div>
      </details>

      {/*
        * 지난 배치 - 보기 전용 (사용자 2026-12-17). 진행 중 목록과 같은 얼굴이면 적을 데로
        * 읽히므로 접어 두고, 펼친 줄은 작게 «보기 전용» 을 단다.
        */}
      {past.length > 0 && (
        <details className="group/past">
          <summary className="flex h-[var(--tap)] cursor-pointer list-none items-center justify-between gap-3 rounded-lg
                              border border-ctl px-5 text-base text-muted transition-colors
                              hover:bg-surface-sub [&::-webkit-details-marker]:hidden">
            <span>지난 배치 <b className="text-ink">보기</b> <span className="text-sm">· 종료된 배치, 보기 전용</span></span>
            <span className="flex items-center gap-2">
              <span className="tnum">{past.length}건</span>
              <svg viewBox="0 0 24 24" aria-hidden className="size-5 transition-transform group-open/past:rotate-180"
                   fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m6 9 6 6 6-6" />
              </svg>
            </span>
          </summary>
          <div className="mt-3 grid gap-2"
               style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(20rem, 100%), 1fr))' }}>
            {past.map((b) => (
              <Link key={b.id} href={`/work/${b.id}?view=1`}
                    className="tile no-select gap-1 px-5 py-3">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-lg font-semibold text-ink">{b.batch_no}</span>
                  <Tag tone="quiet">보기 전용</Tag>
                  {b.research && <Tag tone="warn">연구용 샘플</Tag>}
                </span>
                <span className="text-sm text-body">
                  {b.item_name} · 개정 <span className="font-mono">{b.dmr_revision}</span>
                </span>
                {/* 조각마다 끊지 않는다 - «제품 / 로트» 처럼 낱말 가운데서 줄이 갈리지 않게 */}
                <span className="flex flex-wrap gap-x-3 text-sm tnum text-muted [&>*]:whitespace-nowrap">
                  {b.first_date ? (
                    <>
                      <span>{b.first_date}{b.last_date && b.last_date !== b.first_date ? ` ~ ${b.last_date}` : ''}</span>
                      <span>{b.last_day}일차 · 기록 {b.total_records}건</span>
                    </>
                  ) : <span>공정 기록 없음</span>}
                  {b.lot_count > 0 && <span>제품 로트 {b.lot_count}건</span>}
                </span>
              </Link>
            ))}
          </div>
        </details>
      )}

      {/*
        * 안내는 흰 카드에 담지 않는다.
        *
        * 이 화면에서 흰 면은 "누를 것"이다. 안내까지 흰 카드에 담으니 누를 수
        * 있는 것과 읽기만 할 것이 같은 얼굴이 되고, 장갑 낀 손이 안내문을 먼저
        * 누른다. 읽기만 할 것은 바탕 위에 글자로 둔다.
        *
        * 네 줄 중 두 줄만 남긴다. 시각이 찍히는 것과 정정 기록은 화면이 그때
        * 그 자리에서 다시 말한다. 여기서는 되돌릴 수 없는 것 둘만 짚는다.
        */}
      <div className="border-t border-line pt-5">
        <ul className="space-y-2.5 text-sm leading-relaxed text-muted">
          <li>
            자재를 넣지 않고 마감하려면{' '}
            <b className="font-semibold text-ink">해당 없음 사유</b>를 선택해야 합니다.
          </li>
          <li>
            일차를 마감하고 기록서를 인쇄하면{' '}
            <b className="font-semibold text-ink">그 묶음은 수정할 수 없습니다.</b>{' '}
            누락된 것은 다음 일차에 정정 기록으로 남기십시오.
          </li>
        </ul>
      </div>
    </div>
  );
}
