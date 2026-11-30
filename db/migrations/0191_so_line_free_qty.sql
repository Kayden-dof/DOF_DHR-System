/* ===========================================================================
   0191 · 주문 줄의 무상 수량 - 초기 지원 덤은 금액에서 뺀다 (사용자 2026-11-30)

   «발주서는 1000인데 계약서상 초기 물량에 700개 이상인경우에는 10% 추가해서 1100개 인거임» → «무상 수량 칸»

   시덴코 첫 주문 SD_261110-02 는 발주 1,000 에 초기 지원 덤 100 을 더해 1,100 을 만들고 내보낸다. 줄에는 단가가
   하나뿐이고 한 주문에 같은 형명은 한 줄이라(0159) 덤 100 을 0원으로 따로 적을 자리가 없었다. 그래서
   DHR 금액이 1,100 x 25,000 = 27,500,000 으로, 발주서 25,000,000 보다 많게 잡혔다.

     sales_order_line.free_qty   주문 수량 가운데 값을 받지 않는 수량 (초기 지원 덤 같은 것). 0 ~ 주문 수량

   만들고 내보낼 수량은 그대로 주문 수량이다 - 남은 수량 · 생산 계획 · 출고는 바뀌지 않는다.
   금액만 바뀐다. 줄의 금액 = (주문 - 무상) x 개당 단가.

   ── 무상분을 어느 출고에 붙이는가 ─────────────────────────────────────────
   붙이지 않는다. 줄 전체에 고르게 나눈다 - 출고 한 건의 금액 = 출고 수량 x 단가 x (주문 - 무상) / 주문.
   어느 상자가 덤인지는 종이에도 없다. 줄이 다 나가면 합이 정확히 (주문 - 무상) x 단가가 된다.

   v_sales_price · v_board_money 는 0178 의 정의에서 그 한 곳만 바꾼다 (돌려주는 칸은 그대로 - 배포 때 0178 이
   먼저 다시 돌아도 막히지 않는다).
=========================================================================== */

alter table sales_order_line add column if not exists free_qty int not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'sales_order_line_free_qty_ck') then
    alter table sales_order_line add constraint sales_order_line_free_qty_ck
      check (free_qty >= 0 and free_qty <= qty);
  end if;
end $$;

comment on column sales_order_line.free_qty is
  '주문 수량 가운데 값을 받지 않는 수량 - 초기 지원 덤 같은 것 (0191). 만들고 내보내는 수량에는 든다. 금액 = (qty - free_qty) x unit_price';


/* === 형명별 판매 단가 - 무상분까지 나눈 개당 값 ============================ */
create or replace view v_sales_price as
select l.item_id,
       round(sum((l.qty - l.free_qty) * l.unit_price) / nullif(sum(l.qty), 0), 2) as unit_price,
       sum(l.qty)::int as qty
  from sales_order_line l
  join sales_order o on o.id = l.sales_order_id
 where l.unit_price is not null and l.cancelled_at is null and o.cancelled_at is null
 group by l.item_id;

comment on view v_sales_price is
  '형명별 판매 단가 (원 · VAT 별도). 단가가 적힌 살아 있는 주문 줄에서 받는 금액 합 / 주문 수량 합 - 무상 수량까지 나눈다 (0178 · 0191)';


/* === 달별 수입 · 지출 - 출고 금액에서 무상분을 뺀다 ======================== */
create or replace view v_board_money as
with lot_cost as (
  select c.product_lot_id,
         c.shared_cost + c.own_cost as material,
         c.shared_conv_cost + c.own_conv_cost as conv,
         (c.shared_cost + c.own_cost + c.shared_conv_cost + c.own_conv_cost)
           / nullif(c.qty_produced, 0) as unit_cost
    from v_product_lot_cost c
),
ship as (
  select date_trunc('month', sh.shipped_at)::date as month,
         sum(sh.qty)::int as shipped_qty,
         sum(sh.qty * l.unit_price * (l.qty - l.free_qty) / l.qty) as revenue,
         coalesce(sum(sh.qty) filter (where l.unit_price is null), 0)::int as unpriced_qty,
         sum(sh.qty * lc.unit_cost) as shipped_cost
    from shipment sh
    left join sales_order_line l on l.id = sh.sales_order_line_id
    left join lot_cost lc on lc.product_lot_id = sh.product_lot_id
   group by 1
),
made as (
  select date_trunc('month', pl.manufactured_on)::date as month,
         sum(lc.material) as made_material,
         sum(lc.conv) as made_conv
    from product_lot pl
    join lot_cost lc on lc.product_lot_id = pl.id
   group by 1
),
spend as (
  select month, sum(amount) as spend from v_material_spend group by 1
),
months as (
  select month from ship union select month from made union select month from spend
)
select m.month,
       coalesce(s.shipped_qty, 0)            as shipped_qty,
       round(coalesce(s.revenue, 0))         as revenue,
       coalesce(s.unpriced_qty, 0)           as unpriced_qty,
       round(coalesce(s.shipped_cost, 0))    as shipped_cost,
       round(coalesce(d.made_material, 0))   as made_material,
       round(coalesce(d.made_conv, 0))       as made_conv,
       round(coalesce(p.spend, 0))           as spend
  from months m
  left join ship s  on s.month = m.month
  left join made d  on d.month = m.month
  left join spend p on p.month = m.month;

comment on view v_board_money is
  '달별 수입 · 지출 (0178 · 0191). 출고 금액은 출고한 달에 출고 수량 x 줄 단가 x (주문 - 무상) / 주문. 출고분 원가는 출고한 달, 생산 투입 자재 · 가공비는 제조한 달, 자재 입고(spend)는 들어온 달';

grant select on v_sales_price to app_role, app_readonly;
grant select on v_board_money to app_role, app_readonly;
