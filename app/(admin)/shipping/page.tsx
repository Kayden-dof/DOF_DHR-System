import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import Denied from '@/components/denied';
import { isViewerOnly } from '@/lib/roles';
import { canOpen } from '@/lib/access';
import { withUser } from '@/lib/db';
import { num } from '@/lib/fmt';
import { md as mdDay } from '@/lib/timeline';
import { daysUntilKST, todayKST } from '@/lib/kst';
import { PageShell, StatStrip, type StatItem } from '@/components/shell';
import { statRows, mono } from '@/components/stat-rows';
import { Panel, Empty, Tag } from '@/components/ui';
import { SubNav } from '../nav';
import { SHIPPING_NAV } from '../sections';

export const dynamic = 'force-dynamic';

export const metadata = { title: '출하 개요' };

/* ---------------------------------------------------------------------------
   출하 개요 (구역 대표 화면 · 사용자 2026-11-30 «응 출하는 그 정도면 될거 같아»)

   전에는 이 주소가 차림표 맨 앞 탭으로 넘기기만 했다 (사용자 2026-11-26 «출하는 수주 탭 먼저»). 이제 개요가 맨 앞 탭이다.
   개요를 못 여는 사람(경영열람)은 지금처럼 그 사람이 여는 첫 출하 탭으로 넘긴다 - 출하 레이아웃은 이 주소를 막지 않는다.

     출고 마감 이른 수주   현황 · 경영의 «출고할 수주» 와 같은 잣대 (so_status · so_line_left · 출고 마감). 줄마다 [출고]
     멸균 위탁             보낼 것(포장 끝난 로트) · 보내고 회수를 기다리는 묶음
     지금 출고할 수 있는   lot_ship_left (현황 «출고 대기» · 출고 탭과 같은 셈 · 0180)
     계약 종료 임박        거래처 계약 종료 예정일이 60일 안이거나 지난 곳 (0184)
   빈 판은 내지 않는다 - 숫자 띠의 0 이 그 사실을 말한다.
--------------------------------------------------------------------------- */

interface OpenLine {
  line_id: string; order_id: string; customer_id: string; customer_name: string; customer_po_no: string;
  item_code: string; item_name: string; qty: number; shipped: number; left_qty: number; ship_by: string | null;
}
interface PackedLot { id: string; lot_no: string; item_code: string; item_name: string; qty: number; batch_no: string }
interface SterilWait { id: string; batch_no: string; vendor_name: string; shipped_at: string; total: number }
interface ShipLot {
  id: string; lot_no: string; item_code: string; item_name: string; ship_left: number;
  customer_id: string | null; line_id: string | null; customer_po_no: string | null;
}
interface Contract { id: string; name: string; contract_until: string }

/* 날짜는 일정 화면과 같은 꼴 «12/31 (목)» (세 개요가 같은 말) */
const fmtDate = (d: string | null) => (d ? mdDay(d.slice(0, 10)) : '');
const dLeft = (n: number | null, none: string) =>
  n === null ? none : n < 0 ? `${-n}일 지남` : n === 0 ? '오늘' : `${n}일 남음`;
const link = 'text-xs font-semibold text-brand hover:underline';
/* 보낸 지 며칠 - 오늘 보낸 것은 «오늘 보냄» */
const sentDays = (d: string) => { const n = -(daysUntilKST(d) ?? 0); return n <= 0 ? '오늘 보냄' : `${n}일째`; };

