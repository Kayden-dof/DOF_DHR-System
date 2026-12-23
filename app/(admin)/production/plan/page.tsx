import Link from 'next/link';
import { requireUser, hasRole, blocksScreen } from '@/lib/session';
import Denied from '@/components/denied';
import { PageShell } from '@/components/shell';
import { FormWindow } from '@/components/form-window';
import { Panel, Empty, Tag } from '@/components/ui';
import { Table, Th, Td } from '@/components/table';
import { RowLink } from '@/components/row-link';
import { withActor, type Db } from '@/lib/db';
import { loadCalendar, tidySteps } from '@/lib/timeline-db';
import { loadDmPlanInputs } from '@/lib/order-plan-db';
import { firstStepMin } from '@/lib/order-plan';
import {
  DAY, KIND_LABEL, addDays, carried, dayIndex, daysBetween, dur, hhmm, isHands, isOff, md, planBatch,
  procColor, weekday, type Plan, type Step, type WorkCalendar,
} from '@/lib/timeline';
import { SubNav } from '../../nav';
import { PRODUCTION_NAV } from '../../sections';
import { PlanForm, DeletePlan, CalendarForm, type DmOption, type WoOption } from './plan-forms';
import { OrderPlan, type OrderPlanLine, type Occupied } from './order-plan';
import { num } from '@/lib/fmt';
import { todayKST } from '@/lib/kst';

export const dynamic = 'force-dynamic';
export const metadata = { title: '일정' };

/* ---------------------------------------------------------------------------
   생산 > 일정 (0137 · 사용자 2026-11-19 «타임라인 프로그램의 기능을 DHR 에»)

   배치 계획(예정 배치번호 · 제품표준서 판 · 시작일 · 시각)을 넣으면 그 판의 공정
   시간표를 날짜에 얹는다. 손작업이 휴무일에 걸리면 다음 근무일로 미루고, 그 때문에
   늘어난 대기가 허용 상한을 넘으면 짚는다. 계획이라 기록이 아니다 - 일정표 인쇄도
   대장에 남지 않고 아무것도 잠그지 않는다.
--------------------------------------------------------------------------- */

interface PlanRowDb {
  id: string; label: string; dm: string; dm_label: string; start_on: string; start_min: number;
  sheets: number | null;
  wo: string | null; wo_no: string | null; batch_no: string | null; wo_dm: string | null; wo_status: string | null;
  note: string;
  /** 이은 주문 · 줄이 취소됐는가 (0177 - 자재 소요에서 빠진다) */
  line_cancelled: boolean;
  /** 같은 주문 줄에 걸렸는데 어느 계획에도 이어지지 않은 지시들 (덮인 개수 · 소요를 두 번 셀 수 있다) */
  loose: string | null;
  /** 계획의 판이 지금 현행이 아니면 그 까닭 (작성 중 · 시행 전 · 지난 개정 · 0196) - 지시로 낼 수 없다 */
  dm_state: string | null;
}

interface OrderLineDb {
  line_id: string; customer_name: string; customer_po_no: string; due_on: string | null; ship_by: string | null; item_code: string;
  left_qty: number; covered: number; fg_stock: number; dm: string; dm_label: string; per_sheet: number | null;
  sheet_min: number | null; sheet_max: number | null; multi_wo: boolean;
}
/*
 * 주문에서 계획 판의 읽기 (0164): 제안 대상 줄 · 그 판의 시료 구간 · 시간표 · 간격 기본값 · 진행 중 지시의 시작일.
 * 판의 값은 계획 올리기 · 출고 마감일 제안과 같은 곳에서 읽는다 (lib/order-plan-db · 정밀 점검 E).
 * 출고 마감일(0173)을 함께 읽는다 - 차례 · 넘김은 출고 마감일이 먼저다 (0177).
 */
