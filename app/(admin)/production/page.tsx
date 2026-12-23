import { requireUser, canWrite, blocksScreen } from '@/lib/session';
import { withUser } from '@/lib/db';
import { fmtDate } from '@/lib/fmt';
import { WO_STATUS_LABEL } from '@/lib/forms';
import Denied from '@/components/denied';
import { Panel, Empty, Tag, Truncated } from '@/components/ui';
import { SubNav } from '../nav';
import { PRODUCTION_NAV } from '../sections';
import { PageShell, FilterBar } from '@/components/shell';
import { Table, Th, Td, IdCell, TwoLine, ActionTh, RowLink } from '@/components/table';
import { fixAt } from '@/lib/unblock';
import IssueForm, {
  type DmOpt, type RawLotOpt, type UserOpt, type FinOpt, type OrderLineOpt, type FromPlan, type FromRequest,
} from './issue-form';
import { todayKST } from '@/lib/kst';

export const dynamic = 'force-dynamic';

/*
 * 탭 제목. 화면을 여럿 열어 견주는 일이 있으므로 (사용자 요청) 탭마다 다른
 * 이름이 붙어야 한다. 전부 "DOF DHR" 이면 탭을 여러 개 열어도 어느 것이
 * 무엇인지 알 수 없어 여는 의미가 없다.
 */
export const metadata = { title: '작업 지시' };

interface WoRow {
  id: string; wo_no: string; batch_no: string; status: string; sheet_count: number;
  /** 용도 (0197) - 연구용 샘플이면 꼬리표 */
  purpose: string;
  dmr_revision: string; issued_at: Date; cancelled_reason: string | null;
  item_code: string; item_name: string;
  raw_lot_no: string; thickness_band: string | null;
  prod_name: string; qa_name: string;
  lot_count: number; record_count: number; day_count: number;
  /* 남은 일 (UI/UX 검수 2026-11-11). 배치 화면과 현황이 세는 것과 같은 사실 */
  open_records: number; unlocked_days: number; split_op: string | null;
}

/*
 * status=OPEN 은 종료 전 셋 (발행 · 진행 중 · 재단 완료) 을 함께 본다.
 * due=records 는 끝나지 않은 공정이 있는 배치, due=days 는 마감하지 않은 일차가
 * 있는 배치다. 현황 숫자 띠가 세는 것과 같은 잣대로 거른다 (UI/UX 검수 2026-11-11) -
 * 전에는 숫자를 눌러도 거르지 않은 목록이 열려 그 숫자가 무엇인지 다시 찾아야 했다.
 */
type Search = Promise<{ status?: string; due?: string; q?: string; plan?: string; request?: string; purpose?: string }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const OPEN_STATUSES = ['ISSUED', 'IN_PROCESS', 'CUT'];

const TONE: Record<string, string> = {
  ISSUED: 'info', IN_PROCESS: 'brand', CUT: 'ok', DONE: 'quiet', CANCELLED: 'faint',
};

