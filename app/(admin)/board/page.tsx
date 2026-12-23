import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireUser, hasRole } from '@/lib/session';
import { withUser } from '@/lib/db';
import { fmtDate, num, chem } from '@/lib/fmt';
import { md } from '@/lib/timeline';
import { PageShell, StatStrip, type StatItem } from '@/components/shell';
import { statRows as rows, mono } from '@/components/stat-rows';
import { Panel, Empty, Tag, Progress } from '@/components/ui';
import { Table, Th, Td, IdCell, TwoLine, ActionTh, RowLink } from '@/components/table';
import { openBatches } from '@/lib/production-db';
import { WO_STATUS_LABEL } from '@/lib/forms';
import { SubNav } from '../nav';
import { boardNav } from '../sections';
import { canOpen } from '@/lib/access';
import { CONTRACTS_SQL, type CustomerContract } from '@/lib/customer-contract';
import { CUSTOMER_MONTHLY_SQL, groupByCustomer, type CustomerMonthRow } from '@/lib/customer-monthly';
import { InfoLine } from '@/components/info-tip';
import MonthCharts from '@/components/month-charts';
import { monthFlow } from '@/lib/month-flow';
import { todayKST } from '@/lib/kst';

export const dynamic = 'force-dynamic';

export const metadata = { title: '경영 현황' };

/* ---------------------------------------------------------------------------
   경영 현황

   ── 읽는 순서가 곧 화면 순서다 ────────────────────────────────────────────
   가까운 것부터 먼 것으로 내려간다 (사용자 요청).

     오늘    지금 무슨 일이 있었나
     이번 주 이번 주가 어떻게 흘러왔나. 날마다 한 줄
     달별    지난 달들과 견주어 어디쯤인가

   같은 표를 세 벌 두지 않는다. 기간마다 궁금한 것이 다르다. 오늘은 무엇이
   나왔는지 (제품별), 이번 주는 흐름이 (날마다), 달은 견주는 것이 (달마다).

   ── 재단 전과 후를 더하지 않는다 ──────────────────────────────────────────
   재단 전은 장이고 재단 후는 개다 (0047). 한 장에서 여러 개가 나오므로 더하면
   뜻을 잃는다. 열을 나누고 머리에 단위를 적는다.

   ── 불량률의 정의 ─────────────────────────────────────────────────────────
   품질이 정한 정의를 그대로 쓴다 (사용자).

     발생 = 재작업 + 특채 + 불량
     불량 = 재작업을 했는데도 제품이 되지 못한 수량
     불량률 = 불량 ÷ 생산 · 재작업률 = 재작업 ÷ 생산

   시스템이 무엇을 불량으로 볼지 정하지 않는다. 사람이 서면으로 정한 결과가
   적히고 여기서는 세기만 한다 (§1).
--------------------------------------------------------------------------- */

interface DayRow {
  made_on: string; item_code: string; item_name: string;
  product_code: string | null; product_name: string | null;
  lots: number; produced: number; sampled: number; available: number;
}
interface Bucket {
  period: string; bucket: string;
  lots: number; produced: number; sampled: number; shipped: number;
  rework: number; concession: number; scrap: number; found: number;
  scrap_pct: string | null; rework_pct: string | null;
  sheets: number; sheet_scrap: number; sheet_rework: number;
  sheet_scrap_pct: string | null;
  spend: string;
}
type Search = Promise<{ sn?: string }>;

/* 진행 중인 수주의 줄 하나 (0159 · 0173) */
interface OrderLine {
  order_id: string; customer_po_no: string; customer_name: string;
  ship_by: string | null; days_left: number | null;
  code: string; name: string; qty: number; shipped: number; left_qty: number;
  batches: string | null;
}

/* 달별 수입 · 지출 (v_board_money · 0178) */
interface Money {
  month: string; shipped_qty: number; revenue: string; unpriced_qty: number;
  shipped_cost: string; made_material: string; made_conv: string; spend: string;
  /** 요청 대장의 인계 (0213). 연구용 몫은 수량만 따로 */
  handed_qty: number; handed_rs_qty: number; handed_cost: string;
}

interface ItemCost {
  item_code: string; item_name: string; spec: string;
  qty: number; shared_cost: string; own_cost: string;
}

