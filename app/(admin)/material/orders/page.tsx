import Link from 'next/link';
import { requireUser, blocksScreen } from '@/lib/session';
import Denied from '@/components/denied';
import { isViewerOnly } from '@/lib/roles';
import { withUser } from '@/lib/db';
import { loadPurchaseForms } from '@/lib/purchase-forms-db';
import { PageShell } from '@/components/shell';
import { SubNav } from '../../nav';
import { MATERIAL_NAV } from '../../sections';
import { fmtDate, num } from '@/lib/fmt';
import { Panel, Empty, Tag, ListSearch, Truncated } from '@/components/ui';
import { NewOrder, EditOrder, CancelOrder, RestoreOrder, type OrderRow } from './order-forms';
import ReceiveForm from '../receive-form';
import { RowMenu } from '@/components/row-menu';

export const dynamic = 'force-dynamic';

/*
 * 탭 제목. 화면을 여럿 열어 견주는 일이 있으므로 (사용자 요청) 탭마다 다른
 * 이름이 붙어야 한다. 전부 "DOF DHR" 이면 탭을 여러 개 열어도 어느 것이
 * 무엇인지 알 수 없어 여는 의미가 없다.
 */
export const metadata = { title: '발주' };

const STATUS: Record<string, { label: string; tone: string }> = {
  ORDERED: { label: '발주중', tone: 'info' },
  RECEIVED: { label: '입고 완료', tone: 'ok' },
  CANCELLED: { label: '취소', tone: 'faint' },
};

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ item?: string; qty?: string; q?: string }> }) {
  const user = await requireUser();
  /* 열람자에게 열어 둔 화면이 아니다. 주소를 직접 쳐도 들어가지 못한다 */
  if (blocksScreen(user, '/material/orders')) return <Denied what="이 화면" need="생산관리자 또는 시스템관리자" />;

  /* 순수 열람자면 쓰기 단추를 아예 그리지 않는다 */
  const viewer = isViewerOnly(user.roles);
  const sp = await searchParams;
  const q = (sp.q || '').trim() || null;

  const d = await withUser(user, async (db) => ({
    orders: await db.rows<OrderRow>(
      `select po.id, po.po_no, po.qty, po.unit_price, po.ordered_at, po.expected_at,
              po.total_amount, po.order_qty, po.order_uom,
              po.doc_no, po.doc_on::text as doc_on, po.doc_amount, po.doc_note,
              po.status, i.code as item_code, i.name as item_name, i.usage_uom,
              s.name as supplier_name, s.status as supplier_status, u.full_name as ordered_by_name,
              (select count(*)::int from material_lot ml where ml.purchase_order_id = po.id) as lot_count,
              po_received(po.id) as received, po_received_order(po.id) as received_order
         from purchase_order po
         join item i on i.id = po.item_id
         join supplier s on s.id = po.supplier_id
         join app_user u on u.id = po.ordered_by
        where ($1::text is null
               or po.po_no ilike concat('%', $1::text, '%')
               or i.code ilike concat('%', $1::text, '%')
               or i.name ilike concat('%', $1::text, '%')
               or s.name ilike concat('%', $1::text, '%')
               or po.doc_no ilike concat('%', $1::text, '%'))
        order by po.ordered_at desc, po.po_no desc
        limit 200`, [q]),
    /* 발주 · 입고 창의 자료 - 자재 개요와 같은 질의 (lib/purchase-forms-db.ts) */
    ...(await loadPurchaseForms(db)),
    alerts: await db.rows<{ id: string; code: string; name: string; usage_uom: string;
      on_hand: string; on_order: string; min_stock: string; lead_days: number | null }>(
      `select id, code, name, usage_uom, on_hand, on_order, min_stock, lead_days
         from v_reorder_alert order by code`),
  }));

  /*
   * 소요 · 부족 화면에서 넘어온 주소 (?item=&qty=). 발주할 수 있는 품목이고 수량이
   * 0 보다 클 때만 받는다. 아니면 평소 화면 그대로다.
   */
  const askQty = Number(sp.qty);
  const preset = sp.item && d.items.some((i) => i.id === sp.item) && askQty > 0 && Number.isFinite(askQty)
    ? { item: sp.item, qty: askQty } : null;

  return (
    <PageShell
      section="자재"
      title="발주"
      lede="발주중 수량은 최소 재고선 알림에 반영되어 같은 자재로 알림이 반복되지 않습니다."
      action={viewer ? null : (<NewOrder items={d.items} suppliers={d.suppliers} today={d.today ?? ''}
                                         presetItem={preset?.item} presetQty={preset?.qty} autoOpen={!!preset} />)}
      nav={<SubNav items={MATERIAL_NAV} />}
    >

      {d.alerts.length > 0 && (
        <Panel title="최소 재고선 아래" info="보유 + 발주중이 기준선에 못 미치는 품목">
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul">
              <thead>
                <tr>
                  <th className="th">품목</th>
                  <th className="th text-right">보유</th>
                  <th className="th text-right">발주중</th>
                  <th className="th text-right">기준선</th>
                  <th className="th text-right">부족</th>
                  <th className="th text-right">리드타임</th>
                  {!viewer && <th className="th" />}
                </tr>
              </thead>
              <tbody>
                {d.alerts.map((a) => {
                  const short = Number(a.min_stock) - Number(a.on_hand) - Number(a.on_order);
                  return (
                  <tr key={a.id}>
                    <td className="td">
                      <div className="text-sm">{a.name}</div>
                      <div className="font-mono text-xs text-faint">{a.code}</div>
                    </td>
                    <td className="td tnum text-right">{num(a.on_hand)} {a.usage_uom}</td>
                    <td className="td tnum text-right text-muted">{num(a.on_order)}</td>
                    <td className="td tnum text-right text-muted">{num(a.min_stock)}</td>
                    <td className="td tnum text-right font-semibold text-warn">
                      {short}
                    </td>
                    <td className="td tnum text-right text-muted">
                      {a.lead_days ? `${a.lead_days}일` : ''}
                    </td>
                    {/*
                      * 모자란 줄에서 바로 발주로 간다 (UI/UX 검수 2026-11-11). 품목과
                      * 모자란 양을 채운 채 열린다. 발주할 수 없는 품목(완제품 · 원액)
                      * 이면 단추를 내지 않는다.
                      */}
                    {!viewer && (
                      <td className="td text-right">
                        {d.items.some((i) => i.id === a.id) && (
                          <NewOrder items={d.items} suppliers={d.suppliers} today={d.today ?? ''}
                                    presetItem={a.id} presetQty={short} label="발주" />
                        )}
                      </td>
                    )}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <Truncated shown={d.orders.length} cap={200} hint="찾는 발주가 없으면 발주번호 · 품목 · 공급자 · 기안 번호로 검색하십시오" />

      <Panel title="발주 목록"
             action={<ListSearch q={q} label="발주 찾기" placeholder="발주번호 · 품목 · 공급자 · 기안" />}>
        {d.orders.length === 0 ? (
          q ? <Empty hint="검색어를 지워 보십시오">찾는 발주가 없습니다</Empty> :
          <Empty hint="오른쪽 위 발주 등록에서 품목과 공급자를 골라 넣습니다">
            등록된 발주가 없습니다
          </Empty>
        ) : (
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul" data-grow="2">
              <thead>
                <tr>
                  <th className="th">발주번호</th>
                  <th className="th">품목</th>
                  <th className="th">공급자</th>
                  <th className="th text-right">수량</th>
                  <th className="th text-right">입고</th>
                  <th className="th text-right">단가 · 금액</th>
                  <th className="th">발주일</th>
                  <th className="th">입고 예정</th>
                  <th className="th">상태</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody>
                {d.orders.map((o) => {
                  const st = STATUS[o.status] ?? { label: o.status, tone: 'quiet' };
                  return (
                    <tr key={o.id}>
                      <td className="td font-mono font-semibold">{o.po_no}</td>
                      <td className="td">
                        <div className="text-sm">{o.item_name}</div>
                        <div className="font-mono text-xs text-faint">{o.item_code}</div>
                      </td>
                      <td className="td ">
                        {o.supplier_name}
                        {/* 미승인 공급자는 승인하는 자리로 바로 (사용자 2026-11-25 «승인하는 버튼 어디있는데») */}
                        {o.supplier_status && o.supplier_status !== 'APPROVED' && (
                          <Link href="/settings/suppliers" className="ml-1.5 text-xs font-semibold text-warn underline">
                            미승인 · 승인하기
                          </Link>
                        )}
                      </td>
                      {/*
                        * 발주 단위로 낸 발주는 발주서의 수량이 먼저다 (0170). 무게로 사는 자재(kg)의 장 수는
                        * 발주 때 적은 환산의 어림이고, 마감도 kg 으로 한다 (0226 · 사용자 2026-12-16)
                        */}
                      <td className="td tnum text-right">
                        {o.order_uom ? (
                          <>
                            {num(o.order_qty)} {o.order_uom}
                            <div className="text-xs text-faint">어림 {num(o.qty)} {o.usage_uom}</div>
                          </>
                        ) : <>{num(o.qty)} {o.usage_uom}</>}
                      </td>
                      {/*
                        * 얼마나 들어왔는지를 줄에서 바로 보인다. 전에는 상태
                        * 조각 하나뿐이라, 절반 들어온 발주와 다 들어온 발주가
                        * 같아 보였다.
                        */}
                      <td className="td tnum text-right">
                        {Number(o.received) > 0 && o.order_uom ? (
                          <>
                            {num(o.received_order)} {o.order_uom}
                            {o.status === 'ORDERED' && Number(o.received_order) < Number(o.order_qty) && (
                              <span className="ml-1 text-xs text-warn">
                                남은 {num(Number(o.order_qty) - Number(o.received_order))} {o.order_uom}
                              </span>
                            )}
                            <div className="text-xs text-faint">{num(o.received)} {o.usage_uom}</div>
                          </>
                        ) : Number(o.received) > 0 ? (
                          <>
                            {num(o.received)}
                            {Number(o.received) < Number(o.qty) && (
                              <span className="ml-1 text-xs text-warn">
                                남은 {num(Number(o.qty) - Number(o.received))}
                              </span>
                            )}
                          </>
                        ) : <span className="text-faint">0</span>}
                      </td>
                      <td className="td tnum text-right text-muted">
                        <PoAmount o={o} />
                      </td>
                      <td className="td tnum ">{fmtDate(o.ordered_at)}</td>
                      <td className="td tnum text-muted">{fmtDate(o.expected_at)}</td>
                      <td className="td">
                        <Tag tone={st.tone}>{st.label}</Tag>
                        {/* 로트 조각은 상태 아래로 - 옆에 두면 끝 열(입고 등록 · 고치기 · 취소)이 표 밖으로 밀려 안 보였다 (사용자 12-21) */}
                        {o.lot_count > 0 && <div className="mt-1"><Tag tone="quiet">로트 {o.lot_count}</Tag></div>}
                      </td>
                      {/*
                        * 발주 줄에서 바로 입고로 간다 (사용자 결정 2026-09-08).
                        *
                        * 전에는 취소 단추 하나뿐이라 "이거 들어왔다" 를 여기서
                        * 시작할 수 없었다. 자재 로트 화면으로 건너가 입고 등록을
                        * 열고 거기서 이 발주를 다시 찾아야 했다.
                        */}
                      {/*
                        * 단추는 낱말 안에서 꺾지 않는다(«입고 / 등록» 꼴 · 사용자 12-21 «표기 상태 왜이래?»). 늘 쓰는 «입고 등록» 만
                        * 세우고 고치기 · 취소는 «관리» 안에 묶는다 (디자인 감사 9 · 2026-12-23) - 셋을 위아래로 세우니 줄이 130px 이었다.
                        */}
                      <td className="td text-right [&_button]:!whitespace-nowrap">
                        {o.status === 'ORDERED' && !viewer && (
                          <span className="dhr-row-acts">
                            <ReceiveForm items={d.receiveItems} suppliers={d.suppliers}
                                         orders={d.receiveOrders} today={d.today ?? ''}
                                         presetPo={o.id} label="입고 등록" />
                            <RowMenu label="관리">
                              <EditOrder o={o} />
                              <CancelOrder id={o.id} poNo={o.po_no} />
                            </RowMenu>
                          </span>
                        )}
                        {/* 다 받은 발주도 단가 · 발주서 금액은 고친다 - 이은 로트 단가가 따라간다 (사용자 2026-12-18) */}
                        {o.status === 'RECEIVED' && !viewer && <EditOrder o={o} />}
                        {/* 잘못 취소한 발주를 되살린다 (0189 · 사용자 2026-11-30) */}
                        {o.status === 'CANCELLED' && !viewer && <RestoreOrder id={o.id} poNo={o.po_no} />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </PageShell>
  );
}

/*
 * 발주의 단가 · 금액 칸 (0195 · 사용자 2026-11-30 «둘 다 남기기»). 구매 발주서 금액이 없으면 지금처럼 기안 단가 · 총액,
 * 있으면 기안 금액과 발주서 금액을 나란히 두고 그 차이를 적는다. 발주서가 더 크면 할인이라 하지 않는다.
 */
function PoAmount({ o }: { o: OrderRow }) {
  if (o.doc_amount == null) {
    return (
      <>
        <UnitPrice o={o} />
        {o.total_amount && <div className="text-xs text-faint">총액 {num(o.total_amount)}</div>}
      </>
    );
  }
  const doc = Number(o.doc_amount);
  const plan = o.total_amount ? Number(o.total_amount)
    : o.unit_price ? Number(o.unit_price) * Number(o.qty) : null;
  const gap = plan === null ? 0 : Math.round(plan - doc);
  return (
    <>
      {plan !== null && <div className="text-xs text-faint">기안 {num(Math.round(plan))}</div>}
      <div className="font-semibold text-ink">발주서 {num(doc)}</div>
      {gap > 0 && <div className="text-xs text-ok">할인 {num(gap)} ({Math.round(gap / plan! * 100)}%)</div>}
      {gap < 0 && <div className="text-xs text-warn">기안보다 {num(-gap)} 큼</div>}
      {o.doc_no && (
        <div className="font-mono text-xs text-faint" title={o.doc_note ?? undefined}>
          {o.doc_no}{o.doc_on && <div>{fmtDate(o.doc_on)}</div>}
        </div>
      )}
    </>
  );
}

/*
 * 단가에 단위를 붙인다 (사용자 2026-12-18 «단가가 1g 당 단가로 들어가는거 같은데»). 전에는 숫자만 있어 g 당인지
 * kg 당인지 알 수 없었다. 발주 단위로 낸 발주는 그 단위 당 값을 먼저, 사용 단위 당 값을 아래에 둔다.
 */
function UnitPrice({ o }: { o: OrderRow }) {
  if (!o.unit_price) return null;
  const per = Number(o.unit_price);
  if (o.order_uom && Number(o.order_qty) > 0) {
    const perOrder = per * Number(o.qty) / Number(o.order_qty);
    return (
      <>
        <div>{num(Math.round(perOrder * 100) / 100)} 원/{o.order_uom}</div>
        <div className="text-xs text-faint">{num(Math.round(per * 10000) / 10000)} 원/{o.usage_uom}</div>
      </>
    );
  }
  return <div>{num(per)} 원/{o.usage_uom}</div>;
}
