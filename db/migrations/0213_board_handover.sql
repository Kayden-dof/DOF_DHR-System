/* =============================================================================
   0213 - 경영 현황 달별 수입 · 지출에 «샘플 인계» (사용자 2026-12-10)

   요청 대장의 인계(0201)는 출고가 아니라 경영 화면 어디에도 잡히지 않았다 - 로트의 남은 수량만 줄었다.
   품질 · 연구개발에 넘긴 샘플이 얼마인지 보이지 않는다. 사용자 «샘플 인계 줄도 경영 화면에 넣어줘».

   · 인계일(handed_on, 종이 기준)의 달에 잡는다. 취소한 인계는 뺀다.
   · 원가는 출고분 원가와 같은 셈 - 그 로트의 개당 원가(자재 + 공수 · 설비) x 인계 수량.
   · 연구용 샘플도 여기서는 센다. 생산 투입 자재 · 출고 · 재고에는 여전히 넣지 않는다(0197) -
     따로 한 칸이라 정식 숫자와 섞이지 않는다. 연구용 몫은 수량을 따로 낸다(handed_rs_qty).
   · 출고 금액 · 출고분 원가 · 원가율에는 들지 않는다.

   열은 끝에 붙인다 (create or replace view 는 앞 열을 바꾸지 못한다). 앞 열의 셈은 0197 그대로.
============================================================================= */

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
   where not pl_is_research(pl.id)   -- 0197
   group by 1
),
spend as (
  select month, sum(amount) as spend from v_material_spend group by 1
),
/* 0213 - 요청 대장의 인계 (취소한 것 빼고) */
handed as (
  select date_trunc('month', h.handed_on)::date as month,
         sum(h.qty)::int as handed_qty,
         coalesce(sum(h.qty) filter (where pl_is_research(h.product_lot_id)), 0)::int as handed_rs_qty,
         sum(h.qty * lc.unit_cost) as handed_cost
    from request_handover h
    left join lot_cost lc on lc.product_lot_id = h.product_lot_id
   where h.cancelled_at is null
   group by 1
),
months as (
  select month from ship union select month from made union select month from spend
  union select month from handed
)
select m.month,
       coalesce(s.shipped_qty, 0)            as shipped_qty,
       round(coalesce(s.revenue, 0))         as revenue,
       coalesce(s.unpriced_qty, 0)           as unpriced_qty,
       round(coalesce(s.shipped_cost, 0))    as shipped_cost,
       round(coalesce(d.made_material, 0))   as made_material,
       round(coalesce(d.made_conv, 0))       as made_conv,
       round(coalesce(p.spend, 0))           as spend,
       coalesce(h.handed_qty, 0)             as handed_qty,
       coalesce(h.handed_rs_qty, 0)          as handed_rs_qty,
       round(coalesce(h.handed_cost, 0))     as handed_cost
  from months m
  left join ship s    on s.month = m.month
  left join made d    on d.month = m.month
  left join spend p   on p.month = m.month
  left join handed h  on h.month = m.month;

comment on view v_board_money is
  '경영 현황 달별 수입 · 지출. 출고 기준 수입(0178) · 생산 투입(연구용 뺌 0197) · 자재 입고 · 샘플 인계(0213, 인계일 달 · 개당 원가 x 수량, 연구용 포함)';