async function readOrderPlan(db: Db, cal: WorkCalendar) {
  const lines = await db.rows<OrderLineDb>(
    `select f.line_id::text, f.customer_name, f.customer_po_no, to_char(f.due_on, 'YYYY-MM-DD') as due_on,
            to_char(o.ship_by, 'YYYY-MM-DD') as ship_by, f.item_code,
            f.left_qty, f.covered, f.fg_stock, f.dm_id::text as dm, f.dm_label, f.per_sheet, f.sheet_min, f.sheet_max, f.multi_wo
       from order_plan_lines() with ordinality f
       join sales_order o on o.id = f.order_id
      order by f.ordinality`);
  const dmInfo = await loadDmPlanInputs(db, lines.map((x) => x.dm), cal);
  const running = lines.length ? await db.rows<{ id: string; name: string; start_on: string }>(
    `select wo.id::text as id, wo.batch_no as name,
            to_char(coalesce((select min(pr.work_date) from process_record pr where pr.work_order_id = wo.id),
                             timezone('Asia/Seoul', wo.issued_at)::date), 'YYYY-MM-DD') as start_on
       from work_order wo where wo.status in ('ISSUED', 'IN_PROCESS', 'CUT')`) : [];
  /* 현행 판이 없어 제안하지 못하는 열린 주문 줄 - 말없이 빠지지 않게 형명마다 센다 (정밀 점검 G · 0196) */
  const unplated = await db.rows<{ item_code: string; n: number }>(
    `select i.code as item_code, count(*)::int as n
       from sales_order_line l
       join sales_order o on o.id = l.sales_order_id
       join item i on i.id = l.item_id
      where l.cancelled_at is null and o.cancelled_at is null and so_line_left(l.id) > 0
        and dm_for_item(l.item_id) is null
      group by i.code order by i.code`);
  return { lines, dmInfo, running, unplated };
}

