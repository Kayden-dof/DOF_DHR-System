/* ===========================================================================
   0188 · 수주 자재 셈 - 이 주문 배치가 없으면 모든 품목을 (자재 개요 · 사용자 2026-11-30)

   «자재 화면에서는 발주 현황 및 입고 현황, 수주에 따른 부족 수량 및 발주 필요 마감일, 그리고 발주 필요한
    경우라면 발주 링크 등..»

   자재 › 개요는 열린 수주 전부(아직 일정에 올리지 않은 몫)를 생산 차례대로 가상 배치로 놓고, 일정의 계획 ·
   진행 중 지시와 함께 재고 · 발주중에 맞댄다. 셈은 수주 등록 창의 알림(order_material_check · 0182 · 0183 · 0185)
   그대로다. 다만 그 함수는 «이 주문(THIS)이 쓰는 품목만» 돌려준다 - 개요는 이 주문이 없으니 아무 줄도 나오지 않았다.

   바뀌는 것은 마지막 거르기 하나다: 넘긴 배치에 THIS 가 하나도 없으면 모든 (활성) 품목 줄을 돌려준다.
   수주 창은 THIS 배치가 없으면 이 함수를 부르기 전에 돌아가므로(estimateOrder) 지금 쓰는 곳의 동작은 그대로다.
   몸은 0185 의 정의를 그대로 옮겼다. 표 · 다른 함수는 건드리지 않는다. 다시 돌려도 된다.
=========================================================================== */

