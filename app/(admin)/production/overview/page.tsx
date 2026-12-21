import Link from 'next/link';
import { requireUser, blocksScreen, hasRole } from '@/lib/session';
import Denied from '@/components/denied';
import { canOpen } from '@/lib/access';
import { withUser } from '@/lib/db';
import { loadCalendar } from '@/lib/timeline-db';
import { loadProductionQueue } from '@/lib/order-plan-db';
import { openBatches, pendingDays } from '@/lib/production-db';
import type { LineOutlook, QueueHeld, QueueLine, QueueResult } from '@/lib/production-queue';
import { num } from '@/lib/fmt';
import { addDays, md } from '@/lib/timeline';
import { daysUntilKST } from '@/lib/kst';
import { WO_STATUS_LABEL } from '@/lib/forms';
import { PageShell, StatStrip, type StatItem } from '@/components/shell';
import { statRows, mono } from '@/components/stat-rows';
import { Panel, Empty, Tag, Progress } from '@/components/ui';
import { Table, Th, Td, IdCell, TwoLine, ActionTh, RowLink } from '@/components/table';
import { SubNav } from '../../nav';
import { PRODUCTION_NAV } from '../../sections';

export const dynamic = 'force-dynamic';

export const metadata = { title: '생산 개요' };

/* ---------------------------------------------------------------------------
   생산 개요 (구역 대표 화면 · 사용자 2026-11-30)

   «아침에 생산 화면을 열면 배치 일정부터 짜겟지? 그리고 수주 물량 들어온게 얼마나 제작이 되고있고, 수주 물량이
    지금 현황대로라면 몇배치 생산해야하고, 몇주 더 생산해야 하는지하고.. 만약 1주에 1배치 가속 생산을 해야하는경우라면
    마감일 기준으로 가속 생산 배치를 진행해야한다고 말하는 정도»

     수주별 생산 현황   열린 주문 줄마다 주문 · 출고 · 완제품 재고 · 지시 · 계획에 잡힘 · 계획 없음, 남은 배치,
                        마지막 회수일과 출고 마감 기준 여유 · 가속 판정 (lib/production-queue.ts)
     다가오는 계획      지시 전인 올린 계획 가운데 다음 주까지 시작하는 것 (지난 날짜는 짚는다)
     진행 중 배치 · 마감 대기   현황과 같은 질의 (lib/production-db.ts)

   판정은 말만 한다 - 계획은 사람이 «주문에서 계획» 에서 올린다.
--------------------------------------------------------------------------- */

interface LineInfo { line_id: string; qty: number; shipped: number; item_name: string }

const dLeft = (n: number | null) => (n === null ? '' : n < 0 ? `${-n}일 지남` : n === 0 ? '오늘' : `${n}일 남음`);
/* 날짜는 일정 화면과 같은 꼴 «12/31 (목)» (세 개요가 같은 말) */
const mdOf = (d: string | null) => (d ? md(d.slice(0, 10)) : '');

/** 판정 한 줄. ok 는 말하지 않는다 - 여유는 위 줄의 숫자가 말한다 */
function Verdict({ o }: { o: LineOutlook }) {
  const held = o.heldLate.map((h) => (
    <p key={h.label} className="text-sm text-ink">
      <Tag tone="danger">계획 늦음</Tag>
      <span className="ml-2">«{h.label}» 회수 예정이 마감 뒤 {mdOf(h.lastOn)} 입니다. 일정에서 당기십시오.</span>
    </p>
  ));
  if (o.verdict === 'unknown') return <p className="text-sm text-muted">{o.note}</p>;
  if (o.verdict === 'none') return <p className="text-sm text-muted">출고 마감일이 없어 여유를 셀 수 없습니다.</p>;
  if (o.verdict === 'tight') {
    return (
      <p className="text-sm text-ink">
        <Tag tone="warn">빠듯함</Tag>
        <span className="ml-2">첫 배치가 밀리면 마감을 넘깁니다.</span>
      </p>
    );
  }
  if (o.verdict !== 'late') return null;
  if (held.length > 0) return <>{held}</>;
  return (
    <p className="text-sm text-ink">
      <Tag tone="danger">가속 필요</Tag>
      <span className="ml-2">
        {o.accel
          ? `${mdOf(o.accel.fromOn)} 주부터 ${o.accel.weeks}주를 주 2배치로 돌리면 마지막 회수 ${mdOf(o.accel.finishOn)} 입니다.`
          : o.accelShortDays != null
            ? o.batches.length <= 1
              ? `남은 배치가 하나라 겹쳐 돌릴 수 없습니다. ${o.accelShortDays}일 늦습니다.`
              : `주 2배치로도 ${o.accelShortDays}일 늦습니다.`
            : '마감을 넘깁니다.'}
      </span>
    </p>
  );
}