export default async function PlanPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const user = await requireUser();
  if (blocksScreen(user, '/production/plan')) return <Denied what="이 화면" need="생산관리자 또는 시스템관리자" />;
  const sp = await searchParams;
  const writable = hasRole(user, 'SYS_ADMIN', 'PROD_MGR');

  const d = await withActor(user.id, async (db) => {
    const plans = await db.rows<PlanRowDb>(
      `select p.id, p.label, p.device_master_id as dm,
              coalesce(dm.product_code, i.code) || ' ' || dm.revision as dm_label,
              to_char(p.start_on, 'YYYY-MM-DD') as start_on, p.start_min, p.sheets,
              p.work_order_id as wo, wo.wo_no, wo.batch_no, wo.device_master_id as wo_dm, wo.status::text as wo_status,
              p.note,
              coalesce(sl.cancelled_at is not null or so.cancelled_at is not null, false) as line_cancelled,
              /* 판이 지금 현행이 아니면 (정밀 점검 G · 0196) - 지시 발행이 거부한다. 자재 소요에는 그대로 센다 */
              case when dm.verified_at is null or dm.status <> 'ACTIVE' then '작성 중'
                   when not dm_effective(dm.id) then '시행 전'
                   when not dm_is_current(dm.id) then '지난 개정' end as dm_state,
              /* 같은 주문 줄에 걸렸는데 어느 계획에도 이어지지 않은 살아 있는 지시 (지시가 없는 계획에만) */
              case when p.work_order_id is null or wo.status = 'CANCELLED' then
                (select string_agg(distinct w2.batch_no, ' · ')
                   from work_order_so_line x join work_order w2 on w2.id = x.work_order_id
                  where x.sales_order_line_id = p.sales_order_line_id and x.unlinked_at is null
                    and w2.status <> 'CANCELLED'
                    and not exists (select 1 from batch_plan b2 where b2.work_order_id = w2.id)) end as loose
         from batch_plan p
         join device_master dm on dm.id = p.device_master_id
         join item i on i.id = dm.item_id
         left join work_order wo on wo.id = p.work_order_id
         left join sales_order_line sl on sl.id = p.sales_order_line_id
         left join sales_order so on so.id = sl.sales_order_id
        order by p.start_on desc, p.label`);
    const tls = await db.rows<{ dm: string; steps: Step[] }>(
      `select device_master_id as dm, steps from dmr_timeline`);
    const dms = await db.rows<DmOption>(
      `select dm.id, coalesce(dm.product_code, i.code) || ' ' || dm.revision as label,
              /* 지시 발행과 같은 판정 (0196) - 오늘은 서울 날짜, 지난 개정도 가른다 */
              case when dm.verified_at is null or dm.status <> 'ACTIVE' then '작성 중'
                   when not dm_effective(dm.id) then '시행 전'
                   when not dm_is_current(dm.id) then '지난 개정'
                   else '' end as note
         from dmr_timeline t join device_master dm on dm.id = t.device_master_id
         join item i on i.id = dm.item_id
        where jsonb_array_length(t.steps) > 0
        order by 2 desc`);
    const wos = await db.rows<WoOption>(
      `select wo.id, wo.device_master_id as dm, wo.wo_no || ' · ' || wo.batch_no as label
         from work_order wo where wo.status not in ('DONE', 'CANCELLED')
        order by wo.issued_at desc limit 100`);
    const today = (todayKST()) ?? '';
    /*
     * 주문에서 계획의 읽기는 savepoint 안에서 한다. 여기서 던져도 트랜잭션을 되살려 배치 계획 · 달력은 그리고,
     * 판 자리에는 읽지 못했다는 안내만 낸다 (0167). 오류는 삼키지 않고 로그에 남긴다.
     */
    const cal = await loadCalendar(db);
    await db.rows('savepoint order_plan');
    let order: Awaited<ReturnType<typeof readOrderPlan>> | null = null;
    try {
      order = await readOrderPlan(db, cal);
      await db.rows('release savepoint order_plan');
    } catch (e) {
      console.error('주문에서 계획을 읽지 못했습니다', e);
      await db.rows('rollback to savepoint order_plan');
    }
    return { plans, tls, dms, wos, today, cal, order };
  });

  /*
   * 고를 판은 시행 중인 것만 (사용자 2026-11-25 «제품 표준서 판있잖아.. 시행전인게 뜨면 안될거같은데??»).
   * 이미 그 판으로 잡아 둔 계획을 고칠 때는 그 판만 꼬리표와 함께 남긴다 - 빼면 저장할 때 판이 말없이 바뀐다.
   */
  const liveDms = d.dms.filter((o) => !o.note);
  const dmsFor = (keep: string | null) =>
    keep && !liveDms.some((o) => o.id === keep) ? [...liveDms, ...d.dms.filter((o) => o.id === keep)] : liveDms;
  /*
   * 고치는 계획의 이은 지시는 끝났거나 취소됐어도 목록에 남긴다 (0167) - 빼면 저장할 때 지시가 말없이 풀린다.
   * 판을 남기는 dmsFor 와 같은 꼴.
   */
  const wosFor = (p: PlanRowDb): WoOption[] =>
    p.wo && !d.wos.some((w) => w.id === p.wo)
      ? [...d.wos, {
          id: p.wo, dm: p.wo_dm ?? p.dm,
          label: `${p.wo_no} · ${p.batch_no}${p.wo_status === 'DONE' ? ' (종료)' : p.wo_status === 'CANCELLED' ? ' (취소)' : ''}`,
        }]
      : d.wos;
  const stepsOf = new Map(d.tls.map((t) => [t.dm, tidySteps(t.steps)]));
  /* 주문에서 계획: 줄마다 판의 시간표 · 시료 구간 · 간격 기본값을 붙인다 (lib/order-plan-db) */
  const orderLines: OrderPlanLine[] = (d.order?.lines ?? []).map((x) => {
    const info = d.order?.dmInfo.get(x.dm);
    return {
      lineId: x.line_id, dmId: x.dm, dmLabel: x.dm_label, customer: x.customer_name, po: x.customer_po_no, itemCode: x.item_code,
      dueOn: x.due_on, shipBy: x.ship_by, leftQty: x.left_qty, covered: x.covered, fgStock: x.fg_stock, perSheet: x.per_sheet,
      sized: info?.sized ?? false, sheetMin: x.sheet_min, sheetMax: x.sheet_max, multiWo: x.multi_wo,
      tiers: info?.tiers ?? [], steps: info?.steps ?? null,
      startMin: info?.startMin ?? firstStepMin(null), defaultGap: info?.defaultGap ?? null,
    };
  });
  /* 겹침을 알릴 날: 이미 잡은 계획의 시작일과 진행 중 지시의 시작일 */
  /* 지시가 이어진 계획과 그 지시는 하나로 센다 (계획 이름 우선) */
  const linkedWo = new Set(d.plans.flatMap((p) => (p.wo ? [p.wo] : [])));
  const occupied: Occupied[] = [
    ...d.plans.map((p) => ({ on: p.start_on, name: p.label })),
    ...(d.order?.running ?? []).filter((r) => !linkedWo.has(r.id)).map((r) => ({ on: r.start_on, name: r.name })),
  ];
  const planOf = new Map<string, Plan | null>(
    d.plans.map((p) => [p.id, planBatch(stepsOf.get(p.dm) ?? [], p.start_on, p.start_min, d.cal)]));
  /* 고른 계획: 주소의 것, 없으면 오늘 이후 가장 이른 것, 그것도 없으면 가장 나중 것 */
  const upcoming = [...d.plans].reverse().find((p) => p.start_on >= d.today);
  const cur = d.plans.find((p) => p.id === sp.id) ?? upcoming ?? d.plans[0] ?? null;
  const plan = cur ? planOf.get(cur.id) ?? null : null;
  const flags = plan ? plan.rows.flatMap((r) => r.flags) : [];
  /* 새 계획 칸: 지난 계획 + 7일, 번호 끝자리 + 1 */
  const last = d.plans[0];
  const suggest = last ? (() => {
    const m = last.label.match(/^(.*-)(\d+)$/);
    return {
      label: m ? m[1] + String(Number(m[2]) + 1).padStart(m[2].length, '0') : '',
      start_on: addDays(last.start_on, 7), start_time: hhmm(last.start_min), dm: last.dm,
    };
  })() : undefined;

  return (
    <PageShell
      section="생산"
      title="일정"
      lede="배치 계획을 넣으면 그 판의 공정 시간표를 날짜에 얹습니다. 계획표라 인쇄해도 대장에 남지 않고 아무것도 잠기지 않습니다. 실제 시각 · 작업자 · 판정은 제조기록서에 적습니다."
      nav={<SubNav items={PRODUCTION_NAV} />}
    >
      <Panel title="주문에서 계획" note={orderLines.length ? `줄 ${orderLines.length}` : undefined}>
        {!d.order ? (
          <Empty hint="화면을 새로 고쳐도 같으면 시스템관리자에게 알리십시오. 아래 배치 계획은 그대로 쓸 수 있습니다.">주문에서 계획을 읽지 못했습니다</Empty>
        ) : orderLines.length === 0 && d.order.unplated.length === 0 ? (
          <Empty hint="주문이 들어오고 그 형명이 드는 제품표준서 판이 시행 중이면 여기에 제안이 나옵니다">계획을 올릴 주문 줄이 없습니다</Empty>
        ) : (
          <>
            {orderLines.length > 0 && (
              <OrderPlan lines={orderLines} calendar={d.cal} today={d.today} occupied={occupied} writable={writable} />
            )}
            {d.order.unplated.length > 0 && (
              <div className="px-4 py-3">
                <p className="qd-notice block" data-tone="warning" role="note">
                  그 형명이 드는 현행 제품표준서 판이 없어 계획을 제안하지 못한 주문 줄{' '}
                  <b className="tnum">{d.order.unplated.reduce((a, x) => a + x.n, 0)}</b>건
                  ({d.order.unplated.map((x) => `${x.item_code} ${x.n}건`).join(' · ')}).
                  판이 작성 중이거나 시행 전이면, 시행되는 날부터 여기에 나옵니다.
                </p>
              </div>
            )}
          </>
        )}
      </Panel>

      <Panel title="배치 계획" note={`${d.plans.length}건`} info="시간표는 설정 > 제품표준서 > 공정 시간표에서 고칩니다"
             action={writable && (
               <FormWindow label="새 계획" title="새 배치 계획">
                 <PlanForm dms={liveDms} wos={d.wos} suggest={suggest} />
               </FormWindow>
             )}>
        {d.plans.length === 0 ? (
          <Empty hint={writable ? '오른쪽 위 «새 계획» 에서 넣습니다.' : undefined}>배치 계획이 없습니다</Empty>
        ) : (
          <Table grow={0}>
            <thead><tr>
              <Th>배치 (예정)</Th><Th>제품표준서</Th><Th>장수</Th><Th>시작</Th><Th>멸균 발송</Th><Th>끝 (멸균 보고서)</Th>
              <Th>확인할 곳</Th><Th>작업 지시</Th>
            </tr></thead>
            <tbody>
              {d.plans.map((p) => {
                const pl = planOf.get(p.id);
                const n = pl ? pl.rows.reduce((a, r) => a + r.flags.length, 0) : 0;
                return (
                  <RowLink key={p.id} href={`/production/plan?id=${p.id}`}>
                    <Td>
                      <span className="font-mono">{p.label}</span>{cur?.id === p.id && <> <Tag tone="info">보는 중</Tag></>}
                      {p.line_cancelled && <> <Tag tone="warn">주문 취소</Tag></>}
                    </Td>
                    <Td>
                      {p.dm_label}
                      {p.dm_state && (!p.wo || p.wo_status === 'CANCELLED') && <> <Tag tone="warn">{p.dm_state}</Tag></>}
                    </Td>
                    <Td nowrap>{p.sheets == null ? '-' : <span className="tnum">{p.sheets}장</span>}</Td>
                    <Td nowrap><span className="tnum">{md(p.start_on)} {hhmm(p.start_min)}</span></Td>
                    <Td nowrap>{pl ? <span className="tnum">{md(addDays(p.start_on, dayIndex(pl.sendEnd)))} {hhmm(pl.sendEnd)}</span> : '시간표 없음'}</Td>
                    <Td nowrap>{pl ? <span className="tnum">{md(addDays(p.start_on, dayIndex(pl.last)))}</span> : ''}</Td>
                    <Td>{n ? <Tag tone="warn">{n}건</Tag> : '없음'}</Td>
                    <Td>
                      {p.wo_no ? <span className="font-mono">{p.wo_no}</span> : '아직 없음'}
                      {p.wo_status === 'CANCELLED' && <> <Tag tone="warn">지시 취소</Tag></>}
                      {p.loose && <> <Tag tone="warn">따로 걸린 지시 {p.loose}</Tag></>}
                    </Td>
                  </RowLink>
                );
              })}
            </tbody>
          </Table>
        )}
      </Panel>

      {cur && (
        <Panel title={`${cur.label} 일정표`}
               note={`${cur.dm_label} 공정 시간표 기준${cur.wo_no ? ` · 작업 지시 ${cur.wo_no}` : ''}${cur.note ? ` · ${cur.note}` : ''}`}
               /* 계획 삭제는 판 머리에 빨간 단추로 (사용자 2026-11-25 «배치 계획 삭제는 불가능한가?» · «삭제 기능은?»
                  - 전에는 12일치 공정표 맨 아래, 그다음엔 옅은 글귀였다) */
               action={(writable || plan) && (
                 <span className="inline-flex items-center gap-2">
                   {plan && <Link href={`/print/batch-plan/${cur.id}`} className="btn-ghost">일정표 인쇄</Link>}
                   {/* 계획에서 지시를 낸다 - 판 · 장수 · 예정 개수 · 주문 줄을 채우고, 발행하면 이 계획에 잇는다 (정밀 점검 E) */}
                   {writable && (!cur.wo || cur.wo_status === 'CANCELLED') && !cur.line_cancelled && !cur.dm_state && (
                     <Link href={`/production?plan=${cur.id}`} className="btn-primary">이 계획으로 지시 발행</Link>
                   )}
                   {writable && (
                     <FormWindow kind="ghost" label="계획 고치기" title={`계획 ${cur.label} 고치기`}>
                       <PlanForm dms={dmsFor(cur.dm)} wos={wosFor(cur)} value={{
                         id: cur.id, label: cur.label, dm: cur.dm, start_on: cur.start_on,
                         start_time: hhmm(cur.start_min), wo: cur.wo, note: cur.note,
                       }} />
                     </FormWindow>
                   )}
                   {writable && <DeletePlan id={cur.id} label={cur.label} wo={cur.wo_no} />}
                 </span>
               )}>
          {(cur.line_cancelled || cur.wo_status === 'CANCELLED' || cur.loose
            || (cur.dm_state && (!cur.wo || cur.wo_status === 'CANCELLED'))) && (
            <div className="px-4 pt-3">
              <p className="qd-notice block" data-tone="warning" role="note">
                {cur.line_cancelled && <>이 계획의 주문이 취소됐습니다. 자재 소요에서는 빠졌고, 이 배치를 만들지 않으면 계획을 지우십시오. </>}
                {cur.wo_status === 'CANCELLED' && <>이은 작업 지시 {cur.wo_no} 가 취소됐습니다. 이 계획은 지시 없는 계획으로 다시 셉니다. 새 지시를 내거나 이으십시오. </>}
                {cur.loose && <>이 주문 줄에는 계획에 잇지 않은 지시 {cur.loose} 가 걸려 있습니다. 같은 배치면 «계획 고치기» 에서 그 지시를 이으십시오. 잇지 않으면 덮인 개수 · 자재 소요를 두 번 셉니다. </>}
                {cur.dm_state && (!cur.wo || cur.wo_status === 'CANCELLED') && (
                  <>이 계획의 판 {cur.dm_label} 은(는) 지금 {cur.dm_state} 이라 지시로 낼 수 없습니다. 자재 소요에는 그대로 셉니다.
                    판이 다시 시행되면 그대로 내고, 새 개정이 현행이면 «계획 고치기» 에서 계획의 판을 그 개정으로 바꾸십시오.</>
                )}
              </p>
            </div>
          )}
          {!plan ? (
            <Empty hint="설정 > 제품표준서 > 공정 시간표에서 이 판의 시간표를 먼저 만듭니다">이 판에는 공정 시간표가 없습니다</Empty>
          ) : (
            <>
              <dl className="qd-grid-kpi px-4 pt-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
                {[
                  ['시작', `${md(cur.start_on)} ${hhmm(cur.start_min)}`],
                  ['멸균 발송', `${md(addDays(cur.start_on, dayIndex(plan.sendEnd)))} ${hhmm(plan.sendEnd)}`],
                  ['멸균 보고서 수령', md(addDays(cur.start_on, dayIndex(plan.last)))],
                  ['전체 기간', `${dayIndex(plan.last) + 1}일`],
                  ['확인할 곳', `${flags.length}건`],
                ].map(([l, v]) => (
                  <div key={l} className="qd-kpi">
                    <dt className="qd-kpi-label" data-hangul="">{l}</dt>
                    <dd className="qd-kpi-value tnum">{v}</dd>
                  </div>
                ))}
              </dl>
              <ScheduleTable start={cur.start_on} plan={plan} cal={d.cal} />
            </>
          )}
        </Panel>
      )}

      {d.plans.length > 0 && (
        <Panel title="달력" info="손작업이 있는 날에 공정 번호, 대기만 이어지는 날에 «대기». 회색 칸은 휴무일.">
          <MonthGrid plans={d.plans} planOf={planOf} cal={d.cal} today={d.today} />
        </Panel>
      )}

      <Panel title="근무 달력" note="근무 요일 · 시각 · 점심 · 공휴일" info="모든 배치 일정이 따릅니다">
        {writable ? (
          <CalendarForm value={{
            workdays: d.cal.workdays, day_start: hhmm(d.cal.dayStart), day_end: d.cal.dayEnd >= DAY ? '23:59' : hhmm(d.cal.dayEnd),
            lunch: d.cal.lunch, skip_off: d.cal.skipOff, holidays: d.cal.holidays.join(', '),
          }} />
        ) : (
          <p className="px-4 py-3 text-sm">
            {d.cal.workdays.map((w) => ['일', '월', '화', '수', '목', '금', '토'][w]).join(' · ')} ·
            {' '}{hhmm(d.cal.dayStart)}~{hhmm(d.cal.dayEnd)}{d.cal.lunch ? ' · 점심 12~13시' : ''}
            {d.cal.holidays.length ? ` · 공휴일 ${d.cal.holidays.join(', ')}` : ''}
          </p>
        )}
      </Panel>
    </PageShell>
  );
}