create or replace function order_material_check(p_batches jsonb)
returns table (item_id uuid, item_code text, item_name text, item_type text, usage_uom text, band text,
               this_qty numeric, other_qty numeric, via_qty numeric, via text, need_qty numeric, unknown boolean,
               first_need_on date, stock_qty numeric, on_order_qty numeric, next_expected_on date,
               short_qty numeric, lead_days int, order_by date)
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  with t as (select (timezone('Asia/Seoul', now()))::date as d),
  /* 가상 배치: {dm, item, sheets, n, on, kind}. n 은 같은 장수 배치의 수, on 은 그 가운데 첫 배치의 시작일 */
  vb as (
    select (b->>'dm')::uuid as dm, (b->>'item')::uuid as line_item, (b->>'sheets')::int as sheets,
           greatest(1, coalesce((b->>'n')::int, 1)) as n,
           greatest(coalesce((b->>'on')::date, t.d), t.d) as need_on,
           case when b->>'kind' = 'OTHER' then 'OTHER' else 'THIS' end as kind
      from t, jsonb_array_elements(case when jsonb_typeof(p_batches) = 'array' then p_batches else '[]'::jsonb end) b
     where coalesce((b->>'sheets')::int, 0) > 0
  ),
  fixed as (select * from dm_batch_solutions()),
  offb as (select * from dm_off_bom_items()),
  needs as (
    /* 이미 잡힌 소요 - 일정의 계획 · 진행 중 지시. 원액 제조분은 아래에서 합으로 다시 펼친다 */
    select m.item_id, m.band, m.need_on, m.qty, 'BASE'::text as kind
      from t, material_needs(t.d, t.d + 365) m
     where m.source <> 'SOLUTION'
    union all
    /* 가상 배치의 구성표 */
    select bm.component_item_id, null::text, v.need_on,
           v.n * case when bm.basis = 'SHEET_TIER' then required_qty(o.id, bm.component_item_id, v.sheets, 0)
                      when model_per_sheet(v.dm, v.line_item) is not null
                        then required_qty(o.id, bm.component_item_id, v.sheets,
                                          v.sheets * model_per_sheet(v.dm, v.line_item))
                 end,
           v.kind
      from vb v
      join dmr_operation o on o.device_master_id = v.dm
      join dmr_bom bm on bm.operation_id = o.id
     where not exists (select 1 from fixed f
                        where f.device_master_id = v.dm and f.solution_item_id = bm.component_item_id)
    union all
    /* 가상 배치의 원료 - 장수만큼, 형명의 두께 구간 */
    select dm.raw_item_id, model_band(i.code), v.need_on, (v.n * v.sheets)::numeric, v.kind
      from vb v join device_master dm on dm.id = v.dm join item i on i.id = v.line_item
     where dm.raw_item_id is not null
    union all
    /* 가상 배치의 정해 둔 원액 */
    select f.solution_item_id, null::text, v.need_on, v.n * f.batch_use, v.kind
      from vb v join fixed f on f.device_master_id = v.dm
    union all
    /* 가상 배치의 구성표 밖 자재 (0185) */
    select x.item_id, null::text, v.need_on,
           v.n * off_bom_need(x.basis, x.qty, x.per, x.round_up, v.sheets * model_per_sheet(v.dm, v.line_item)),
           v.kind
      from vb v join offb x on x.device_master_id = v.dm
  ),
  /* 원액: 재고 · 발주중으로 모자란 만큼을 자체 제조할 몫으로 본다 */
  sol as (
    select n.item_id, coalesce(sum(n.qty), 0) as need, min(n.need_on) as first_on, max(n.need_on) as last_on,
           bool_or(n.kind = 'THIS') as mine
      from needs n join item i on i.id = n.item_id
     where i.type = 'SOLUTION'
     group by n.item_id
  ),
  sol_short as (
    select s.item_id, s.first_on, s.mine,
           greatest(0, s.need
             - (select coalesce(sum(ml.qty_available), 0) from material_lot ml
                 where ml.item_id = s.item_id and ml.status = 'AVAILABLE'
                   and (ml.expiry_date is null or ml.expiry_date >= s.last_on))
             - (select coalesce(sum(greatest(0, po.qty - po_received(po.id))), 0) from purchase_order po
                 where po.item_id = s.item_id and po.status = 'ORDERED')) as short
      from sol s
  ),
  all_needs as (
    select x.item_id, x.band, x.need_on, x.qty, x.kind, null::uuid as via_sol, x.kind = 'THIS' as mine
      from needs x
    union all
    select sr.input_item_id, null::text, ss.first_on, ss.short * sr.qty_per_unit, 'VIA', ss.item_id, ss.mine
      from sol_short ss join solution_recipe sr on sr.solution_item_id = ss.item_id
     where ss.short > 0
  ),
  n as (
    select a.item_id, a.band,
           coalesce(sum(a.qty) filter (where a.kind = 'THIS'), 0) as this_qty,
           coalesce(sum(a.qty) filter (where a.kind in ('BASE', 'OTHER')), 0) as other_qty,
           coalesce(sum(a.qty) filter (where a.kind = 'VIA'), 0) as via_qty,
           string_agg(distinct vs.code, ' · ') as via,
           coalesce(sum(a.qty), 0) as need_qty,
           bool_or(a.qty is null) as unk,
           bool_or(a.mine) as mine,
           min(a.need_on) as first_need_on,
           max(a.need_on) as last_need_on
      from all_needs a left join item vs on vs.id = a.via_sol
     group by a.item_id, a.band
  ),
  /* 이 아래는 material_shortage (0167) 와 같다 */
  s as (
    select i.id, i.code, i.name, i.type::text as type, i.usage_uom, i.lead_days, i.is_active,
           n.band, n.this_qty, n.other_qty, n.via_qty, n.via, n.need_qty, n.unk, n.mine, n.first_need_on,
           (select coalesce(sum(ml.qty_available), 0) from material_lot ml
             where ml.item_id = n.item_id and ml.status = 'AVAILABLE'
               and (ml.expiry_date is null or ml.expiry_date >= n.last_need_on)
               and (i.type <> 'RAW'
                    or nullif(upper(regexp_replace(coalesce(ml.thickness_band, ''), '[^0-9A-Za-z]', '', 'g')), '')
                       is not distinct from
                       nullif(upper(regexp_replace(coalesce(n.band, ''), '[^0-9A-Za-z]', '', 'g')), ''))) as stock_qty,
           (select coalesce(sum(greatest(0, po.qty - po_received(po.id))), 0) from purchase_order po
             where po.item_id = n.item_id and po.status = 'ORDERED') as po_total,
           (select min(po.expected_at) from purchase_order po
             where po.item_id = n.item_id and po.status = 'ORDERED') as next_expected_on
      from n join item i on i.id = n.item_id
  ),
  g as (
    select s.*, greatest(0, s.need_qty - s.stock_qty) as gap,
           count(*) over (partition by s.id) as groups,
           coalesce(sum(greatest(0, s.need_qty - s.stock_qty))
                      over (partition by s.id order by s.first_need_on, s.band nulls last
                            rows between unbounded preceding and 1 preceding), 0) as gap_before
      from s
  ),
  r as (
    select g.*, case when g.groups = 1 then g.po_total
                     else greatest(0, least(g.gap, g.po_total - g.gap_before)) end as on_order_qty
      from g
  )
  select r.id, r.code, r.name, r.type, r.usage_uom, r.band, r.this_qty, r.other_qty, r.via_qty, r.via,
         r.need_qty, coalesce(r.unk, false), r.first_need_on, r.stock_qty, r.on_order_qty, r.next_expected_on,
         greatest(0, r.need_qty - r.stock_qty - r.on_order_qty),
         r.lead_days, r.first_need_on - r.lead_days
    from r
   where (r.mine or not exists (select 1 from vb where vb.kind = 'THIS'))  -- THIS 가 없으면 전부 (0188 · 자재 개요)
     and r.is_active   -- 쓰지 않는 품목(예: PM-005 파우치 라벨)은 구성표 줄이 남아 있어도 알리지 않는다
   order by (greatest(0, r.need_qty - r.stock_qty - r.on_order_qty) > 0) desc,
            r.first_need_on - r.lead_days nulls last, r.code, r.band nulls last
$fn$;
comment on function order_material_check(jsonb) is
  '수주를 넣을 때 모자라는 자재. 가상 배치(이 주문 · 아직 계획 없는 다른 주문)의 구성표 · 원료 · 배치당 원액 · 구성표 밖 자재에 '
  '일정의 계획 · 진행 중 지시 소요(material_needs)를 더해 재고 · 발주중과 맞댄다. 모자란 원액은 처방으로 원료에 펼친다. '
  '이 주문이 쓰는 품목만, 이 주문 배치가 없으면 전부 - 막지 않고 보이기만 한다 (0182 · 0183 · 0185 · 0188)';
