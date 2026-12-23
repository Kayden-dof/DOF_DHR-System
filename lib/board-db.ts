/* ---------------------------------------------------------------------------
   경영 현황 읽기 (화면 /board 와 인쇄 /print/board 가 같이 쓴다 · 사용자 2026-12-23 «프린트 기능»)

   화면에 있던 질의를 그대로 옮겼다. 화면과 종이가 각자 질의를 가지면 같은 날 같은 숫자가 둘로 갈린다.
   서버만 부른다.
--------------------------------------------------------------------------- */
import type { Db } from './db';
import { todayKST } from './kst';
import { openBatches } from './production-db';
import { loadOutlook } from './board-outlook-db';
import { CONTRACTS_SQL, type CustomerContract } from './customer-contract';
import { CUSTOMER_MONTHLY_SQL, type CustomerMonthRow } from './customer-monthly';

export interface DayRow {
  made_on: string; item_code: string; item_name: string;
  product_code: string | null; product_name: string | null;
  lots: number; produced: number; sampled: number; available: number;
}
export interface Bucket {
  period: string; bucket: string;
  lots: number; produced: number; sampled: number; shipped: number;
  rework: number; concession: number; scrap: number; found: number;
  scrap_pct: string | null; rework_pct: string | null;
  sheets: number; sheet_scrap: number; sheet_rework: number;
  sheet_scrap_pct: string | null;
  spend: string;
}

/* 진행 중인 수주의 줄 하나 (0159 · 0173) */
export interface OrderLine {
  line_id: string; order_id: string; customer_po_no: string; customer_name: string;
  ship_by: string | null; days_left: number | null;
  code: string; name: string; qty: number; shipped: number; left_qty: number;
  batches: string | null;
}

/* 달별 수입 · 지출 (v_board_money · 0178) */
export interface Money {
  month: string; shipped_qty: number; revenue: string; unpriced_qty: number;
  shipped_cost: string; made_material: string; made_conv: string; spend: string;
  /** 요청 대장의 인계 (0213). 연구용 몫은 수량만 따로 */
  handed_qty: number; handed_rs_qty: number; handed_cost: string;
}

export interface ItemCost {
  item_code: string; item_name: string; spec: string;
  qty: number; shared_cost: string; own_cost: string;
}


export async function loadBoard(db: Db, opts: { canOrders: boolean }) {
  const canOrders = opts.canOrders;
  const today = todayKST();
  return {
    /* 앞으로 괜찮은가 - 수주 마감 위험 · 출고 대기 · 남은 원재료 · 배치별 수율 (사용자 2026-12-23) */
    outlook: await loadOutlook(db, today),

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
      `select l.id::text as line_id, o.id as order_id, o.customer_po_no, c.name as customer_name,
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
  };
}

export type BoardData = Awaited<ReturnType<typeof loadBoard>>;