export default async function BoardPage({ searchParams }: { searchParams: Search }) {
  const user = await requireUser();
  /* 제조번호 찾기는 추적 보고서가 그린다 (사용자 2026-11-27). 옛 주소로 오면 그리로 */
  const sn = ((await searchParams).sn || '').trim();
  if (sn) redirect(`/print/trace?sn=${encodeURIComponent(sn)}`);
  /*
   * 거래처 계약은 수주 화면을 여는 사람에게만 낸다 (사용자 2026-11-30 «경영에 뜨게»). 계약 단가는 돈 이야기라
   * 수주를 못 여는 품질책임자에게는 원가 탭처럼 보이지 않게 한다.
   */
  const canOrders = canOpen('/shipping/orders', user.seat, user.screens);

  const d = await withUser(user, async (db) => ({
    today: todayKST(),
    weekFrom: await db.val<string>(
      `select date_trunc('week', timezone('Asia/Seoul', now()))::date::text`),

    /* 일 · 주 · 달을 한 뷰에서 가져온다. 같은 셈이 세 벌이 되지 않게 (0048) */
    buckets: await db.rows<Bucket>(
      `select period, bucket::text as bucket, lots, produced, sampled, shipped,
              rework, concession, scrap, found,
              scrap_pct::text as scrap_pct, rework_pct::text as rework_pct,
              sheets, sheet_scrap, sheet_rework,
              sheet_scrap_pct::text as sheet_scrap_pct, spend::text as spend
         from v_board_period
        where bucket >= (timezone('Asia/Seoul', now()))::date - 400
        order by bucket desc`),

    /* 오늘은 무엇이 나왔는지가 궁금하다 */
    days: await db.rows<DayRow>(
      `select made_on::text as made_on, item_code, item_name,
              product_code, product_name, lots, produced, sampled, available
         from v_output_daily
        where made_on >= (timezone('Asia/Seoul', now()))::date - 30
        order by made_on desc, item_code`),
    todayLots: await db.rows<{ lot_no: string; item_code: string; produced: number }>(
      `select pl.lot_no, i.code as item_code, pl.qty_produced as produced
         from product_lot pl join item i on i.id = pl.item_id
        where pl.manufactured_on = (timezone('Asia/Seoul', now()))::date
          and not pl_is_research(pl.id)   -- 연구용 샘플은 경영 현황에 넣지 않는다 (0197)
        order by i.code`),
    /* 이번 주 출고를 출고일마다 (사용자 2026-11-26 «이번주 며칠날 몇개씩 나갔는지») */
    weekShip: await db.rows<{ day: string; qty: number; customers: string }>(
      `select sh.shipped_at::text as day, sum(sh.qty)::int as qty,
              string_agg(distinct sh.customer_name, ' · ') as customers
         from shipment sh
        where sh.shipped_at >= date_trunc('week', timezone('Asia/Seoul', now()))::date
        group by sh.shipped_at
        order by sh.shipped_at`),

    /* 부적합 내역. 어디서 발견했는지가 함께 온다 (0047) */
    nc: await db.rows<{
      made_on: string; lot_no: string; outcome: string; qty: number;
      reason_code: string; op_name: string | null; concession_doc_no: string | null;
    }>(
      `select pl.manufactured_on::text as made_on, pl.lot_no,
              n.outcome::text as outcome, n.qty, n.reason_code,
              o.name as op_name, n.concession_doc_no
         from product_nonconformity n
         join product_lot pl on pl.id = n.product_lot_id
         left join dmr_operation o on o.id = n.operation_id
        where pl.manufactured_on >= (timezone('Asia/Seoul', now()))::date - 40
          and not pl_is_research(pl.id)   -- 0197
          and n.cancelled_at is null      -- 취소한 기록은 뺀다 (0218)
        order by pl.manufactured_on desc, pl.lot_no`),
    wipNc: await db.rows<{
      batch_no: string; op_name: string; outcome: string;
      sheets: number; reason_code: string;
    }>(
      `select wo.batch_no, v.op_name, v.outcome, v.sheets, v.reason_code
         from v_wo_wip_nc v
         join work_order wo on wo.id = v.work_order_id
        where (timezone('Asia/Seoul', wo.issued_at))::date
              >= (timezone('Asia/Seoul', now()))::date - 40
          and not wo_is_research(wo.id)   -- 0197
        order by wo.batch_no, v.seq`),

    spendItems: await db.rows<{ code: string; name: string; won: string }>(
      `select code, name, amount::text as won from v_material_spend
        where month = date_trunc('month', (timezone('Asia/Seoul', now()))::date)
        order by amount desc limit 8`),
    /*
     * 발주 중이라 아직 지출에 들지 않은 금액 (사용자 2026-11-26). 자재 지출은 입고 금액이라
     * 낸 발주가 들어오기 전까지는 0 이다. 남은 수량 x 발주의 쓰는 개당 값 (발주서 금액이 있으면 그것,
     * 없으면 기안 단가 · 총액 ÷ 수량 - po_price · 0195).
     */
    pendingPo: await db.rows<{ po_no: string; name: string; won: string | null }>(
      `select po.po_no, i.name,
              round(greatest(po.qty - po_received(po.id), 0) * po_price(po.id))::text as won
         from purchase_order po join item i on i.id = po.item_id
        where po.status = 'ORDERED' and po.qty > po_received(po.id)
        order by po.ordered_at desc, po.po_no desc`),

    /*
     * 진행 중인 수주 (사용자 결정 2026-11-27 · 경영 화면 점검). 첫 수주가 어디까지 왔는지가 경영의 첫
     * 물음이다. 잣대는 수주 화면 · 현황의 «출고할 수주» 와 같다 - 접수 · 일부 출고. 취소한 줄은 뺀다.
     * 남은 날은 출고 마감일로만 센다 (0173).
     */
    orders: await db.rows<OrderLine>(
      `select o.id as order_id, o.customer_po_no, c.name as customer_name,
              o.ship_by::text as ship_by,
              (o.ship_by - (timezone('Asia/Seoul', now()))::date)::int as days_left,
              i.code, i.name, l.qty, so_line_shipped(l.id) as shipped, so_line_left(l.id) as left_qty,
              /* 취소한 배치는 뺀다 - 덮인 개수(so_line_covered)와 같은 모집단 (연결 감사 3-8) */
              (select string_agg(wo.batch_no, ', ' order by wo.batch_no)
                 from work_order_so_line w join work_order wo on wo.id = w.work_order_id
                where w.sales_order_line_id = l.id and w.unlinked_at is null and wo.status <> 'CANCELLED') as batches
         from sales_order o
         join customer c on c.id = o.customer_id
         join sales_order_line l on l.sales_order_id = o.id and l.cancelled_at is null
         join item i on i.id = l.item_id
        where so_status(o.id) in ('OPEN', 'PARTIAL')
        order by o.ship_by nulls last, o.ordered_on, o.customer_po_no, l.seq, i.code`),

    /*
     * 공정 진행 중인 배치 (사용자 2026-12-21 «생산 배치별 % 현황 · 지금 공정 진행중인 배치에 대해서만»).
     * 셈은 현황 · 생산 개요의 «진행 중인 배치» 와 같은 질의 (lib/production-db) - 끝난 공정 ÷ 전체 공정.
     * 발행만 하고 아직 착수 전인 배치와 연구용 샘플(0197)은 아래에서 뺀다.
     */
    batches: await openBatches(db, 200),

    /*
     * 이번 달 생산을 배치로 나눈다 (사용자 2026-12-23 «이번주 생산 이번달 생산 같은거에 배치를 구분해서»).
     * 모집단은 v_board_period 의 «생산» 과 같다 - 제조일 기준 제품 로트, 연구용 빼고 (0197). 그래서 배치별 합이
     * 숫자 띠의 생산 개수와 같다. 날짜를 남겨 이번 주는 화면에서 거른다 (이번 주가 지난달에 걸쳐도 되게 넉넉히).
     */
    madeByBatch: await db.rows<{ made_on: string; wo_id: string | null; batch_no: string | null;
                                 item_code: string; lots: number; produced: number }>(
      `select pl.manufactured_on::text as made_on, wo.id::text as wo_id, wo.batch_no, i.code as item_code,
              count(*)::int as lots, sum(pl.qty_produced)::int as produced
         from product_lot pl
         join item i on i.id = pl.item_id
         left join work_order wo on wo.id = pl.work_order_id
        where pl.manufactured_on >= least(date_trunc('month', timezone('Asia/Seoul', now()))::date,
                                          date_trunc('week', timezone('Asia/Seoul', now()))::date)
          and not pl_is_research(pl.id)
        group by 1, 2, 3, 4`),

    /*
     * 이번 달 발행한 작업 지시 (사용자 2026-12-23 «작업지시서 발행 갯수»). 발행일은 지시번호 날짜와 같은 잣대
     * (WO-YYMMDD = 발행한 날 · 12-17). 취소한 지시와 연구용(0197)은 뺀다
     */
    issued: await db.rows<{ id: string; wo_no: string; batch_no: string; status: string; item_code: string; issued_on: string }>(
      `select wo.id::text, wo.wo_no, wo.batch_no, wo.status::text as status, i.code as item_code,
              (timezone('Asia/Seoul', wo.issued_at))::date::text as issued_on
         from work_order wo
         join device_master dm on dm.id = wo.device_master_id
         join item i on i.id = dm.item_id
        where (timezone('Asia/Seoul', wo.issued_at))::date >= date_trunc('month', timezone('Asia/Seoul', now()))::date
          and wo.status <> 'CANCELLED'
          and not wo_is_research(wo.id)
        order by wo.issued_at, wo.wo_no`),

    /* 거래처 계약 (0184). 셈은 lib/customer-contract 한 곳 (시험 47) */
    contracts: canOrders ? await db.rows<CustomerContract>(CONTRACTS_SQL) : [],

    /*
     * 거래처별 달별 주문 · 출고 (사용자 2026-12-15 «업체별 매출 금액 및 주문량에 대한 매월 데이터»).
     * 거래처마다의 금액이라 계약처럼 수주를 여는 사람에게만 낸다. 셈은 lib/customer-monthly 한 곳 (시험 89)
     */
    customerMonths: canOrders ? await db.rows<CustomerMonthRow>(CUSTOMER_MONTHLY_SQL) : [],

    /*
     * 달별 수입 · 지출 (사용자 2026-11-27 «출고기준으로 수입을 잡아야» · «생산에 따른 자재지출과 발주 입고에
     * 따른 자재 지출이 구분되어야»). 셈은 v_board_money 한 곳에서 (0178).
     */
    money: await db.rows<Money>(
      `select month::text as month, shipped_qty, revenue::text as revenue, unpriced_qty,
              shipped_cost::text as shipped_cost, made_material::text as made_material,
              made_conv::text as made_conv, spend::text as spend,
              handed_qty, handed_rs_qty, handed_cost::text as handed_cost
         from v_board_money
        where month >= date_trunc('month', timezone('Asia/Seoul', now()))::date - interval '11 months'
        order by month desc`),
    /* 이번 달 출고 금액의 내역. 출고 한 건마다 주문 줄 단가로 */
    monthShip: await db.rows<{ day: string; lot_no: string; customer: string; qty: number; won: string | null }>(
      `select sh.shipped_at::text as day, pl.lot_no, sh.customer_name as customer, sh.qty,
              round(sh.qty * l.unit_price * (l.qty - l.free_qty) / l.qty)::text as won
         from shipment sh
         join product_lot pl on pl.id = sh.product_lot_id
         left join sales_order_line l on l.id = sh.sales_order_line_id
        where sh.shipped_at >= date_trunc('month', timezone('Asia/Seoul', now()))::date
        order by sh.shipped_at, pl.lot_no`),

    /*
     * 제품코드별 자재 원가 (사용자 요청). 배분과 반올림은 v_item_cost 가
     * 한 번만 한다 - 화면이 각자 나누면 갈라진다 (§10).
     */
    itemCost: await db.rows<ItemCost>(
      `select item_code, item_name, spec_label(item_code) as spec,
              sum(qty)::int                as qty,
              sum(shared_cost)::numeric    as shared_cost,
              sum(own_cost)::numeric       as own_cost
         from v_item_cost
        group by 1, 2, 3
        order by 1`),
  }));

  const today = d.today ?? '';
  /* 공정 진행 중 = 진행 중 · 재단 완료. 발행(착수 전)은 0% 라 «진행» 이 아니다. 배치번호 차례로 */
  const running = d.batches
    .filter((b) => (b.status === 'IN_PROCESS' || b.status === 'CUT') && b.purpose !== 'RND')
    .sort((a, b) => a.batch_no.localeCompare(b.batch_no));
  const canProd = canOpen('/production', user.seat, user.screens);
  const customers = groupByCustomer(d.customerMonths);
  const weekFrom = d.weekFrom ?? '';
  const thisMonth = today.slice(0, 7);

  /* 기간 안의 생산을 배치마다 합친다 - 배치번호 차례 */
  const byBatch = (from: string, until?: string) => {
    const m = new Map<string, { batch_no: string; item_code: string; lots: number; produced: number }>();
    for (const r of d.madeByBatch) {
      if (r.made_on < from || (until && r.made_on.slice(0, 7) !== until)) continue;
      const key = r.wo_id ?? `-${r.item_code}`;
      const x = m.get(key) ?? { batch_no: r.batch_no ?? '배치 없음', item_code: r.item_code, lots: 0, produced: 0 };
      x.lots += r.lots; x.produced += r.produced;
      m.set(key, x);
    }
    return [...m.values()].sort((a, b) => a.batch_no.localeCompare(b.batch_no));
  };
  const weekBatches = byBatch(weekFrom);
  const monthBatches = byBatch(`${thisMonth}-01`, thisMonth);
  const batchRows = (list: ReturnType<typeof byBatch>, empty: string) => rows(list.map((b) => ({
    left: <b className="font-mono">{b.batch_no}</b>, sub: `${b.item_code} · 제조번호 ${b.lots}건`,
    right: `${num(b.produced)}개`,
  })), empty);
  /* 생산 띠의 단위 옆에 배치 수를 붙인다 - «120 개 · 2배치» */
  const batchUnit = (n: number) => (n > 0 ? `개 · ${n}배치` : '개');
  const issuedWeek = d.issued.filter((w) => w.issued_on >= weekFrom).length;

  const pick = (period: string, bucket: string) =>
    d.buckets.find((b) => b.period === period && b.bucket === bucket);
  const list = (period: string, n: number) =>
    d.buckets.filter((b) => b.period === period).slice(0, n);

  const day = pick('day', today);
  const week = pick('week', weekFrom);
  const month = d.buckets.find(
    (b) => b.period === 'month' && b.bucket.slice(0, 7) === thisMonth);

  const todayRows = d.days.filter((r) => r.made_on === today);
  /*
   * 숫자와 단위를 나눠 둔다. 숫자 띠의 다른 칸이 전부 그 모양이고 (value 는
   * 숫자, unit 은 '개'·'건'), 금액만 "원" 을 값에 붙여 두었다. 그러면 단위
   * 글자까지 28px 로 그려져 자리를 더 먹는다 (사용자 지적 2026-09-16).
   *
   * 내역 줄은 표 안이라 붙여 읽는 편이 낫다 - 거기서는 won() 을 쓴다.
   */
  const amount = (v?: string | null) =>
    v ? Math.round(Number(v)).toLocaleString('ko-KR') : '0';
  const won = (v?: string | null) => `${amount(v)}원`;
  const pct = (v?: string | null) => (v ? `${num(v)}%` : '0%');

  /*
   * 요약 띠의 툴팁은 전부 내역이다. 어떤 칸은 내역이고 어떤 칸은 설명이면 보는
   * 사람이 매번 무엇이 나올지 짐작해야 한다 (사용자 지적). 설명은 아래 정의
   * 칸이 맡는다.
   */

  const ncOf = (kind: string, from: string) =>
    d.nc.filter((n) => n.outcome === kind && n.made_on >= from);

  /*
   * 숫자마다 그 내역이 있는 자리로 보낸다 (UI/UX 검수 2026-11-11 «경영 숫자 띠 링크»).
   * 설비 화면의 띠는 누르면 걸러 둔 목록으로 가는데 여기 띠만 숫자로 멈춰 있었다.
   * 오늘 · 이번 주 · 달별은 이 화면 아래 판이 그 목록이라 그 판으로 내린다. 출고와
   * 자재 지출은 따로 목록이 있는 화면으로 보내되, 그 사람이 열 수 없는 화면이면
   * 이 화면의 판으로 대신 보낸다 - 눌러서 막히는 링크를 만들지 않는다.
   */
  const canShip = canOpen('/shipping/ship', user.seat, user.screens);
  const flow = monthFlow(d.buckets.filter((b) => b.period === 'month'), d.money, thisMonth);
  const thisMoney = d.money.find((m) => m.month.slice(0, 7) === thisMonth);
  /* 주문서 수. 줄이 아니라 주문서를 센다 - 현황의 «출고할 수주» 와 같다 */
  const orderCount = new Set(d.orders.map((o) => o.order_id)).size;
  const late = d.orders.some((o) => o.days_left !== null && o.days_left < 0);
  /* 출고 마감까지 남은 날. 지났으면 지난 날을 적는다. 사실만 적는다 (§8.5) */
  const dueText = (n: number | null) =>
    n === null ? '' : n < 0 ? `${-n}일 지남` : n === 0 ? '오늘' : `${n}일 남음`;
  const canCost = hasRole(user, 'SYS_ADMIN', 'PROD_MGR', 'VIEWER')
    && canOpen('/board/cost', user.seat, user.screens);

  const stats: StatItem[] = [
    { label: '오늘 생산', value: day?.produced ?? 0, unit: '개', href: '#board-today',
      detail: rows(todayRows.map((r) => ({
        left: mono(r.item_code), sub: r.item_name, right: `${num(r.produced)}개`,
      })), '오늘 제조번호가 붙은 제품이 없습니다.') },
    { label: '오늘 제조번호', value: day?.lots ?? 0, unit: '건', href: '#board-today',
      detail: rows(d.todayLots.map((l) => ({
        left: <b className="font-mono">{l.lot_no}</b>, sub: l.item_code,
        right: `${num(l.produced)}개`,
      })), '오늘 붙은 제조번호가 없습니다.') },
    /* 공정 진행 중인 배치 판과 같은 수 (진행 중 · 재단 완료, 연구용 빼고) */
    { label: '생산 중 배치', value: running.length, unit: '건', href: running.length ? '#board-batches' : undefined,
      detail: rows(running.map((b) => ({
        left: <b className="font-mono">{b.batch_no}</b>, sub: `${b.item_code} · ${b.last_op ?? '착수 전'}`,
        right: b.ops_total > 0 ? `${Math.round((b.ops_done / b.ops_total) * 100)}%` : '',
      })), '공정 진행 중인 배치가 없습니다.') },
    { label: '이번 달 지시서 발행', value: d.issued.length, unit: '건',
      href: canProd ? '/production' : undefined,
      detail: (
        <>
          {rows(d.issued.map((w) => ({
            left: <b className="font-mono">{w.wo_no}</b>, sub: `${w.batch_no} · ${w.item_code} · ${md(w.issued_on)}`,
            right: WO_STATUS_LABEL[w.status] ?? w.status,
          })), '이번 달 발행한 작업 지시가 없습니다.')}
          {d.issued.length > 0 && (
            <p className="mt-2 border-t border-line-soft pt-2 text-xs text-muted">이번 주 발행 {issuedWeek}건 · 취소 · 연구용 뺌</p>
          )}
        </>
      ) },
    { label: '이번 주 생산', value: week?.produced ?? 0, unit: batchUnit(weekBatches.length), href: '#board-week',
      detail: batchRows(weekBatches, '이번 주 생산이 없습니다.') },
    { label: '이번 달 생산', value: month?.produced ?? 0, unit: batchUnit(monthBatches.length), href: '#board-month',
      detail: batchRows(monthBatches, '이번 달 생산이 없습니다.') },
    { label: '이번 주 출고', value: week?.shipped ?? 0, unit: '개',
      href: canShip ? '/shipping/ship' : '#board-week',
      detail: rows(d.weekShip.map((r) => ({
        left: md(r.day), sub: r.customers, right: `${r.qty.toLocaleString()}개`,
      })), '이번 주 나간 것이 없습니다.') },
    { label: '출고할 수주', value: orderCount, unit: '건',
      href: orderCount ? '#board-orders' : canOrders ? '/shipping/orders' : undefined,
      tone: late ? 'warn' : undefined,
      detail: rows(d.orders.map((o) => ({
        left: mono(o.customer_po_no), sub: `${o.customer_name} · ${o.code}`,
        right: `남음 ${o.left_qty.toLocaleString()}`,
      })), '출고할 수주가 없습니다.') },
    /* 생산이 없던 달은 0% 가 아니라 없음이다 - 아래 표 · 그래프와 같은 말을 한다 */
    { label: '이번 달 불량률', value: month?.produced ? pct(month.scrap_pct) : '–', href: '#board-month',
      tone: Number(month?.scrap_pct ?? 0) > 0 ? 'danger' : undefined,
      detail: rows(ncOf('SCRAP', `${thisMonth}-01`).map((n) => ({
        left: <b className="font-mono">{n.lot_no}</b>,
        sub: `${n.op_name ?? '공정 미기재'} · ${n.reason_code}`, right: `${num(n.qty)}개`,
      })), '이번 달 불량이 없습니다.') },
    { label: '이번 달 특채', value: month?.concession ?? 0, unit: '개', href: '#board-month',
      tone: (month?.concession ?? 0) > 0 ? 'warn' : undefined,
      detail: rows(ncOf('CONCESSION', `${thisMonth}-01`).map((n) => ({
        left: <b className="font-mono">{n.concession_doc_no ?? ''}</b>,
        sub: `${n.lot_no} · ${n.reason_code}`, right: `${num(n.qty)}개`,
      })), '이번 달 특채가 없습니다.') },
    /* 출고 기준 수입 (0178). 입금이 아니다. 단가가 없는 출고는 금액에 들지 않는다 */
    { label: '이번 달 출고 금액', value: amount(thisMoney?.revenue), unit: '원', wide: true, href: '#board-money',
      detail: rows(d.monthShip.map((r) => ({
        left: <b className="font-mono">{r.lot_no}</b>, sub: `${md(r.day)} · ${r.customer} · ${num(r.qty)}개`,
        right: r.won == null ? '단가 없음' : won(r.won),
      })), '이번 달 나간 것이 없습니다.') },
    /* 발주 입고 매입 금액. 생산에 들어간 자재(생산 투입 자재)와 따로 본다 (사용자 2026-11-27) */
    { label: '이번 달 자재 입고', value: amount(month?.spend), unit: '원', wide: true,
      href: canCost ? '/board/cost#cost-spend' : '#board-month',
      detail: (
        <>
          {rows(d.spendItems.map((r) => ({
            left: mono(r.code), sub: r.name, right: won(r.won),
          })), '이번 달 입고가 없습니다.')}
          {d.pendingPo.length > 0 && (
            <div className="mt-2.5 border-t border-line-soft pt-2">
              <p className="mb-1 flex items-baseline justify-between gap-3 text-xs text-muted">
                <span>발주 중 · 입고 전이라 들지 않은 금액</span>
                <b className="tnum text-ink">
                  {won(String(d.pendingPo.reduce((a, p) => a + Number(p.won ?? 0), 0)))}
                </b>
              </p>
              {rows(d.pendingPo.map((p) => ({
                left: mono(p.po_no), sub: p.name, right: p.won == null ? '단가 없음' : won(p.won),
              })), '')}
            </div>
          )}
        </>
      ) },
  ];

  return (
    <PageShell
      section="경영"
      title="경영 현황"
      lede="생산 중 배치 · 지시서 발행과 공정 진행 중인 배치 · 출고할 수주 · 거래처 계약과 오늘 · 이번 주 · 달별, 수입 · 지출 · 거래처별 순서로 놓았습니다."
      stats={<StatStrip items={stats} />}
      nav={<SubNav items={boardNav(hasRole(user, 'SYS_ADMIN', 'PROD_MGR', 'VIEWER'))} />}
    >

      {/* 오늘 ── 무엇이 나왔나 --------------------------------------------- */}
      {/* 숫자 띠가 #board-today 로 내린다 (UI/UX 검수 2026-11-11) */}
      {/* 공정 진행 중인 배치 ── 배치마다 어디쯤인가 (사용자 2026-12-21). 없으면 판을 내지 않는다 */}
      {running.length > 0 && (
      <div id="board-batches" className="scroll-mt-6">
      <Panel title="공정 진행 중인 배치" note={`${running.length}건 · 끝난 공정 ÷ 전체 공정`}
             action={canProd ? (
               <Link href="/production?status=OPEN" className="text-xs font-semibold text-brand hover:underline">작업 지시</Link>
             ) : undefined}>
        <Table grow={2}>
          <thead>
            <tr>
              <Th>배치 · 지시서</Th>
              <Th>제품</Th>
              <Th>진행</Th>
              <Th>최근 공정</Th>
              <Th>상태</Th>
              {canProd && <ActionTh />}
            </tr>
          </thead>
          <tbody>
            {running.map((b) => {
              const cells = (
                <>
                  <IdCell id={b.batch_no} sub={b.wo_no} tone={b.status === 'IN_PROCESS' ? 'brand' : undefined} />
                  <TwoLine top={b.item_name} bottom={b.item_code} />
                  <Td nowrap><Progress done={b.ops_done} total={b.ops_total} width="8rem" percent /></Td>
                  <Td nowrap className="text-muted">{b.last_op ?? '착수 전'}</Td>
                  <Td>
                    <Tag tone={b.status === 'IN_PROCESS' ? 'brand' : 'info'}>{WO_STATUS_LABEL[b.status] ?? b.status}</Tag>
                  </Td>
                </>
              );
              return canProd
                ? <RowLink key={b.id} href={`/production/${b.id}`}>{cells}</RowLink>
                : <tr key={b.id}>{cells}</tr>;
            })}
          </tbody>
        </Table>
      </Panel>
      </div>
      )}

      {/* 진행 중인 수주. 없으면 판을 내지 않는다 - 숫자 띠의 0 이 그 사실을 말한다 */}
      {d.orders.length > 0 && (
      <div id="board-orders" className="scroll-mt-6">
      <Panel title="출고할 수주" note={`${orderCount}건`}
             action={canOrders ? (
               <Link href="/shipping/orders" className="text-xs font-semibold text-brand hover:underline">수주</Link>
             ) : undefined}>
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
                <th className="th">배치</th>
              </tr>
            </thead>
            <tbody>
              {d.orders.map((o, i) => (
                <tr key={i}>
                  <td className="td">
                    <div className="font-mono text-sm">{o.customer_po_no}</div>
                    <div className="text-xs text-faint">{o.customer_name}</div>
                  </td>
                  <td className="td">
                    <div className="font-mono text-sm">{o.code}</div>
                    <div className="text-xs text-faint">{o.name}</div>
                  </td>
                  <td className="td tnum text-right">{o.qty.toLocaleString()}</td>
                  <td className="td tnum text-right">{o.shipped.toLocaleString()}</td>
                  <td className="td tnum text-right font-semibold">{o.left_qty.toLocaleString()}</td>
                  <td className="td tnum">
                    {o.ship_by ? (
                      <>
                        {fmtDate(o.ship_by)}
                        <div className={`text-xs ${o.days_left !== null && o.days_left < 0 ? 'text-warn' : 'text-faint'}`}>
                          {dueText(o.days_left)}
                        </div>
                      </>
                    ) : <span className="text-faint">-</span>}
                  </td>
                  <td className="td font-mono text-xs">{o.batches ?? <span className="text-faint">-</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      </div>
      )}

      {/* 거래처 계약 (0184). 계약 정보가 있는 거래처가 없으면 판을 내지 않는다 */}
      {d.contracts.length > 0 && (
      <div id="board-contracts" className="scroll-mt-6">
      <Panel title="거래처 계약" note={`${d.contracts.length}곳 · 단가는 개당 · VAT 별도`}
             action={<Link href="/shipping/orders" className="text-xs font-semibold text-brand hover:underline">수주</Link>}>
        <div className="qd-table-scroll">
          <table className="qd-table qd-table--hangul" data-grow="5">
            <thead>
              <tr>
                <th className="th">거래처</th>
                <th className="th">계약일</th>
                <th className="th">종료 예정</th>
                <th className="th">계약 형명 · 단가</th>
                <th className="th">계약 메모</th>
              </tr>
            </thead>
            <tbody>
              {d.contracts.map((c) => (
                <tr key={c.id}>
                  <td className="td font-semibold">{c.name}</td>
                  <td className="td tnum">{c.contract_on ? fmtDate(c.contract_on) : <span className="text-faint">-</span>}</td>
                  <td className="td tnum">
                    {c.contract_until ? (
                      <>
                        {fmtDate(c.contract_until)}
                        <div className={`text-xs ${c.days_left !== null && c.days_left < 0 ? 'text-warn' : 'text-faint'}`}>
                          {dueText(c.days_left)}
                        </div>
                      </>
                    ) : <span className="text-xs text-faint">정한 날 없음</span>}
                  </td>
                  <td className="td">
                    {c.prices.length === 0 ? <span className="text-xs text-faint">형명 제한 없음</span> : (
                      <ul className="space-y-0.5">
                        {c.prices.map((p) => (
                          <li key={p.code} className="flex items-baseline justify-between gap-4" title={p.name}>
                            <span className="font-mono text-sm">{p.code}</span>
                            <span className="tnum text-sm">{won(String(p.unit_price))}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="td max-w-[28rem] text-xs leading-relaxed text-muted">{c.contract_note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      </div>
      )}

      <div id="board-today" className="scroll-mt-6">
      <Panel title="오늘" note={fmtDate(today)}>
        {todayRows.length === 0 ? (
          <Empty hint="재단에서 제조번호를 붙이면 그 제조일로 여기 올라옵니다">
            오늘 제조번호가 붙은 제품이 없습니다
          </Empty>
        ) : (
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul">
              <thead>
                <tr>
                  <th className="th">제품</th>
                  <th className="th">형명</th>
                  <th className="th text-right">제조번호</th>
                  <th className="th text-right">생산</th>
                  <th className="th text-right">시료</th>
                  <th className="th text-right">출하 가능</th>
                </tr>
              </thead>
              <tbody>
                {todayRows.map((r, i) => (
                  <tr key={i}>
                    <td className="td">{r.product_code ?? r.item_code}</td>
                    <td className="td font-mono ">{r.item_code}</td>
                    <td className="td tnum text-right text-muted">{r.lots}</td>
                    <td className="td tnum text-right font-semibold">{num(r.produced)}</td>
                    <td className="td tnum text-right text-muted">{r.sampled || ''}</td>
                    <td className="td tnum text-right">{r.available}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      </div>

      {/* 이번 주 ── 어떻게 흘러왔나 ---------------------------------------- */}
      <div id="board-week" className="scroll-mt-6">
      <Panel title="이번 주" note={<>{fmtDate(weekFrom)}부터 · 월요일 시작</>}>
        <PeriodTable rows={list('day', 10).filter((b) => b.bucket >= weekFrom)}
                     label={(b) => fmtDate(b.bucket)}
                     total={week} won={won} pct={pct}
                     empty="이번 주 기록이 없습니다."
                     hint="생산과 출고가 기록되면 날짜별로 나뉩니다" />
      </Panel>
      </div>

      {/* 달별 흐름 ── 표의 숫자를 그림으로 (디자인 감사 24) ---------------- */}
      {flow.length > 0 && (
        <div id="board-flow" className="scroll-mt-6">
          <Panel title="달별 흐름">
            <MonthCharts data={flow} />
            <div className="px-4 pb-3">
              <InfoLine label="그래프 읽는 법">
                그래프의 달을 짚으면 제목 아래에 그 달의 값이 나옵니다. 짚지 않으면 이번 달입니다.
                숫자는 아래 «달별» · «수입 · 지출» 표와 같습니다. 단가가 없는 출고는 출고 금액에 들지 않고,
                생산이 없던 달은 불량률을 그리지 않습니다.
              </InfoLine>
            </div>
          </Panel>
        </div>
      )}

      {/* 달별 ── 어디쯤인가 ------------------------------------------------ */}
      <div id="board-month" className="scroll-mt-6">
      <Panel title="달별">
        <PeriodTable rows={list('month', 6)}
                     label={(b) => b.bucket.slice(0, 7)}
                     won={won} pct={pct}
                     empty="기록이 없습니다."
                     hint="생산과 출고가 기록되면 달별로 나뉩니다" />

        <div className="border-t border-line-soft bg-canvas px-4 py-3">
          <dl className="grid gap-x-6 gap-y-1.5 text-xs leading-relaxed sm:grid-cols-2">
            <Def term="생산">제조번호가 붙은 개수입니다. 시료를 포함합니다.</Def>
            <Def term="재작업">다시 해서 제품이 된 수량입니다. 생산 수량으로 나눕니다.</Def>
            <Def term="특채">
              부적합인 채로 서면 승인을 받아 내보낸 수량입니다.
              특채 기록지 문서 코드가 있어야 잡힙니다.
            </Def>
            <Def term="불량">
              재작업을 했는데도 제품이 되지 못한 수량입니다. 생산 수량으로 나눕니다.
            </Def>
            <Def term="반제품">
              아직 제품이 아닌 단계의 부적합이라 단위가 <b className="text-ink">장</b>입니다.
              제품 개수와 더하지 않습니다.
            </Def>
            <Def term="자재 입고">
              그 기간에 입고한 자재의 매입 금액입니다. 쓴 금액이 아니라 들인 금액입니다.
            </Def>
          </dl>
          <InfoLine className="mt-2.5">
            발생 수량은 재작업 · 특채 · 불량의 합입니다. 한 개체는 셋 중 하나로만
            끝나므로 재작업이나 특채로 살아난 만큼 불량은 줄어듭니다.
            시스템이 무엇을 불량으로 볼지 정하지 않습니다. 서면으로 정해진 결과를 셀 뿐입니다.
          </InfoLine>
        </div>
      </Panel>
      </div>

      {/* 수입 · 지출 ── 출고 기준 수입과 두 갈래 자재 지출 (0178) --------- */}
      <div id="board-money" className="scroll-mt-6">
      <Panel title="수입 · 지출" note="달별 · 원 · VAT 별도">
        {d.money.length === 0 ? (
          <Empty hint="출고 · 생산 · 입고가 기록되면 달별로 나뉩니다">기록이 없습니다</Empty>
        ) : (
          <div className="qd-table-scroll">
            {/* 기록 · 수치 표라 늘어나는 열이 없다 - 남는 폭을 모든 열이 같은 몫으로 나눈다 (사용자 12-15 «열 간격 다시 잡아줘») */}
            <table className="qd-table qd-table--hangul" data-grow="0">
              <thead>
                <tr>
                  <th className="th">달</th>
                  <th className="th text-right">출고 금액</th>
                  <th className="th text-right">출고분 원가</th>
                  <th className="th text-right">원가율</th>
                  <th className="th text-right">샘플 인계</th>
                  <th className="th text-right">생산 투입 자재</th>
                  <th className="th text-right">생산 공수 · 설비</th>
                  <th className="th text-right">자재 입고</th>
                </tr>
              </thead>
              <tbody>
                {d.money.map((m) => {
                  const rev = Number(m.revenue);
                  const cost = Number(m.shipped_cost);
                  const blank = (v: string) => (Number(v) ? won(v) : '');
                  return (
                    <tr key={m.month}>
                      <td className="td tnum">{m.month.slice(0, 7)}</td>
                      <td className="td tnum text-right">
                        {blank(m.revenue)}
                        {m.unpriced_qty > 0 && (
                          <div className="text-xs text-warn">단가 없는 출고 {num(m.unpriced_qty)}개</div>
                        )}
                      </td>
                      <td className="td tnum text-right">{blank(m.shipped_cost)}</td>
                      <td className="td tnum text-right">{rev > 0 && cost > 0 ? `${(cost / rev * 100).toFixed(1)}%` : ''}</td>
                      <td className="td tnum text-right">
                        {blank(m.handed_cost)}
                        {m.handed_qty > 0 && (
                          <div className="text-xs text-muted">
                            {num(m.handed_qty)}개{m.handed_rs_qty > 0 ? ` · 연구용 ${num(m.handed_rs_qty)}개` : ''}
                          </div>
                        )}
                      </td>
                      <td className="td tnum text-right">{blank(m.made_material)}</td>
                      <td className="td tnum text-right">{blank(m.made_conv)}</td>
                      <td className="td tnum text-right">{blank(m.spend)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="border-t border-line-soft bg-canvas px-4 py-3">
          <dl className="grid gap-x-6 gap-y-1.5 text-xs leading-relaxed sm:grid-cols-2">
            <Def term="출고 금액">출고한 달에 잡습니다. 출고 수량에 주문 줄 단가를 곱한 값입니다. 무상 수량은 금액에서 뺍니다 (줄에 고르게 나눔). 입금과는 다릅니다.</Def>
            <Def term="출고분 원가">그 출고 제품의 원가입니다. 제품 로트의 개당 원가에 출고 수량을 곱합니다.</Def>
            <Def term="원가율">출고분 원가를 출고 금액으로 나눈 값입니다.</Def>
            <Def term="샘플 인계">요청 대장으로 품질 · 연구개발에 넘긴 샘플의 원가입니다. 인계일의 달에 잡고, 개당 원가에 인계 수량을 곱합니다. 출고 금액 · 출고분 원가 · 원가율에는 들지 않습니다. 연구용 샘플은 여기서만 셉니다.</Def>
            <Def term="생산 투입 자재">그 달 제조번호가 붙은 제품에 들어간 자재 원가입니다.</Def>
            <Def term="생산 공수 · 설비">같은 제품의 공수 · 설비 몫입니다. 단가가 적힌 만큼만 셉니다.</Def>
            <Def term="자재 입고">그 달 발주로 들어온 자재의 매입 금액입니다. 제품이 되기 전 재고도 들어 있습니다.</Def>
          </dl>
          <InfoLine className="mt-2.5">
            원가에는 멸균 위탁비가 들어 있지 않습니다. 출고 금액에서 자재 입고를 뺀 값은 이익이 아니라 그 달 돈의 들고 남입니다.
          </InfoLine>
        </div>
      </Panel>
      </div>

      {/* 거래처별 달별 주문 · 출고 (사용자 2026-12-15). 수주를 못 여는 사람에게는 내지 않는다 */}
      {canOrders && (
      <div id="board-customers" className="scroll-mt-6">
      <Panel title="거래처별 주문 · 출고" note="최근 12달 · 원 · VAT 별도"
             action={<Link href="/shipping/orders" className="text-xs font-semibold text-brand hover:underline">수주</Link>}>
        {customers.length === 0 ? (
          <Empty hint="수주를 적거나 출고하면 거래처 · 달별로 나뉩니다">최근 12달 주문 · 출고가 없습니다</Empty>
        ) : (
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul" data-grow="0">
              <thead>
                <tr>
                  <th className="th">거래처</th>
                  <th className="th">달</th>
                  <th className="th text-right">주문 건</th>
                  <th className="th text-right">주문 수량</th>
                  <th className="th text-right">주문 금액</th>
                  <th className="th text-right">출고 수량</th>
                  <th className="th text-right">출고 금액</th>
                </tr>
              </thead>
              {customers.map((g) => (
                <tbody key={g.key}>
                  {g.months.map((r, i) => (
                    <tr key={r.month}>
                      {i === 0 && (
                        <td className="td align-top font-semibold" rowSpan={g.months.length + 1}>{g.name}</td>
                      )}
                      <td className="td tnum">{r.month.slice(0, 7)}</td>
                      <td className="td tnum text-right">{r.orders || ''}</td>
                      <td className="td tnum text-right">{r.order_qty ? num(r.order_qty) : ''}</td>
                      <td className="td tnum text-right">
                        {r.order_won ? won(String(r.order_won)) : ''}
                        {r.order_unpriced > 0 && (
                          <div className="text-xs text-warn">단가 없음 {num(r.order_unpriced)}개</div>
                        )}
                      </td>
                      <td className="td tnum text-right">{r.shipped_qty ? num(r.shipped_qty) : ''}</td>
                      <td className="td tnum text-right">
                        {r.shipped_won ? won(String(r.shipped_won)) : ''}
                        {r.shipped_unpriced > 0 && (
                          <div className="text-xs text-warn">단가 없음 {num(r.shipped_unpriced)}개</div>
                        )}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-canvas">
                    <th className="td text-left text-xs font-semibold text-ink">12달 합계</th>
                    <td className="td tnum text-right font-semibold">{g.total.orders || ''}</td>
                    <td className="td tnum text-right font-semibold">{g.total.order_qty ? num(g.total.order_qty) : ''}</td>
                    <td className="td tnum text-right font-semibold">{g.total.order_won ? won(String(g.total.order_won)) : ''}</td>
                    <td className="td tnum text-right font-semibold">{g.total.shipped_qty ? num(g.total.shipped_qty) : ''}</td>
                    <td className="td tnum text-right font-semibold">{g.total.shipped_won ? won(String(g.total.shipped_won)) : ''}</td>
                  </tr>
                </tbody>
              ))}
            </table>
          </div>
        )}
        <div className="border-t border-line-soft bg-canvas px-4 py-3">
          <dl className="grid gap-x-6 gap-y-1.5 text-xs leading-relaxed sm:grid-cols-2">
            <Def term="주문">주문일의 달에 잡습니다. 취소한 주문서 · 줄은 뺍니다. 금액은 무상 수량을 뺀 주문 수량에 줄 단가를 곱한 값입니다.</Def>
            <Def term="출고">출고일의 달에 잡습니다. 금액은 위 «수입 · 지출» 의 출고 금액과 같은 셈이라, 한 달의 거래처 합이 그 달 출고 금액입니다.</Def>
          </dl>
          <p className="mt-2.5 text-xs leading-relaxed text-faint">
            단가가 비어 있는 줄은 금액에 들지 않고 «단가 없음» 으로 수량을 따로 적습니다. 입금이 아니라 주문 · 출고 기준입니다.
          </p>
        </div>
      </Panel>
      </div>
      )}

      {/* ------------------------------------------------------------------
        * 제품코드별 자재 원가
        *
        * 배치 공통분과 형명 자체 자재를 한 줄로 합치지 않는다 (사용자 결정
        * 2026-09-01). 합쳐 놓으면 어디서 온 값인지 알 수 없고, 배분 기준을
        * 나중에 되짚을 수도 없다.
        * ---------------------------------------------------------------- */}
      <Panel title="제품코드별 자재 원가"
             info="배치 공통분은 면적으로 나눕니다">
        {d.itemCost.length === 0 ? (
          <Empty hint="자재 로트에 매입 단가가 있고 그 자재가 공정에 투입되어야 값이 나옵니다">
            원가를 낼 자료가 없습니다
          </Empty>
        ) : (
          <div className="qd-table-scroll">
            {/*
              * 열이 전부 짧은 «기록 · 수치» 표라 data-grow="0" - 남는 폭을 모든 열이 같은 몫으로 나눈다.
              * 정해 두지 않으면 첫 열(형명)이 남는 폭을 다 가져가 수치가 오른쪽 끝에 몰렸다 (사용자 2026-11-25
              * «형명 이후에 왤케 다 오른쪽으로 몰려있지»).
              */}
            <table className="qd-table qd-table--hangul" data-grow="0">
              <thead>
                <tr>
                  <th className="th">형명</th>
                  <th className="th">규격</th>
                  <th className="th text-right">생산</th>
                  <th className="th text-right">배치 공통</th>
                  <th className="th text-right">형명 자체</th>
                  <th className="th text-right">한 장</th>
                </tr>
              </thead>
              <tbody>
                {d.itemCost.map((r) => {
                  const per = (Number(r.shared_cost) + Number(r.own_cost)) / (r.qty || 1);
                  return (
                    <tr key={r.item_code}>
                      <td className="td font-mono font-semibold">{r.item_code}</td>
                      <td className="td text-muted">{r.spec}</td>
                      <td className="td text-right tnum">{num(r.qty)}</td>
                      <td className="td text-right tnum">{won(r.shared_cost)}</td>
                      <td className="td text-right tnum">{won(r.own_cost)}</td>
                      <td className="td text-right tnum font-semibold">{won(String(per))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="border-t border-line-soft bg-canvas px-4 py-3">
          <dl className="grid gap-x-6 gap-y-1.5 text-xs leading-relaxed sm:grid-cols-2">
            <Def term="배치 공통">
              원재료와 배치 단위 공정 자재입니다. 배치 안에서 <b className="text-ink">조각
              면적에 비례해</b> 나눕니다. 개수로 나누면 5x5 한 장과 10x10 한 장이
              같은 값을 집니다.
            </Def>
            <Def term="형명 자체">
              제품 로트가 갈린 뒤 이 형명에만 들어간 자재입니다. 포장재와 라벨이 여기 옵니다.
            </Def>
          </dl>
          <InfoLine className="mt-2.5">
            <b className="text-ink">자재 원가입니다. 제조원가가 아닙니다.</b>{' '}
            인건비 · 전기 · 멸균 위탁비가 들어 있지 않습니다. 가죽 한 장에서 조각을
            떼고 남는 자투리의 면적은 기록되지 않아, 그 몫이 나온 조각들에 비례해
            얹혀 있습니다.
          </InfoLine>
        </div>
      </Panel>

      {/* 재단 전 부적합 ── 단위가 달라 따로 둔다 --------------------------- */}
      {d.wipNc.length > 0 && (
        <Panel title="반제품 부적합"
               note="단위가 장입니다. 제품 개수와 더하지 않습니다.">
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul" data-grow="3">
              <thead>
                <tr>
                  <th className="th">배치</th>
                  <th className="th">발견 공정</th>
                  <th className="th">사유</th>
                  <th className="th">결말</th>
                  <th className="th text-right">장수</th>
                </tr>
              </thead>
              <tbody>
                {d.wipNc.map((w, i) => (
                  <tr key={i}>
                    <td className="td font-mono ">{w.batch_no}</td>
                    <td className="td text-sm">{chem(w.op_name)}</td>
                    <td className="td text-sm text-muted">{w.reason_code}</td>
                    <td className="td">
                      <Tag tone={w.outcome === 'SCRAP' ? 'danger'
                        : w.outcome === 'CONCESSION' ? 'warn' : 'quiet'}>
                        {w.outcome === 'SCRAP' ? '불량'
                          : w.outcome === 'CONCESSION' ? '특채' : '재작업'}
                      </Tag>
                    </td>
                    <td className="td tnum text-right font-semibold">{w.sheets}</td>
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

/* ---------------------------------------------------------------------------
   기간 표

   일 · 주 · 달이 같은 열을 쓴다. 기간마다 표를 따로 그리면 열이 조금씩 달라져
   견주기 어려워진다.

   재단 전(장)과 재단 후(개)를 나란히 두되 더하지 않는다. 열 머리에 단위를
   적어 둔다.
--------------------------------------------------------------------------- */
function PeriodTable({ rows, label, total, won, pct, empty, hint }: {
  rows: Bucket[];
  label: (b: Bucket) => string;
  total?: Bucket;
  won: (v?: string | null) => string;
  pct: (v?: string | null) => string;
  empty: string;
  hint?: string;
}) {
  if (rows.length === 0) return <Empty hint={hint}>{empty}</Empty>;

  return (
    <div className="qd-table-scroll">
      <table className="qd-table qd-table--hangul" data-grow="0">
        <thead>
          <tr>
            <th className="th">기간</th>
            <th className="th text-right">생산 (개)</th>
            <th className="th text-right">출고 (개)</th>
            <th className="th text-right">재작업</th>
            <th className="th text-right">특채</th>
            <th className="th text-right">불량</th>
            <th className="th text-right">불량률</th>
            <th className="th text-right">반제품 폐기</th>
            <th className="th text-right">자재 입고</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <tr key={`${b.period}-${b.bucket}`}>
              <td className="td tnum">{label(b)}</td>
              <td className="td tnum text-right font-semibold">{b.produced || ''}</td>
              <td className="td tnum text-right">{b.shipped || ''}</td>
              <td className="td tnum text-right">{b.rework || ''}</td>
              <td className="td tnum text-right">{b.concession || ''}</td>
              <td className="td tnum text-right">{b.scrap || ''}</td>
              <td className={`td tnum text-right ${
                Number(b.scrap_pct ?? 0) > 0 ? 'font-semibold text-danger' : 'text-faint'}`}>
                {b.produced > 0 ? pct(b.scrap_pct) : ''}
              </td>
              <td className="td tnum text-right text-muted">
                {b.sheet_scrap ? `${b.sheet_scrap} / ${b.sheets}` : ''}
              </td>
              <td className="td tnum text-right">{Number(b.spend) ? won(b.spend) : ''}</td>
            </tr>
          ))}
          {total && (
            <tr className="bg-canvas">
              <th className="td text-left text-xs font-semibold text-ink">합계</th>
              <td className="td tnum text-right font-semibold">{num(total.produced)}</td>
              <td className="td tnum text-right font-semibold">{num(total.shipped)}</td>
              <td className="td tnum text-right">{total.rework || ''}</td>
              <td className="td tnum text-right">{total.concession || ''}</td>
              <td className="td tnum text-right">{total.scrap || ''}</td>
              <td className={`td tnum text-right ${
                Number(total.scrap_pct ?? 0) > 0 ? 'font-semibold text-danger' : 'text-faint'}`}>
                {total.produced > 0 ? pct(total.scrap_pct) : ''}
              </td>
              <td className="td tnum text-right text-muted">
                {total.sheet_scrap ? `${total.sheet_scrap} / ${total.sheets}` : ''}
              </td>
              <td className="td tnum text-right">
                {Number(total.spend) ? won(total.spend) : ''}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Def({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="w-20 shrink-0 font-semibold text-ink">{term}</dt>
      <dd className="text-muted">{children}</dd>
    </div>
  );
}