export default async function ProductionOverview() {
  const user = await requireUser();
  if (blocksScreen(user, '/production/overview')) return <Denied what="생산 개요" need="생산관리자 또는 시스템관리자" />;
  const canPlan = canOpen('/production/plan', user.seat, user.screens);
  const writable = hasRole(user, 'SYS_ADMIN', 'PROD_MGR');

  const d = await withUser(user, async (db) => {
    const today = (await db.val<string>(`select to_char(timezone('Asia/Seoul', now()), 'YYYY-MM-DD')`)) ?? '';
    /* 차례 셈은 savepoint 안에서 한다 - 판 · 시간표 자료가 어긋나도 배치 · 마감 대기 판은 그린다 */
    let q: { lines: QueueLine[]; held: QueueHeld[]; result: QueueResult } | null = null;
    await db.rows('savepoint overview_queue');
    try {
      q = await loadProductionQueue(db, await loadCalendar(db), today);
      await db.rows('release savepoint overview_queue');
    } catch (e) {
      console.error('생산 개요 - 생산 차례를 셀 수 없습니다', e);
      await db.rows('rollback to savepoint overview_queue');
    }
    const ids = q?.lines.map((l) => l.lineId) ?? [];
    return {
      today, q,
      info: ids.length === 0 ? [] : await db.rows<LineInfo>(
        `select l.id::text as line_id, l.qty, so_line_shipped(l.id) as shipped, i.name as item_name
           from sales_order_line l join item i on i.id = l.item_id
          where l.id = any($1::uuid[])`, [ids]),
      batches: await openBatches(db, 9),
      pending: await pendingDays(db, 9),
      /* 현황 띠와 같은 셈 - 진행 중 배치 · 미마감 일차 */
      c: await db.one<{ wo_open: number; unprinted_days: number }>(
        `select
          (select count(*)::int from work_order where status in ('ISSUED','IN_PROCESS','CUT')) as wo_open,
          (select count(*)::int from (
             select pr.work_order_id, pr.day_no, pr.worker_id
               from process_record pr join work_order wo on wo.id = pr.work_order_id
              where wo.status <> 'CANCELLED'   -- 취소한 배치는 뺀다 (연결 감사 3-11)
              group by 1,2,3
             having not exists (select 1 from day_lock dl
                                 where dl.work_order_id = pr.work_order_id
                                   and dl.day_no = pr.day_no
                                   and dl.worker_id = pr.worker_id)) s) as unprinted_days`),
    };
  });

  const q = d.q;
  const lineOf = new Map((q?.lines ?? []).map((l) => [l.lineId, l]));
  const infoOf = new Map(d.info.map((x) => [x.line_id, x]));
  const outlooks = q?.result.lines ?? [];
  const leftQty = (q?.lines ?? []).reduce((a, l) => a + l.leftQty, 0);
  const plans = (q?.held ?? []).filter((h) => h.kind === 'PLAN');
  const hurry = outlooks.some((o) => o.verdict === 'late');
  const tight = outlooks.some((o) => o.verdict === 'tight');
  /*
   * 다가오는 계획 - 지시 전인 올린 계획 가운데 다음 주 일요일까지 시작하는 것. 진행 중 지시는 아래 «진행 중인 배치» 가
   * 보이므로 겹쳐 내지 않는다. 날짜가 지났는데 아직 지시가 없는 계획은 «지난 날짜» 로 짚는다.
   */
  const dow = new Date(`${d.today}T00:00:00Z`).getUTCDay();
  const nextSunday = addDays(d.today, (7 - dow) % 7 + 7);
  const upcoming = plans.filter((p) => p.startOn <= nextSunday).sort((a, b) => a.startOn.localeCompare(b.startOn));
  const canProd = canOpen('/production', user.seat, user.screens);

  const stats: StatItem[] = [
    { label: '진행 중인 배치', value: d.c?.wo_open ?? 0, unit: '건', href: canProd ? '/production?status=OPEN' : undefined,
      detail: statRows(d.batches.map((b) => ({
        left: mono(b.batch_no), sub: b.item_name, right: WO_STATUS_LABEL[b.status] ?? b.status,
      })), '진행 중인 배치가 없습니다', d.c?.wo_open) },
    { label: '올린 계획', value: plans.length, unit: '건', href: canPlan ? '/production/plan' : undefined,
      detail: statRows(plans.map((p) => ({ left: mono(p.label), right: mdOf(p.startOn) })), '올린 계획이 없습니다') },
    { label: '수주 남은', value: num(leftQty), unit: '개', href: '#production-orders' },
    { label: '남은 배치', value: q?.result.totalBatches ?? 0, unit: '배치', href: '#production-orders' },
    { label: '마지막 회수까지', value: q?.result.weeksLeft ?? 0, unit: '주', href: '#production-orders',
      tone: hurry ? 'danger' : tight ? 'warn' : undefined,
      detail: q?.result.lastOn ? <span className="tnum">마지막 회수 {mdOf(q.result.lastOn)}</span> : undefined },
    { label: '마감 안 된 일차', value: d.c?.unprinted_days ?? 0, unit: '건', href: canProd ? '/production?due=days' : undefined,
      tone: (d.c?.unprinted_days ?? 0) > 0 ? 'warn' : undefined },
  ];

  return (
    <PageShell
      section="생산"
      title="생산 개요"
      lede="수주 물량이 얼마나 만들어지고 있는지, 지금대로면 몇 배치 · 몇 주가 남았고 출고 마감에 맞는지를 모았습니다."
      action={canPlan && writable ? <Link href="/production/plan" className="btn-primary">일정 짜기</Link> : null}
      nav={<SubNav items={PRODUCTION_NAV} />}
      stats={<StatStrip items={stats} />}
    >
      {q === null && (
        <div className="card border-warn/30 bg-warn-bg px-4 py-3 text-sm text-ink">
          생산 차례를 셀 수 없어 수주별 현황을 비웠습니다. 일정 탭의 «주문에서 계획» 에서 볼 수 있습니다.
        </div>
      )}

      {q && (
        <div id="production-orders" className="scroll-mt-6">
          <Panel title="수주별 생산 현황" note="출고 마감 이른 순 · 오늘부터 차례대로 만들 때"
                 action={canPlan && writable ? <Link href="/production/plan" className="text-xs font-semibold text-brand hover:underline">주문에서 계획</Link> : undefined}>
            {outlooks.length === 0 ? (
              <Empty hint="수주가 들어오면 주문 줄마다 남은 배치와 출고 마감까지의 여유가 여기 나옵니다">
                만들 수주가 없습니다
              </Empty>
            ) : (
              <ul className="-mb-px">
                {outlooks.map((o) => {
                  const l = lineOf.get(o.lineId)!;
                  const x = infoOf.get(o.lineId);
                  const make = Math.max(0, l.leftQty - l.covered);
                  const dated = o.batches.filter((b) => b.startOn);
                  return (
                    <li key={o.lineId} className="space-y-1.5 border-b border-line-soft px-4 py-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                        <div className="min-w-0">
                          <span className="font-mono text-sm font-semibold text-ink">{l.poNo}</span>
                          <span className="ml-2 text-sm text-muted">{l.customer}</span>
                          <span className="ml-2 font-mono text-sm">{l.itemCode}</span>
                          {x && <span className="ml-1.5 text-xs text-faint">{x.item_name}</span>}
                        </div>
                        <div className="tnum text-sm">
                          {l.shipBy
                            ? <>출고 마감 {mdOf(l.shipBy)} <span className="text-muted">· {dLeft(daysUntilKST(l.shipBy))}</span></>
                            : <span className="text-faint">출고 마감일 없음</span>}
                        </div>
                      </div>
                      <div className="tnum text-sm text-muted">
                        주문 {num(x?.qty ?? l.leftQty)} · 출고 {num(x?.shipped ?? 0)} · 완제품 재고 {num(l.fgStock)}
                        {' '}· 일정에 잡힘 {num(l.covered)} · <span className="font-semibold text-ink">계획 없음 {num(make)}</span>
                      </div>
                      {(o.batches.length > 0 || o.finishOn) && (
                        <div className="tnum text-sm text-ink">
                          {o.batches.length > 0 && <>남은 배치 {o.batches.length} ({o.batches.map((b) => b.sheets).join(' · ')}장)</>}
                          {dated.length > 0 && <span className="text-muted"> · 첫 배치 {mdOf(dated[0].startOn)}</span>}
                          {o.finishOn && <span className="text-muted"> · 마지막 회수 {mdOf(o.finishOn)}</span>}
                          {o.slackDays != null && (
                            <span className={o.slackDays < 0 ? 'text-danger' : 'text-muted'}>
                              {' '}· {o.slackDays < 0 ? `${-o.slackDays}일 늦음` : `여유 ${o.slackDays}일`}
                            </span>
                          )}
                        </div>
                      )}
                      <Verdict o={o} />
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </div>
      )}

      {upcoming.length > 0 && (
        <Panel title="다가오는 계획" note="다음 주까지 · 지시 전"
               action={canPlan ? <Link href="/production/plan" className="text-xs font-semibold text-brand hover:underline">일정</Link> : undefined}>
          <ul className="-mb-px grid sm:grid-cols-2 lg:grid-cols-3">
            {upcoming.map((h) => (
              <li key={`${h.label}-${h.startOn}`} className="flex items-center justify-between gap-3 border-b border-line-soft px-3 py-2.5">
                <span className="min-w-0 font-mono text-sm">{h.label}</span>
                <span className="tnum text-xs text-muted">
                  {h.startOn < d.today ? <Tag tone="warn">지난 날짜</Tag> : null}
                  <span className="ml-1.5">{mdOf(h.startOn)} 시작</span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {d.batches.length > 0 && (
        <Panel title="진행 중인 배치"
               action={canProd ? <Link href="/production?status=OPEN" className="text-xs font-semibold text-brand hover:underline">작업 지시</Link> : undefined}>
          <Table grow={2}>
            <thead>
              <tr>
                <Th>배치 · 지시서</Th>
                <Th>제품</Th>
                <Th>최근 공정</Th>
                <Th>공정 진행</Th>
                <Th right>장입</Th>
                <Th>상태</Th>
                <ActionTh />
              </tr>
            </thead>
            <tbody>
              {d.batches.map((b) => (
                <RowLink key={b.id} href={`/production/${b.id}`}>
                  <IdCell id={b.batch_no} sub={b.wo_no} tone={b.status === 'IN_PROCESS' ? 'brand' : undefined} />
                  <TwoLine top={b.item_name} bottom={b.item_code} />
                  <Td nowrap className=" text-muted">{b.last_op ?? '착수 전'}</Td>
                  <Td nowrap><Progress done={b.ops_done} total={b.ops_total} /></Td>
                  <Td right>{b.sheet_count}</Td>
                  <Td>
                    {/* 상태 · 연구용 배지를 세로로 쌓고 폭을 넓은 쪽에 맞춘다 (사용자 12-16 «네모칸 사이즈 맞춰줘») */}
                    <div className="qd-tag-stack">
                      <Tag tone={b.status === 'IN_PROCESS' ? 'brand' : b.status === 'CUT' ? 'info' : 'quiet'}>
                        {WO_STATUS_LABEL[b.status] ?? b.status}
                      </Tag>
                      {b.purpose === 'RND' && <Tag tone="warn">연구용 샘플</Tag>}
                    </div>
                  </Td>
                </RowLink>
              ))}
            </tbody>
          </Table>
        </Panel>
      )}

      {d.pending.length > 0 && (
        <Panel title="마감 대기"
               action={canProd ? <Link href="/production?due=days" className="text-xs font-semibold text-brand hover:underline">미마감 일차</Link> : undefined}>
          <Table grow={0}>
            <thead>
              <tr>
                <Th>배치</Th>
                <Th>작업일</Th>
                <Th>작업자</Th>
                <Th right>기록</Th>
                <Th>진행</Th>
                <ActionTh />
              </tr>
            </thead>
            <tbody>
              {d.pending.map((p) => (
                <RowLink key={`${p.wo_id}-${p.day_no}-${p.worker_name}`} href={`/production/${p.wo_id}`}>
                  <IdCell id={p.batch_no} sub={`${p.day_no}일차`} tone={p.open > 0 ? 'info' : 'warn'} />
                  <Td nowrap className="tnum text-muted">{mdOf(p.work_date)}</Td>
                  <Td nowrap>{p.worker_name}</Td>
                  <Td right>{p.records}</Td>
                  <Td>
                    {p.open > 0 ? <Tag tone="info">공정 {p.open}건 진행 중</Tag> : <Tag tone="warn">기록서 미발행</Tag>}
                  </Td>
                </RowLink>
              ))}
            </tbody>
          </Table>
        </Panel>
      )}
    </PageShell>
  );
}