/* 날짜별 일정표. 그날 이어지는 대기는 «계속» 줄로 */
function ScheduleTable({ start, plan, cal }: { start: string; plan: Plan; cal: WorkCalendar }) {
  const maxK = dayIndex(plan.last);
  const body: React.ReactNode[] = [];
  for (let k = 0; k <= maxK; k++) {
    const date = addDays(start, k);
    const rs = plan.rows.filter((r) => dayIndex(r.s) === k);
    const cont = carried(plan, k);
    const off = isOff(date, cal);
    body.push(
      <tr key={`day-${k}`} className="bg-surface-sub">
        <td colSpan={5} className={`td font-semibold ${off ? 'text-danger' : 'text-ink'}`}>
          {md(date)} · {k + 1}일차{off ? ' · 휴무' : ''}
        </td>
      </tr>);
    if (!rs.length && !cont.length) {
      body.push(<tr key={`none-${k}`}><td className="td text-muted" colSpan={5}>작업 없음</td></tr>);
    }
    for (const r of cont) {
      body.push(
        <tr key={`cont-${k}-${r.x.id}`} className="text-muted">
          <td className="td whitespace-nowrap">계속</td>
          <td className="td">{r.x.p}</td>
          <td className="td">{r.x.n} 진행 중</td>
          <td className="td whitespace-nowrap tnum">~{md(addDays(start, dayIndex(r.e)))} {hhmm(r.e)}</td>
          <td className="td" />
        </tr>);
    }
    for (const r of rs) {
      const endTxt = dayIndex(r.e) === k ? hhmm(r.e) : `${md(addDays(start, dayIndex(r.e)))} ${hhmm(r.e)}`;
      body.push(
        <tr key={`step-${r.x.id}`}>
          <td className="td whitespace-nowrap tnum">{hhmm(r.s)}~{endTxt}</td>
          <td className="td whitespace-nowrap">
            <i className="mr-1.5 inline-block size-2.5 rounded-sm align-middle" style={{ background: procColor(r.x.p) }} />{r.x.p}
          </td>
          <td className="td">{r.x.n}{r.x.k !== 'work' && <span className="text-muted"> ({KIND_LABEL[r.x.k]})</span>}</td>
          <td className="td whitespace-nowrap tnum">{dur(r.eff)}</td>
          <td className="td">
            {r.x.m}
            {r.flags.map((f, i) => (
              <span key={i} className={`block ${f.level === 'r' ? 'text-danger' : 'text-warn'}`}>{f.text}</span>
            ))}
          </td>
        </tr>);
    }
  }
  return (
    <Table grow={3}>
      <thead><tr><Th>시간</Th><Th>공정</Th><Th>작업</Th><Th>소요</Th><Th>비고</Th></tr></thead>
      <tbody>{body}</tbody>
    </Table>
  );
}

