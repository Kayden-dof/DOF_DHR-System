import Link from 'next/link';
import { requireUser, blocksScreen } from '@/lib/session';
import Denied from '@/components/denied';
import { isViewerOnly } from '@/lib/roles';
import { canOpen } from '@/lib/access';
import { withUser } from '@/lib/db';
import { loadCalendar } from '@/lib/timeline-db';
import { loadProductionQueue, queueVirtualBatches, orderMaterialCheck } from '@/lib/order-plan-db';
import { loadPurchaseForms, type PurchaseForms } from '@/lib/purchase-forms-db';
import { overviewNeeds, type ReorderAlert } from '@/lib/material-overview';
import type { StockRow } from '@/lib/order-plan-db';
import { daysUntilKST, todayKST } from '@/lib/kst';
import { bandLabel } from '@/lib/fmt';
import { md as mdDay } from '@/lib/timeline';
import { PageShell, StatStrip, type StatItem } from '@/components/shell';
import { statRows, mono } from '@/components/stat-rows';
import { Panel, Empty, Tag, Truncated } from '@/components/ui';
import { SubNav } from '../../nav';
import { MATERIAL_NAV } from '../../sections';
import { NewOrder } from '../orders/order-forms';
import ReceiveForm from '../receive-form';
import { EXPIRY_WARN_SQL } from '@/lib/brand';

export const dynamic = 'force-dynamic';

export const metadata = { title: '자재 개요' };

/* ---------------------------------------------------------------------------
   자재 개요 (구역 대표 화면 · 사용자 2026-11-30)

   «자재 화면에서는 발주 현황 및 입고 현황, 수주에 따른 부족 수량 및 발주 필요 마감일, 그리고 발주 필요한
    경우라면 발주 링크 등.. 발주 편의성이나 입고 편의성을 높여줄수 있는 형태의 첫 화면»

   상태를 늘어놓는 판이 아니라 발주 · 입고 일판이다. 발주 · 입고 창은 발주 탭의 것(NewOrder · ReceiveForm)을
   그대로 이 화면에서 연다.

     발주가 필요한 자재   열린 수주 전부를 생산 차례(lib/production-queue.ts)대로 놓고 수주 등록 창과 같은 셈
                          (order_material_check · 0188)으로 센 모자람 + 최소 재고선 아래 (lib/material-overview.ts)
     입고 기다리는 발주   발주중이고 받은 양이 발주량보다 적은 것. 예정일이 지났으면 지난 날 수
     최근 입고            지난 7일 입고 (원액 제조분 빼고)

   소요 · 부족 탭은 일정에 올린 것만 60일까지 센다 - 기준이 달라 판 머리에 한 줄로 밝힌다.
--------------------------------------------------------------------------- */

interface WaitingPo {
  id: string; po_no: string; qty: string; received: string; expected_at: string | null;
  item_code: string; item_name: string; usage_uom: string; supplier_name: string;
  /** 발주 단위로 낸 발주 (0170) · 그 단위로 받은 양 (0226) */
  order_qty: string | null; order_uom: string | null; received_order: string | null;
}
interface RecentLot {
  id: string; lot_no: string; item_code: string; item_name: string; usage_uom: string;
  qty_received: string; received_on: string; po_no: string | null;
}

const qty = (v: number | string) => Number(v).toLocaleString('ko-KR', { maximumFractionDigits: 3 });
/* 날짜는 일정 화면과 같은 꼴 «12/31 (목)» (세 개요가 같은 말) */
const md = (d: string | null) => (d ? mdDay(d.slice(0, 10)) : '');
/* 남은 날을 사람 말로. 지난 것은 지났다고 적는다 (현황과 같은 말) */
const dLeft = (n: number | null, none: string) =>
  n === null ? none : n < 0 ? `${-n}일 지남` : n === 0 ? '오늘' : `${n}일 남음`;