export default async function ProductionPage({ searchParams }: { searchParams: Search }) {
  const user = await requireUser();
  if (blocksScreen(user, '/production')) {
    return <Denied what="생산 관리" need="생산관리자 또는 시스템관리자" />;
  }
  /* 순수 열람자면 쓰기 단추를 감춘다 */
  /*
   * 쓰지 못하는 세션이면 쓰기 단추를 그리지 않는다 (사용자 결정 2026-09-11).
   *
   * `isViewerOnly` 로 가르면 **품질책임자에게 그대로 보인다** - 눌러도 DB 가
   * 읽기 전용이라 아무 일도 일어나지 않는다. lib/session.ts 가 `canWrite` 를
   * 만들며 적어 둔 말이 여기 남아 있었다 - "죽은 단추는 없느니만 못하다".
   */
  const readOnly = !canWrite(user);


  const sp = await searchParams;
  const status = sp.status || null;
  const due = sp.due === 'records' || sp.due === 'days' ? sp.due : null;
  /* 배치번호 · 지시서번호 검색 (UI/UX 검수 2026-11-11). 이백 줄을 눈으로 훑지 않게 */
  const q = (sp.q || '').trim() || null;

  const d = await withUser(user, async (db) => ({
    orders: await db.rows<WoRow>(
      `select wo.id, wo.wo_no, wo.batch_no, wo.status::text as status, wo.sheet_count, wo.purpose,
              wo.dmr_revision, wo.issued_at, wo.cancelled_reason,
              i.code as item_code, i.name as item_name,
              ml.lot_no as raw_lot_no, ml.thickness_band,
              up.full_name as prod_name, uq.full_name as qa_name,
              (select count(*)::int from product_lot pl where pl.work_order_id = wo.id) as lot_count,
              (select count(*)::int from process_record pr where pr.work_order_id = wo.id) as record_count,
              (select count(distinct pr.day_no)::int from process_record pr
                where pr.work_order_id = wo.id) as day_count,
              /*
               * 남은 일 (UI/UX 검수 2026-11-11). 현황의 «마감 안 된 공정» · «미마감
               * 일차» 와 같은 잣대다 - 일차는 (일차, 작업자) 묶음이 잠겼는지로 센다.
               */
              (select count(*)::int from process_record pr
                where pr.work_order_id = wo.id and pr.ended_at is null) as open_records,
              (select count(*)::int from (
                 select distinct pr.day_no, pr.worker_id from process_record pr
                  where pr.work_order_id = wo.id
                    and not exists (select 1 from day_lock dl
                                     where dl.work_order_id = pr.work_order_id
                                       and dl.day_no = pr.day_no
                                       and dl.worker_id = pr.worker_id)) s) as unlocked_days,
              split_op_name(wo.device_master_id) as split_op
         from work_order wo
         join device_master dm on dm.id = wo.device_master_id
         join item i on i.id = dm.item_id
         join material_lot ml on ml.id = wo.material_lot_id
         join app_user up on up.id = wo.issued_by_prod
         join app_user uq on uq.id = wo.issued_by_qa
        where ($1::text is null
               or ($1 = 'OPEN' and wo.status::text = any($4::text[]))
               or wo.status::text = $1)
          /* 남은 일로 거를 때 취소한 배치는 뺀다 - 현황 숫자와 같은 규칙 (연결 감사 3-11) */
          and ($2::text is null
               or ($2 = 'records' and wo.status <> 'CANCELLED' and exists (
                     select 1 from process_record pr
                      where pr.work_order_id = wo.id and pr.ended_at is null))
               or ($2 = 'days' and wo.status <> 'CANCELLED' and exists (
                     select 1 from process_record pr
                      where pr.work_order_id = wo.id
                        and not exists (select 1 from day_lock dl
                                         where dl.work_order_id = pr.work_order_id
                                           and dl.day_no = pr.day_no
                                           and dl.worker_id = pr.worker_id))))
          and ($3::text is null
               or wo.batch_no ilike concat('%', $3::text, '%')
               or wo.wo_no ilike concat('%', $3::text, '%'))
        order by wo.issued_at desc limit 200`, [status, due, q, OPEN_STATUSES]),
    masters: await db.rows<DmOpt>(
      `select dm.id, dm.revision, dm.verified_at, i.code as item_code, i.name as item_name,
              dm.product_code, dm.product_name, dm.sheet_min, dm.sheet_max,
              (select count(*)::int from dmr_operation o where o.device_master_id = dm.id) as op_count,
              /* 화면의 낱말이 제품에서 나온다 (0101) */
              split_op_name(dm.id) as split_op, dm.load_unit,
              dm_is_current(dm.id) as issuable,
              /* 연구용 샘플의 끝 공정 고르기 - 기본값은 재단 공정 (0197) */
              coalesce((select json_agg(json_build_object('id', o.id, 'seq', o.seq, 'name', o.name) order by o.seq)
                          from dmr_operation o where o.device_master_id = dm.id), '[]'::json) as ops,
              cut_operation_id(dm.id) as cut_op
         from device_master dm join item i on i.id = dm.item_id
        order by i.code, dm.revision desc`),
    rawLots: await db.rows<RawLotOpt>(
      `select ml.id, ml.lot_no, i.code as item_code, i.name as item_name,
              ml.qty_available, ml.thickness_band, s.name as supplier_name,
              s.status as supplier_status, ml.expiry_date
         from material_lot ml
         join item i on i.id = ml.item_id
         join supplier s on s.id = ml.supplier_id
        where i.type = 'RAW' and ml.status = 'AVAILABLE' and ml.qty_available > 0
        /* 유효기한이 이른 것부터 (UI/UX 검수 2026-11-11 · FEFO). 전에는 최근 입고
           순이라 오래 기다린 로트가 늘 뒤로 밀렸다. 기한이 없는 것은 맨 뒤 */
        order by ml.expiry_date nulls last, ml.received_at, ml.lot_no`),
    users: await db.rows<UserOpt>(
      `select u.id, u.full_name,
              array_remove(array_agg(r.role::text), null)::text[] as roles
         from app_user u left join user_role r on r.user_id = u.id
        where u.is_active group by u.id order by u.full_name`),
    // 예정 형명 후보. 같은 두께 구간이면 크기별로만 갈리므로 완제품 전부를
    // 내주고 화면에서 걸러 고르게 한다.
    /* 이 배치로 채울 수 있는 열린 주문 줄 - 발행 폼이 제품마다 거른다 (0159) */
    /*
     * 형명 → 그 형명을 만드는 제품표준서는 제품표준서마다 한 번만 센다 (수주 검토 M12 - 줄마다 모든
     * 제품표준서에 dm_models 를 부르던 것). 발행 폼이 없는 열람 계정은 읽지 않는다.
     */
    orderLines: readOnly ? [] : await db.rows<OrderLineOpt>(
      `with fit as (
         select d.id as item_id, array_agg(dm.id) as dm_ids
           from device_master dm cross join lateral dm_models(dm.id) d
          group by d.id)
       select l.id,
              o.customer_po_no || ' · ' || c.name || ' · ' || i.code || ' · 남음 ' || so_line_left(l.id) as label,
              coalesce(f.dm_ids, '{}'::uuid[]) as dm_ids
         from sales_order_line l
         left join fit f on f.item_id = l.item_id
         join sales_order o on o.id = l.sales_order_id
         join customer c on c.id = o.customer_id
         join item i on i.id = l.item_id
        where o.cancelled_at is null and l.cancelled_at is null and so_line_left(l.id) > 0
        /* 출고 마감일이 먼저 (0173 · 0177 - 현황 · 수주 · 주문에서 계획과 같은 차례) */
        order by coalesce(o.ship_by, o.due_on) nulls last, o.customer_po_no, l.seq`),
    /*
     * 배치 계획에서 «이 계획으로 지시 발행» 으로 왔으면 그 계획 (정밀 점검 E). 지시가 없거나 이은 지시가
     * 취소된 계획만. 예정 생산 수량 = 장수 x 그 주문 줄 형명의 장당 개수.
     */
    fromPlan: readOnly || !sp.plan || !UUID.test(sp.plan) ? null : await db.one<FromPlan>(
      `select bp.id::text, bp.label, bp.device_master_id::text as dm, bp.sheets,
              bp.sales_order_line_id::text as line,
              case when bp.sheets is not null and sl.item_id is not null
                   then bp.sheets * model_per_sheet(bp.device_master_id, sl.item_id) end as units
         from batch_plan bp left join sales_order_line sl on sl.id = bp.sales_order_line_id
        where bp.id = $1::uuid
          and (bp.work_order_id is null
               or exists (select 1 from work_order w where w.id = bp.work_order_id and w.status = 'CANCELLED'))`,
      [sp.plan]),
    /* 요청 대장에서 «연구용 · 정식 배치 발행» 으로 왔으면 그 요청 (0201). 열린 요청만 */
    fromRequest: readOnly || !sp.request || !UUID.test(sp.request) ? null : await db.one<FromRequest>(
      `select id::text, request_no, btrim(coalesce(request_dept, '') || ' ' || coalesce(requester, '')) as who,
              case when $2 = 'RND' then 'RND' else 'STD' end as purpose, request_due(lines)::text as due
         from request_ledger where id = $1::uuid and status = 'OPEN'`,
      [sp.request, sp.purpose ?? '']),
    /*
     * 연구용 샘플로 바로 낼 때 고를 열린 요청 (사용자 2026-12-03 «연구용 샘플배치도 작업지시서를 받을거니까 ... 연결되게»).
     * 배치 화면 «요청 잇기» 와 같은 목록이다.
     */
    openRequests: readOnly ? [] : await db.rows<{ id: string; label: string; due: string | null }>(
      `select id::text as id, concat(request_no, ' · ', coalesce(request_dept, ''), ' ', coalesce(requester, '')) as label,
              request_due(lines)::text as due
         from request_ledger where status = 'OPEN' order by received_on desc, request_no desc limit 100`),
    finished: await db.rows<FinOpt>(
      `select id, code, name from item where type = 'FIN' and is_active order by code`),
    today: todayKST(),
    counts: await db.rows<{ status: string; n: number }>(
      `select status::text as status, count(*)::int as n from work_order group by status`),
  }));

  /* 발행 단추가 막혔을 때 푸는 자리 (사용자 요청 2026-11-07) */
  const unverified = d.masters.find((m) => !m.verified_at);
  const fixes = {
    dmr: fixAt(user, '/settings/dmr', unverified ? `?dm=${unverified.id}` : ''),
    material: fixAt(user, '/material'),
  };

  const byStatus = new Map(d.counts.map((c) => [c.status, c.n]));
  const total = d.counts.reduce((s, c) => s + c.n, 0);
  /* 거르개를 바꿔도 검색어는 남긴다. 상태를 고르면 남은 일 거르개는 내린다 */
  const link = (st?: string) => {
    const p = new URLSearchParams();
    if (st) p.set('status', st);
    if (q) p.set('q', q);
    const s = p.toString();
    return s ? `/production?${s}` : '/production';
  };
  /*
   * 현황 숫자 띠에서 들어온 거르개 (UI/UX 검수 2026-11-11). 설비 화면의 «임박 ·
   * 경과 · 기록 없음» 과 같이, 그 거르개로 왔을 때만 갈래 하나로 선다.
   */
  const special = due === 'records' ? '마감 안 된 공정'
    : due === 'days' ? '미마감 일차'
    : status === 'OPEN' ? '종료 전' : null;
  const filtered = Boolean(status || due || q);
  const here = (() => {
    const p = new URLSearchParams();
    if (status) p.set('status', status);
    if (due) p.set('due', due);
    if (q) p.set('q', q);
    return `/production?${p.toString()}`;
  })();

  return (
    <PageShell
      section="생산"
      title="작업 지시"
      lede={<>
        배치 하나는 원재료 로트 하나를 가공하는 단위입니다. 번호는 재사용하지 않습니다.
        공정 기록 입력은 현장 화면에서 합니다.
      </>}
      action={readOnly ? null : (<IssueForm masters={d.masters} rawLots={d.rawLots} finished={d.finished}
                         users={d.users} today={d.today ?? ''} fixes={fixes} me={user.id}
                         orderLines={d.orderLines} fromPlan={d.fromPlan} fromRequest={d.fromRequest}
                         openRequests={d.openRequests} />)}
      nav={<SubNav items={PRODUCTION_NAV} />}
    >
      {/*
        * 상태 거르개는 차림표 줄에 얹지 않는다. 그 줄은 "어느 화면인가" 를
        * 말하는 자리이고, 이것은 "그 화면의 무엇을 보는가" 다. 전에는 둘이
        * 한 줄에 붙어 있어, 자재 화면에서는 본문에 있던 것이 생산 화면에서만
        * 위에 있었다 (사용자 지적 2026-09-01).
        */}
      <FilterBar
        items={[
          { href: link(), label: '전체', count: total, on: !status && !due },
          ...Object.entries(WO_STATUS_LABEL).map(([code, label]) => ({
            href: link(code),
            label,
            count: byStatus.get(code) ?? 0,
            on: !due && status === code,
          })),
          ...(special
            ? [{ href: here, label: special, count: d.orders.length, on: true }]
            : []),
        ]}
        extra={
          <form className="flex gap-2">
            {status && <input type="hidden" name="status" value={status} />}
            {due && <input type="hidden" name="due" value={due} />}
            <input aria-label="배치 찾기" name="q" defaultValue={q ?? ''} autoComplete="off"
                   placeholder="배치번호 · 지시서번호" className="input w-64" />
            <button className="btn-ghost">찾기</button>
          </form>
        }
      />

      <Truncated shown={d.orders.length} cap={200} hint="찾는 배치가 없으면 상태로 거르거나 배치번호 · 지시서번호로 검색하십시오" />

      <Panel>
        {d.orders.length === 0 ? (
          <Empty hint={filtered
            ? '위에서 전체로 돌리거나 검색어를 지워 보십시오.'
            : '위의 작업 지시 발행에서 시작합니다.'}>
            {filtered ? '해당하는 작업 지시가 없습니다.' : '발행된 작업 지시가 없습니다.'}
          </Empty>
        ) : (
          <Table grow={2}>
            <thead>
              <tr>
                <Th>배치 · 지시서</Th>
                <Th>형명 · 개정</Th>
                <Th>원재료 로트</Th>
                <Th right>장입</Th>
                <Th right>로트</Th>
                <Th right>일차</Th>
                <Th>상태</Th>
                <Th>남은 일</Th>
                <Th>발행</Th>
                <ActionTh />
              </tr>
            </thead>
            <tbody>
              {d.orders.map((w) => {
                /*
                 * 남은 일 (UI/UX 검수 2026-11-11). 배치를 하나씩 열어 보지 않고도
                 * 어디에 손이 가야 하는지 보이게 한다. 사실만 센다 - 끝난 배치와
                 * 취소한 배치에는 적지 않는다.
                 */
                const live = w.status !== 'DONE' && w.status !== 'CANCELLED';
                const left = live ? [
                  w.open_records > 0 && { tone: 'info', text: `공정 ${w.open_records}건 진행 중` },
                  w.unlocked_days > 0 && { tone: 'warn', text: `미마감 일차 ${w.unlocked_days}` },
                  w.lot_count === 0 && { tone: 'quiet', text: `${w.split_op ?? '제조번호'} 전` },
                ].filter(Boolean) as { tone: string; text: string }[] : [];
                return (
                <RowLink key={w.id} href={`/production/${w.id}`}>
                  <IdCell
                    id={w.batch_no}
                    sub={w.wo_no}
                    tone={w.status === 'IN_PROCESS' ? 'brand'
                      : w.status === 'CANCELLED' ? 'danger' : undefined}
                  />
                  <TwoLine top={w.item_name} bottom={`${w.item_code} · ${w.dmr_revision}`} />
                  <Td mono nowrap>
                    {w.raw_lot_no}
                    {w.thickness_band && (
                      <span className="ml-1.5 text-faint">{w.thickness_band}</span>
                    )}
                  </Td>
                  <Td right>{w.sheet_count}</Td>
                  <Td right className="text-muted">{w.lot_count || ''}</Td>
                  <Td right className="text-muted">{w.day_count || ''}</Td>
                  <Td>
                    {/* 상태 · 연구용 배지를 세로로 쌓고 폭을 넓은 쪽에 맞춘다 (사용자 12-16 «네모칸 사이즈 맞춰줘») */}
                    <div className="qd-tag-stack">
                      <Tag tone={TONE[w.status] ?? 'quiet'}>
                        {WO_STATUS_LABEL[w.status] ?? w.status}
                      </Tag>
                      {w.purpose === 'RND' && <Tag tone="warn">연구용 샘플</Tag>}
                    </div>
                  </Td>
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      {left.map((x) => <Tag key={x.text} tone={x.tone}>{x.text}</Tag>)}
                    </div>
                  </Td>
                  <Td nowrap className=" text-muted">
                    <div className="tnum">{fmtDate(w.issued_at)}</div>
                    <div className="text-faint">{w.prod_name} · {w.qa_name}</div>
                  </Td>
                </RowLink>
                );
              })}
            </tbody>
          </Table>
        )}
      </Panel>
    </PageShell>
  );
}