/* 여러 배치를 한 달력에. 월요일부터 */
function MonthGrid({ plans, planOf, cal, today }: {
  plans: PlanRowDb[]; planOf: Map<string, Plan | null>; cal: WorkCalendar; today: string;
}) {
  const live = plans.filter((p) => planOf.get(p.id));
  if (!live.length) return <Empty>시간표가 있는 계획이 없습니다</Empty>;
  const first = live.map((p) => p.start_on).sort()[0];
  const lastDay = live.map((p) => addDays(p.start_on, dayIndex(planOf.get(p.id)!.last))).sort().at(-1)!;
  const st0 = addDays(first, -((weekday(first) + 6) % 7));
  const n = Math.min(70, Math.ceil((daysBetween(st0, lastDay) + 1) / 7) * 7);
  const cells = Array.from({ length: n }, (_, c) => addDays(st0, c));
  return (
    <div className="grid grid-cols-7 gap-1 px-4 py-3 text-xs">
      {['월', '화', '수', '목', '금', '토', '일'].map((w) => (
        <div key={w} className="text-center font-semibold text-muted">{w}</div>
      ))}
      {cells.map((date) => {
        const items = live.flatMap((p) => {
          const pl = planOf.get(p.id)!;
          const k = daysBetween(p.start_on, date);
          if (k < 0) return [];
          const procs = [...new Set(pl.rows.filter((r) => isHands(r.x) && dayIndex(r.s) === k).map((r) => r.x.p))];
          if (procs.length) return [{ p, text: `${p.label} ${procs.join('·')}`, color: procColor(procs[0]), wait: false }];
          const waiting = pl.rows.some((r) => !isHands(r.x) && dayIndex(r.s) <= k && dayIndex(r.e - 1) >= k);
          return waiting ? [{ p, text: `${p.label} 대기`, color: '', wait: true }] : [];
        });
        const off = isOff(date, cal);
        return (
          <div key={date} className={`min-h-16 rounded-md border p-1.5 ${off ? 'bg-surface-sub' : ''} ${date === today ? 'border-info' : 'border-line'}`}>
            <b className="tnum">{num(date.slice(5, 7))}/{num(date.slice(8))}</b>
            {items.map((x) => (
              <Link key={x.p.id} href={`/production/plan?id=${x.p.id}`}
                    className={`block truncate ${x.wait ? 'text-muted' : 'text-ink'}`}>
                {!x.wait && <i className="mr-1 inline-block size-2 rounded-sm" style={{ background: x.color }} />}{x.text}
              </Link>
            ))}
          </div>
        );
      })}
    </div>
  );
}