export default async function MaterialOverview() {
  const user = await requireUser();
  if (blocksScreen(user, '/material/overview')) return <Denied what="자재 개요" need="생산관리자 또는 시스템관리자" />;
  const writable = !isViewerOnly(user.roles) && canOpen('/material/orders', user.seat, user.screens);
  /* 이 사람이 여는 자리로만 길을 낸다 (계정별 배정) */
  const can = (path: string) => canOpen(path, user.seat, user.screens);

  const d = await withUser(user, async (db) => {
    const today = (todayKST()) ?? '';
    /*
     * 수주 셈은 savepoint 안에서 한다. 판 · 시간표 자료가 어긋나 여기서 던져도 발주 · 입고 판은 그린다
     * (일정 화면 «주문에서 계획» 과 같은 규율). 오류는 삼키지 않고 로그에 남긴다.
     */
    let short: StockRow[] | null = null;
    /* 판이 없거나 장당 개수를 몰라 자재를 세지 못한 주문 줄 - 말없이 빼지 않고 밝힌다 */
    let uncounted: string[] = [];
    const alerts = await db.rows<ReorderAlert>(
      `select id, code, name, usage_uom, on_hand, on_order, min_stock, lead_days
         from v_reorder_alert order by code`);
    await db.rows('savepoint overview_needs');
    try {
      const cal = await loadCalendar(db);
      const q = await loadProductionQueue(db, cal, today);
      short = await orderMaterialCheck(db, queueVirtualBatches(q.lines, q.result, today));
      const lineOf = new Map(q.lines.map((l) => [l.lineId, l]));
      uncounted = q.result.lines.filter((o) => o.note && o.batches.length === 0)
        .map((o) => `${lineOf.get(o.lineId)?.poNo ?? ''} ${lineOf.get(o.lineId)?.itemCode ?? ''}`.trim());
      await db.rows('release savepoint overview_needs');
    } catch (e) {
      console.error('자재 개요 - 수주 셈을 읽지 못했습니다', e);
      await db.rows('rollback to savepoint overview_needs');
    }
    return {
      today, failed: short === null, needs: overviewNeeds(short, alerts), uncounted,
      pos: await db.rows<WaitingPo>(
        `select po.id, po.po_no, po.qty, po_received(po.id) as received, po.expected_at::text as expected_at,
                po.order_qty, po.order_uom, po_received_order(po.id) as received_order,
                i.code as item_code, i.name as item_name, i.usage_uom, s.name as supplier_name
           from purchase_order po
           join item i on i.id = po.item_id
           join supplier s on s.id = po.supplier_id
          /* 다 받았는지는 발주 상태가 정한다 - kg 으로 낸 발주는 kg 으로 (sync_po_status · 0226) */
          where po.status = 'ORDERED'
          order by po.expected_at nulls last, po.ordered_at`),
      recent: await db.rows<RecentLot>(
        `select ml.id, ml.lot_no, i.code as item_code, i.name as item_name, i.usage_uom, ml.qty_received,
                to_char(timezone('Asia/Seoul', ml.received_at), 'YYYY-MM-DD') as received_on, po.po_no
           from material_lot ml
           join item i on i.id = ml.item_id
           left join purchase_order po on po.id = ml.purchase_order_id
          where i.type <> 'SOLUTION' and not ml.is_research   -- 0198
            and timezone('Asia/Seoul', ml.received_at)::date > (timezone('Asia/Seoul', now()))::date - 7
          order by ml.received_at desc
          limit 30`),
      recentCount: await db.val<number>(
        `select count(*)::int from material_lot ml join item i on i.id = ml.item_id
          where i.type <> 'SOLUTION' and not ml.is_research   -- 0198
            and timezone('Asia/Seoul', ml.received_at)::date > (timezone('Asia/Seoul', now()))::date - 7`),
      /* 현황 띠 «기한 임박 자재» 와 같은 셈 */
      expiry: await db.one<{ soon: number; gone: number }>(
        `select (select count(*)::int from material_lot
                  where status = 'AVAILABLE' and expiry_date is not null
                    and expiry_date < (timezone('Asia/Seoul', now()))::date + ${EXPIRY_WARN_SQL}) as soon,
                (select count(*)::int from material_lot where status = 'EXPIRED') as gone`),
      forms: writable ? await loadPurchaseForms(db) : null as PurchaseForms | null,
    };
  });

  const needs = d.needs;
  const late = d.pos.filter((p) => p.expected_at && p.expected_at < d.today);
  const soon = (d.expiry?.soon ?? 0) + (d.expiry?.gone ?? 0);
  const f = d.forms;

  const stats: StatItem[] = [
    /* 원료는 두께 구간마다 줄이 갈리지만 품목 수로 센다 */
    { label: '발주 필요', value: new Set(needs.map((n) => n.itemId)).size, unit: '종', href: '#material-needs',
      tone: needs.length > 0 ? 'warn' : undefined,
      detail: statRows(needs.map((n) => ({
        left: mono(n.code), sub: n.name, right: `${qty(n.short)} ${n.uom}`,
      })), '발주할 자재가 없습니다') },
    { label: '입고 기다림', value: d.pos.length, unit: '건', href: '#material-pos',
      detail: statRows(d.pos.map((p) => ({
        left: mono(p.po_no), sub: p.item_name, right: p.expected_at ? md(p.expected_at) : '예정일 없음',
      })), '입고를 기다리는 발주가 없습니다') },
    { label: '입고 지연', value: late.length, unit: '건', href: '#material-pos',
      tone: late.length > 0 ? 'warn' : undefined,
      detail: statRows(late.map((p) => ({
        left: mono(p.po_no), sub: p.item_name, right: dLeft(daysUntilKST(p.expected_at), ''),
      })), '예정일이 지난 발주가 없습니다') },
    { label: '최근 7일 입고', value: d.recentCount ?? d.recent.length, unit: '건', href: can('/material') ? '/material' : undefined,
      detail: statRows(d.recent.map((r) => ({
        left: mono(r.lot_no), sub: r.item_name, right: md(r.received_on),
      })), '지난 7일 입고가 없습니다', d.recentCount ?? undefined) },
    { label: '기한 임박', value: soon, unit: '건', href: can('/material') ? '/material?due=expiry' : undefined,
      tone: (d.expiry?.gone ?? 0) > 0 ? 'danger' : soon > 0 ? 'warn' : undefined },
  ];

  const nothing = needs.length === 0 && d.pos.length === 0 && d.recent.length === 0;

  return (
    <PageShell
      section="자재"
      title="자재 개요"
      lede="수주 · 일정에 모자라는 자재와 입고를 기다리는 발주를 모았습니다. 발주 · 입고는 이 화면에서 바로 합니다."
      action={f ? <NewOrder items={f.items} suppliers={f.suppliers} today={f.today} /> : null}
      nav={<SubNav items={MATERIAL_NAV} />}
      stats={<StatStrip items={stats} />}
    >
      {d.failed && (
        <div className="card border-warn/30 bg-warn-bg px-4 py-3 text-sm text-ink">
          수주 셈을 읽지 못해 재고선 아래 품목만 보입니다. 소요 · 부족 탭에서 일정 기준으로 볼 수 있습니다.
        </div>
      )}

      {d.uncounted.length > 0 && (
        <div className="card border-warn/30 bg-warn-bg px-4 py-3 text-sm text-ink">
          {d.uncounted.join(' · ')} 은 시행 중인 판이 없거나 장당 개수를 몰라 자재를 세지 않았습니다.
        </div>
      )}

      {nothing && !d.failed && (
        <Panel>
          <Empty hint="수주가 들어오거나 재고가 최소 재고선 아래로 내려가면 여기에 나타납니다">
            발주할 자재도, 입고를 기다리는 발주도 없습니다
          </Empty>
        </Panel>
      )}

      {/* 세 표는 같은 열 격자를 쓴다 (사용자 12-16 «표 열 너비 정리해줘. 중구난방» · «너비 맘에 안들어»).
          품목을 모두 첫 열 28% 로 두고, 그 뒤 경계를 46 · 64 · 78 · 92% 에 맞춘다 (.qd-table--grid · colgroup).
          몫으로 나누는 보통 표 규칙은 표마다 글 길이에 따라 열이 서는 자리가 달라 위아래 표가 어긋났다. */}
      {(needs.length > 0 || d.failed) && (
        <div id="material-needs" className="scroll-mt-6">
          <Panel title="발주가 필요한 자재" info="열린 수주 전부를 생산 차례대로 놓고 셉니다"
                 action={can('/material/needs') ? <Link href="/material/needs" className="text-xs font-semibold text-brand hover:underline">소요 · 부족</Link> : undefined}>
            {needs.length === 0 ? (
              <Empty>재고선 아래인 품목이 없습니다</Empty>
            ) : (
              <div className="qd-table-scroll">
                <table className="qd-table qd-table--hangul qd-table--grid">
                  <colgroup><col style={{ width: '28%' }} /><col style={{ width: '9%' }} /><col style={{ width: '9%' }} /><col style={{ width: '9%' }} /><col style={{ width: '9%' }} /><col style={{ width: '14%' }} /><col style={{ width: '14%' }} /><col style={{ width: '8%' }} /></colgroup>
                  <thead>
                    <tr>
                      <th className="th">품목</th>
                      <th className="th text-right">필요</th>
                      <th className="th text-right">재고</th>
                      <th className="th text-right">발주중</th>
                      <th className="th text-right">모자람</th>
                      <th className="th">발주 마감</th>
                      <th className="th">이유</th>
                      <th className="th" />
                    </tr>
                  </thead>
                  <tbody>
                    {needs.map((n) => {
                      const left = daysUntilKST(n.orderBy);
                      const tone = left == null ? '' : left < 0 ? 'text-danger' : left <= 7 ? 'text-warn' : '';
                      return (
                        <tr key={`${n.itemId}|${n.band ?? ''}`}>
                          <td className="td">
                            <div className="text-sm">
                              {n.name}
                              {n.band && <span className="ml-1.5 text-muted">{bandLabel(n.band)}</span>}
                            </div>
                            <div className="font-mono text-xs text-faint">{n.code}</div>
                          </td>
                          <td className="td tnum text-right">{n.need == null ? '-' : `${qty(n.need)} ${n.uom}`}</td>
                          <td className="td tnum text-right">{qty(n.stock)} {n.uom}</td>
                          <td className="td tnum text-right text-muted">{n.onOrder > 0 ? `${qty(n.onOrder)} ${n.uom}` : '-'}</td>
                          <td className="td tnum text-right font-semibold"><span className="text-warn">{qty(n.short)} {n.uom}</span></td>
                          <td className="td">
                            {n.solution ? <Tag tone="warn">자체 제조</Tag> : (
                              <span className={`tnum ${tone}`}>
                                {n.orderBy ? <>{md(n.orderBy)}<span className="block text-xs">{dLeft(left, '')}</span></> : '-'}
                                {n.leadDays == null && <span className="block text-xs text-muted">리드타임 미설정</span>}
                              </span>
                            )}
                          </td>
                          <td className="td">
                            <span className="inline-flex flex-wrap gap-1">
                              {n.reasons.includes('ORDER') && <Tag tone="info">수주 · 일정</Tag>}
                              {n.reasons.includes('MIN') && <Tag tone="quiet">재고선 아래</Tag>}
                            </span>
                          </td>
                          <td className="td whitespace-nowrap text-right">
                            {n.solution ? (
                              can('/production/solution') ? <Link href="/production/solution" className="qd-text-action">원액 제조</Link> : null
                            ) : f ? (
                              <NewOrder items={f.items} suppliers={f.suppliers} today={f.today} label="발주"
                                        presetItem={n.itemId} presetQty={Number(n.short.toFixed(6))} />
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}

      {d.pos.length > 0 && (
        <div id="material-pos" className="scroll-mt-6">
          <Panel title="입고 기다리는 발주" note="입고 예정일이 이른 것부터"
                 action={can('/material/orders') ? <Link href="/material/orders" className="text-xs font-semibold text-brand hover:underline">발주</Link> : undefined}>
            <div className="qd-table-scroll">
              <table className="qd-table qd-table--hangul qd-table--grid">
                <colgroup><col style={{ width: '28%' }} /><col style={{ width: '18%' }} /><col style={{ width: '18%' }} /><col style={{ width: '14%' }} /><col style={{ width: '14%' }} /><col style={{ width: '8%' }} /></colgroup>
                <thead>
                  <tr>
                    <th className="th">품목</th>
                    <th className="th">발주</th>
                    <th className="th">공급자</th>
                    <th className="th text-right">받음 / 발주</th>
                    <th className="th">입고 예정</th>
                    <th className="th" />
                  </tr>
                </thead>
                <tbody>
                  {d.pos.map((p) => {
                    const left = daysUntilKST(p.expected_at);
                    return (
                      <tr key={p.id}>
                        <td className="td">
                          <div className="text-sm">{p.item_name}</div>
                          <div className="font-mono text-xs text-faint">{p.item_code}</div>
                        </td>
                        <td className="td font-mono text-sm">{p.po_no}</td>
                        <td className="td text-sm">{p.supplier_name}</td>
                        {/* kg 으로 낸 발주는 kg 으로 견주고 들어온 장 수를 아래에 (사용자 2026-12-16) */}
                        <td className="td tnum text-right">
                          {p.order_uom ? (
                            <>
                              {qty(p.received_order ?? 0)} / {qty(p.order_qty ?? 0)} {p.order_uom}
                              {Number(p.received) > 0 && <span className="block text-xs text-faint">{qty(p.received)} {p.usage_uom} 들어옴</span>}
                            </>
                          ) : <>{qty(p.received)} / {qty(p.qty)} {p.usage_uom}</>}
                        </td>
                        <td className={`td tnum ${left != null && left < 0 ? 'text-warn' : ''}`}>
                          {p.expected_at ? <>{md(p.expected_at)}<span className="block text-xs">{dLeft(left, '')}</span></> : <span className="text-faint">예정일 없음</span>}
                        </td>
                        {/* 입고 · 라벨 인쇄는 위아래로 - 좁은 끝 열 밖으로 밀려 표가 옆으로 굴러가지 않게 (사용자 2026-12-16) */}
                        <td className="td text-right">
                          {f && (
                            <div className="flex flex-col items-end gap-1">
                              <ReceiveForm items={f.receiveItems} suppliers={f.suppliers} orders={f.receiveOrders}
                                           today={f.today} presetPo={p.id} label="입고" />
                            </div>
                          )}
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

      <Truncated shown={d.recent.length} cap={30} hint="지난 7일 입고 전부는 자재 › 재고에서 보십시오" />

      {d.recent.length > 0 && (
        <Panel title="최근 입고" note="지난 7일"
               action={can('/material') ? <Link href="/material" className="text-xs font-semibold text-brand hover:underline">입고 · 로트</Link> : undefined}>
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul qd-table--grid">
              <colgroup><col style={{ width: '28%' }} /><col style={{ width: '18%' }} /><col style={{ width: '18%' }} /><col style={{ width: '14%' }} /><col style={{ width: '22%' }} /></colgroup>
              <thead>
                <tr>
                  <th className="th">품목</th>
                  <th className="th">로트</th>
                  <th className="th">발주</th>
                  <th className="th text-right">수량</th>
                  <th className="th">입고일</th>
                </tr>
              </thead>
              <tbody>
                {d.recent.map((r) => (
                  <tr key={r.id}>
                    <td className="td">
                      <div className="text-sm">{r.item_name}</div>
                      <div className="font-mono text-xs text-faint">{r.item_code}</div>
                    </td>
                    <td className="td font-mono text-sm">
                      <Link href={`/material?q=${encodeURIComponent(r.lot_no)}`} className="hover:underline">{r.lot_no}</Link>
                    </td>
                    <td className="td font-mono text-sm">{r.po_no ?? <span className="text-faint">-</span>}</td>
                    <td className="td tnum text-right">{qty(r.qty_received)} {r.usage_uom}</td>
                    <td className="td tnum">{md(r.received_on)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </PageShell>
  );
}
