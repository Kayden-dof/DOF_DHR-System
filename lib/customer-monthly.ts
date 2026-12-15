/* ---------------------------------------------------------------------------
   거래처별 달별 주문 · 출고 - 경영 현황이 읽는다

   사용자 2026-12-15 «경영에 업체별 매출 금액 및 주문량에 대한 매월 데이터가 수집되고 있다면 그걸
   보여주는것도 필요할거같다».

   새로 모으는 것은 없다. 수주 장부(0159) · 판매 단가(0178) · 무상 수량(0191) · 출고 표에 이미 있다.
   여기서는 거래처 x 달로 묶기만 한다.

     주문    주문일(ordered_on)의 달. 살아 있는 주문서의 살아 있는 줄. 금액 = (주문 수량 - 무상) x 단가
     출고    출고일의 달. 금액은 경영 «수입 · 지출» 의 출고 금액과 같은 셈 (v_board_money · 0213):
             출고 수량 x 단가 x (주문 수량 - 무상) ÷ 주문 수량. 그래서 한 달의 거래처 합 = 그 달 출고 금액
   단가가 비어 있는 줄은 금액에 들지 않고, 그 수량을 따로 낸다 - 0 원으로 읽히지 않게.
   주문 줄에 잇지 않은 옛 출고는 출고 표의 거래처 이름으로 묶는다.
--------------------------------------------------------------------------- */

export interface CustomerMonthRow {
  /** 거래처 id. 주문 줄에 잇지 않은 옛 출고면 'name:' + 출고 표의 거래처 이름 */
  key: string;
  name: string;
  /** 달의 첫날 YYYY-MM-DD */
  month: string;
  orders: number;
  order_qty: number;
  order_won: number;
  order_unpriced: number;
  shipped_qty: number;
  shipped_won: number;
  shipped_unpriced: number;
}

export const CUSTOMER_MONTHLY_SQL = `
  with ord as (
    select o.customer_id::text as key, c.name,
           date_trunc('month', o.ordered_on)::date as month,
           count(distinct o.id)::int as orders,
           sum(l.qty)::int as order_qty,
           coalesce(sum((l.qty - l.free_qty) * l.unit_price), 0) as order_won,
           coalesce(sum(l.qty) filter (where l.unit_price is null), 0)::int as order_unpriced
      from sales_order o
      join customer c on c.id = o.customer_id
      join sales_order_line l on l.sales_order_id = o.id and l.cancelled_at is null
     where o.cancelled_at is null
       and o.ordered_on >= date_trunc('month', timezone('Asia/Seoul', now()))::date - interval '11 months'
     group by 1, 2, 3
  ),
  ship as (
    select coalesce(o.customer_id::text, 'name:' || sh.customer_name) as key,
           coalesce(c.name, sh.customer_name) as name,
           date_trunc('month', sh.shipped_at)::date as month,
           sum(sh.qty)::int as shipped_qty,
           coalesce(sum(sh.qty * l.unit_price * (l.qty - l.free_qty) / l.qty), 0) as shipped_won,
           coalesce(sum(sh.qty) filter (where l.unit_price is null), 0)::int as shipped_unpriced
      from shipment sh
      left join sales_order_line l on l.id = sh.sales_order_line_id
      left join sales_order o on o.id = l.sales_order_id
      left join customer c on c.id = o.customer_id
     where sh.shipped_at >= date_trunc('month', timezone('Asia/Seoul', now()))::date - interval '11 months'
     group by 1, 2, 3
  )
  select coalesce(a.key, b.key) as key, coalesce(a.name, b.name) as name,
         coalesce(a.month, b.month)::text as month,
         coalesce(a.orders, 0) as orders,
         coalesce(a.order_qty, 0) as order_qty,
         round(coalesce(a.order_won, 0))::float8 as order_won,
         coalesce(a.order_unpriced, 0) as order_unpriced,
         coalesce(b.shipped_qty, 0) as shipped_qty,
         round(coalesce(b.shipped_won, 0))::float8 as shipped_won,
         coalesce(b.shipped_unpriced, 0) as shipped_unpriced
    from ord a
    full join ship b on b.key = a.key and b.month = a.month
   order by 2, 3 desc`;

export interface CustomerMonthly {
  key: string;
  name: string;
  /** 달이 최근 것부터 */
  months: CustomerMonthRow[];
  total: Omit<CustomerMonthRow, 'key' | 'name' | 'month'>;
}

/**
 * 거래처마다 묶고 12달 합을 낸다. 출고 금액 · 주문 금액 합이 큰 거래처가 먼저, 같으면 이름 순.
 */
export function groupByCustomer(rows: CustomerMonthRow[]): CustomerMonthly[] {
  const map = new Map<string, CustomerMonthly>();
  for (const r of rows) {
    let g = map.get(r.key);
    if (!g) {
      g = { key: r.key, name: r.name, months: [], total: {
        orders: 0, order_qty: 0, order_won: 0, order_unpriced: 0,
        shipped_qty: 0, shipped_won: 0, shipped_unpriced: 0 } };
      map.set(r.key, g);
    }
    g.months.push(r);
    const t = g.total;
    t.orders += Number(r.orders);
    t.order_qty += Number(r.order_qty);
    t.order_won += Number(r.order_won);
    t.order_unpriced += Number(r.order_unpriced);
    t.shipped_qty += Number(r.shipped_qty);
    t.shipped_won += Number(r.shipped_won);
    t.shipped_unpriced += Number(r.shipped_unpriced);
  }
  const out = [...map.values()];
  for (const g of out) g.months.sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : 0));
  return out.sort((a, b) =>
    (b.total.shipped_won + b.total.order_won) - (a.total.shipped_won + a.total.order_won)
    || a.name.localeCompare(b.name, 'ko'));
}