export default async function ShippingOverview() {
  const user = await requireUser();
  if (!canOpen('/shipping', user.seat, user.screens)) {
    const first = SHIPPING_NAV.find((n) => n.href !== '/shipping' && canOpen(n.href, user.seat, user.screens));
    if (first) redirect(first.href);
    return <Denied what="출하 관리" need="생산관리자 또는 시스템관리자" />;
  }
  const canShip = !isViewerOnly(user.roles) && canOpen('/shipping/ship', user.seat, user.screens);
  const canSteril = canOpen('/shipping/steril', user.seat, user.screens);
  const canOrders = canOpen('/shipping/orders', user.seat, user.screens);

  const d = await withUser(user, async (db) => ({
    today: (todayKST()) ?? '',
    lines: await db.rows<OpenLine>(
      `select l.id::text as line_id, o.id::text as order_id, c.id::text as customer_id, c.name as customer_name,
              o.customer_po_no, i.code as item_code, i.name as item_name,
              l.qty, so_line_shipped(l.id) as shipped, so_line_left(l.id) as left_qty, o.ship_by::text as ship_by
         from sales_order_line l
         join sales_order o on o.id = l.sales_order_id
         join customer c on c.id = o.customer_id
         join item i on i.id = l.item_id
        where o.cancelled_at is null and l.cancelled_at is null
          and so_status(o.id) in ('OPEN', 'PARTIAL') and so_line_left(l.id) > 0
        order by o.ship_by nulls last, o.due_on nulls last, o.customer_po_no, l.seq`),
    packed: await db.rows<PackedLot>(
      `select pl.id, pl.lot_no, i.code as item_code, i.name as item_name, lot_steril_room(pl.id) as qty, wo.batch_no
         from product_lot pl
         join item i on i.id = pl.item_id
         join work_order wo on wo.id = pl.work_order_id
        where lot_steril_room(pl.id) > 0   -- 멸균 위탁 목록과 같은 셈 (0202). 끝까지 안 가는 연구용은 0 (0197)
        order by pl.manufactured_on, pl.lot_no`),
    waiting: await db.rows<SterilWait>(
      `select sb.id, sb.batch_no, sb.vendor_name, sb.shipped_at::text as shipped_at,
              coalesce((select sum(sbl.qty)::int from steril_batch_lot sbl where sbl.steril_batch_id = sb.id), 0) as total
         from steril_batch sb
        where sb.shipped_at is not null and sb.received_at is null
        order by sb.shipped_at, sb.batch_no`),
    /* 지금 출고할 수 있는 로트와 그 배치에 걸린 남은 주문 줄 (같은 형명 · 가장 이른 출고 마감 하나) */
    shippable: await db.rows<ShipLot>(
      `select pl.id, pl.lot_no, i.code as item_code, i.name as item_name, lot_ship_left(pl.id) as ship_left,
              ln.customer_id, ln.line_id, ln.customer_po_no
         from product_lot pl
         join item i on i.id = pl.item_id
         left join lateral (
           select o.customer_id::text as customer_id, l.id::text as line_id, o.customer_po_no
             from work_order_so_line x
             join sales_order_line l on l.id = x.sales_order_line_id and l.item_id = pl.item_id
             join sales_order o on o.id = l.sales_order_id
            where x.work_order_id = pl.work_order_id and x.unlinked_at is null
              and l.cancelled_at is null and o.cancelled_at is null and so_line_left(l.id) > 0
            order by o.ship_by nulls last, o.ordered_on
            limit 1) ln on true
        where lot_ship_left(pl.id) > 0
        order by pl.manufactured_on, pl.lot_no`),
    contracts: await db.rows<Contract>(
      `select id, name, contract_until::text as contract_until
         from customer
        where is_active and contract_until is not null
          and contract_until < (timezone('Asia/Seoul', now()))::date + 60
        order by contract_until`),
    /* 현황 띠 «출고할 수주» 와 같은 셈 - 주문서를 so_status 로 센다 */
    so: await db.one<{ open: number; late: number }>(
      `select count(*) filter (where so_status(o.id) in ('OPEN','PARTIAL'))::int as open,
              count(*) filter (where so_status(o.id) in ('OPEN','PARTIAL')
                                 and o.ship_by < (timezone('Asia/Seoul', now()))::date)::int as late
         from sales_order o`),
  }));

  const orders = new Set(d.lines.map((l) => l.order_id));
  const lateOrders = new Set(d.lines.filter((l) => l.ship_by && l.ship_by < d.today).map((l) => l.order_id));
  const shipHref = (customer: string | null, line: string | null) =>
    customer && line ? `/shipping/ship?c=${customer}&l=${line}` : '/shipping/ship';

  const stats: StatItem[] = [
    { label: '출고할 수주', value: d.so?.open ?? orders.size, unit: '건', href: '#shipping-orders',
      detail: statRows(d.lines.map((l) => ({
        left: mono(l.customer_po_no), sub: `${l.item_code} 남은 ${num(l.left_qty)}`,
        right: dLeft(daysUntilKST(l.ship_by), '마감일 없음'),
      })), '출고할 수주가 없습니다') },
    { label: '출고 마감 지남', value: d.so?.late ?? lateOrders.size, unit: '건', href: '#shipping-orders',
      tone: (d.so?.late ?? lateOrders.size) > 0 ? 'danger' : undefined },
    { label: '멸균 보낼 로트', value: d.packed.length, unit: '로트', href: canSteril ? '/shipping/steril' : undefined,
      detail: statRows(d.packed.map((p) => ({ left: mono(p.lot_no), sub: p.item_code, right: num(p.qty) })), '보낼 로트가 없습니다') },
    { label: '회수 기다림', value: d.waiting.length, unit: '묶음', href: canSteril ? '/shipping/steril' : undefined,
      tone: d.waiting.length > 0 ? 'info' : undefined,
      detail: statRows(d.waiting.map((w) => ({
        left: mono(w.batch_no), sub: w.vendor_name, right: sentDays(w.shipped_at),
      })), '회수를 기다리는 멸균 위탁이 없습니다') },
    { label: '지금 출고 가능', value: d.shippable.length, unit: '로트', href: '#shipping-lots',
      tone: d.shippable.length > 0 ? 'info' : undefined },
    { label: '계약 종료 임박', value: d.contracts.length, unit: '곳', href: canOrders ? '/shipping/orders' : undefined,
      tone: d.contracts.some((c) => c.contract_until < d.today) ? 'danger' : d.contracts.length > 0 ? 'warn' : undefined },
  ];

  const nothing = d.lines.length + d.packed.length + d.waiting.length + d.shippable.length + d.contracts.length === 0;

  return (
    <PageShell
      section="수주 · 출하"
      title="출하 개요"
      lede="출고 마감이 가까운 수주와 멸균 위탁 · 출고할 수 있는 로트를 모았습니다. 출고는 줄마다 바로 엽니다."
      nav={<SubNav items={SHIPPING_NAV} />}
      stats={<StatStrip items={stats} />}
    >
      {nothing && (
        <Panel>
          <Empty hint="수주를 적거나 배치가 포장까지 끝나면 여기에 나타납니다">출고할 수주도, 멸균 · 출고를 기다리는 로트도 없습니다</Empty>
        </Panel>
      )}

      {d.lines.length > 0 && (
        <div id="shipping-orders" className="scroll-mt-6">
          <Panel title="출고 마감 이른 수주" note={`${orders.size}건`}
                 action={canOrders ? <Link href="/shipping/orders" className={link}>수주</Link> : undefined}>
            <div className="qd-table-scroll">
              <table className="qd-table qd-table--hangul">
                <thead>
                  <tr>
                    <th className="th">주문</th>
                    <th className="th">형명</th>
                    <th className="th text-right">주문</th>
                    <th className="th text-right">출고</th>
                    <th className="th text-right">남음</th>
                    <th className="th">출고 마감</th>
                    <th className="th" />
                  </tr>
                </thead>
                <tbody>
                  {d.lines.map((l) => {
                    const left = daysUntilKST(l.ship_by);
                    return (
                      <tr key={l.line_id}>
                        <td className="td">
                          <div className="font-mono text-sm">{l.customer_po_no}</div>
                          <div className="text-xs text-faint">{l.customer_name}</div>
                        </td>
                        <td className="td">
                          <div className="font-mono text-sm">{l.item_code}</div>
                          <div className="text-xs text-faint">{l.item_name}</div>
                        </td>
                        <td className="td tnum text-right">{num(l.qty)}</td>
                        <td className="td tnum text-right">{num(l.shipped)}</td>
                        <td className="td tnum text-right font-semibold">{num(l.left_qty)}</td>
                        <td className="td tnum">
                          {l.ship_by ? (
                            <>
                              {fmtDate(l.ship_by)}
                              <div className={`text-xs ${left !== null && left < 0 ? 'text-danger' : 'text-faint'}`}>{dLeft(left, '')}</div>
                            </>
                          ) : <span className="text-faint">-</span>}
                        </td>
                        <td className="td text-right">
                          {canShip && <Link href={shipHref(l.customer_id, l.line_id)} className="qd-text-action">출고</Link>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}

      {(d.packed.length > 0 || d.waiting.length > 0) && (
        <Panel title="멸균 위탁" note="보낼 것 · 회수 기다림"
               action={canSteril ? <Link href="/shipping/steril" className={link}>멸균 위탁</Link> : undefined}>
          <ul className="-mb-px grid sm:grid-cols-2 lg:grid-cols-3">
            {d.waiting.map((w) => (
              <li key={w.id} className="flex items-center justify-between gap-3 border-b border-line-soft px-3 py-2.5">
                {/* 번호는 꺾지 않는다. 딸린 값(업체 · 보낸 날 · 배치)은 아랫줄로 (디자인 감사 1) */}
                <span className="min-w-0">
                  <span className="block whitespace-nowrap font-mono text-sm">{w.batch_no}</span>
                  <span className="mt-0.5 block text-xs text-muted">
                    {w.vendor_name} · <span className="tnum">{fmtDate(w.shipped_at)} 보냄{sentDays(w.shipped_at) === '오늘 보냄' ? '' : ` · ${sentDays(w.shipped_at)}`} · {num(w.total)}개</span>
                  </span>
                </span>
                <span className="shrink-0"><Tag tone="info">회수 기다림</Tag></span>
              </li>
            ))}
            {d.packed.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 border-b border-line-soft px-3 py-2.5">
                <span className="min-w-0">
                  <span className="block whitespace-nowrap font-mono text-sm">{p.lot_no}</span>
                  <span className="tnum mt-0.5 block text-xs text-muted">{p.item_code} · {p.batch_no} · {num(p.qty)}개</span>
                </span>
                <span className="shrink-0"><Tag tone="quiet">보낼 것</Tag></span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {d.shippable.length > 0 && (
        <div id="shipping-lots" className="scroll-mt-6">
          <Panel title="지금 출고할 수 있는 로트"
                 action={canShip ? <Link href="/shipping/ship" className={link}>출고</Link> : undefined}>
            <ul className="-mb-px grid sm:grid-cols-2 lg:grid-cols-3">
              {d.shippable.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 border-b border-line-soft px-3 py-2.5">
                  <span className="min-w-0">
                    <span className="block whitespace-nowrap font-mono text-sm">{s.lot_no}</span>
                    <span className="mt-0.5 block text-xs text-muted">{s.item_code}{s.customer_po_no && <> · {s.customer_po_no}</>}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-3">
                    <span className="tnum text-sm">{num(s.ship_left)}개</span>
                    {canShip && <Link href={shipHref(s.customer_id, s.line_id)} className="qd-text-action">출고</Link>}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      )}

      {d.contracts.length > 0 && (
        <Panel title="계약 종료 임박" note="60일 이내 · 지난 것"
               action={canOrders ? <Link href="/shipping/orders" className={link}>수주</Link> : undefined}>
          <ul className="-mb-px grid sm:grid-cols-2 lg:grid-cols-3">
            {d.contracts.map((c) => {
              const left = daysUntilKST(c.contract_until);
              return (
                <li key={c.id} className="flex items-center justify-between gap-3 border-b border-line-soft px-3 py-2.5">
                  <span className="text-sm text-ink">{c.name}</span>
                  <span className={`tnum text-xs ${left !== null && left < 0 ? 'text-danger' : 'text-warn'}`}>
                    {fmtDate(c.contract_until)} · {left !== null && left < 0 ? '종료됨' : dLeft(left, '')}
                  </span>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}
    </PageShell>
  );
}
