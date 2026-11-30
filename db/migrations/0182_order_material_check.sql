/* ===========================================================================
   0182 · 수주를 넣을 때 모자라는 자재 (사용자 2026-11-30)

   «수주가 들어왔을때, 해당 수주를 진행한다고 예측했을때 부족한 재고 수량이 있는지 수주 입력시에
    알려주면 더욱 좋을거 같다»

   수주 등록 · 고치기 창이 형명 · 수량을 넣으면(저장 전에도) 그 주문을 «주문에서 계획» 과 같은 나누기
   (lib/order-plan.ts proposeBatches)로 배치에 나눠 가상 배치로 넘긴다. 이 함수는 그 가상 배치가 쓸 자재를
   자재 › 소요 · 부족(material_needs · material_shortage)과 같은 규칙으로 재고 · 발주중에 맞댄다.

     이 주문     가상 배치 (kind 'THIS'). 구성표 - 장입 구간 품목은 배치 장수로, 개수 비례 품목은 장수 x 장당 개수로.
                 판의 원료는 장수만큼, 두께 구간은 형명의 것.
     다른 주문   아직 일정에 올리지 않은 다른 주문 줄의 남은 몫(남은 수량 - 덮인 개수)도 같은 나누기로 넘긴다 (kind 'OTHER').
     이미 잡힌   일정의 계획 · 진행 중 지시 - material_needs 그대로 (오늘부터 1년).
     원액        한 배치 사용량을 정해 둔 원액(item.batch_use, 0176)은 최소 재고선과 같이, 그 원액을 구성표에 둔
                 제품의 판이면 배치마다 그 양으로 센다 (구성표 셈과 겹쳐 세지 않는다). 20X PBS 는 시행 중인
                 DX2401 Rev.00 구성표에 없지만 현장은 작업표준서대로 배치당 3.2 L 를 쓴다.
                 원액이 모자라면 자체 제조할 몫을 처방(solution_recipe, 0176)으로 원료에 펼쳐 함께 센다.

   재고(마지막 필요일까지 기한이 남은 AVAILABLE, 원료는 두께 구간을 영문 · 숫자로 맞춰 견줌) · 발주중(ORDERED 의
   남은 양, 두께 구간이 여럿이면 필요일 · 구간 순으로 나눠 담음)은 material_shortage(0167)와 같다.
   이 주문이 쓰는 품목(원액 원료 포함)만 돌려준다. 쓰지 않는(비활성) 품목은 구성표 줄이 남아 있어도 빼고 -
   PM-005 파우치 라벨은 안 쓰는 원재료라 비활성인데 제조기록서 개정 전이라 DX2401 구성표에 남아 있다 (사용자 2026-11-27).
   저장하지 않고 막지 않는다 - 보이기만 한다.

   새 함수 하나. 표 · 옛 함수는 건드리지 않는다. 다시 돌려도 된다.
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
  /* 배치마다 정해 둔 양을 쓰는 원액 (0176 suggest_min_stock 의 fixed_use 와 같은 고르기) */
  fixed as (
    select distinct d.id as dm, si.id as sol, si.batch_use
      from device_master d
      join device_master d2 on d2.id = d.id or d2.product_code = d.product_code
      join dmr_operation o2 on o2.device_master_id = d2.id
      join dmr_bom b2 on b2.operation_id = o2.id
      join item si on si.id = b2.component_item_id
     where si.type = 'SOLUTION' and si.batch_use is not null
  ),
  /* 이미 잡힌 소요 - 일정의 계획 · 진행 중 지시 */
  base as (
    select m.item_id, m.band, m.need_on, m.qty, m.source, m.source_id
      from t, material_needs(t.d, t.d + 365) m
  ),
  base_plan as (
    select distinct on (bp.id) bp.id, bp.device_master_id as dm, b.need_on
      from base b join batch_plan bp on bp.id = b.source_id
     where b.source = 'PLAN'
     order by bp.id
  ),
  needs as (
    /* 계획의 구성표 셈 가운데 배치마다 정해 둔 원액은 아래 줄로 바꾼다 */
    select b.item_id, b.band, b.need_on, b.qty, 'BASE'::text as kind
      from base b
     where not (b.source = 'PLAN'
                and exists (select 1 from base_plan p join fixed f on f.dm = p.dm
                             where p.id = b.source_id and f.sol = b.item_id))
    union all
    select f.sol, null::text, p.need_on, f.batch_use, 'BASE'
      from base_plan p join fixed f on f.dm = p.dm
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
     where not exists (select 1 from fixed f where f.dm = v.dm and f.sol = bm.component_item_id)
    union all
    /* 가상 배치의 원료 - 장수만큼, 형명의 두께 구간 */
    select dm.raw_item_id, model_band(i.code), v.need_on, (v.n * v.sheets)::numeric, v.kind
      from vb v join device_master dm on dm.id = v.dm join item i on i.id = v.line_item
     where dm.raw_item_id is not null
    union all
    /* 가상 배치의 정해 둔 원액 */
    select f.sol, null::text, v.need_on, v.n * f.batch_use, v.kind
      from vb v join fixed f on f.dm = v.dm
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
   where r.mine
     and r.is_active   -- 쓰지 않는 품목(예: PM-005 파우치 라벨)은 구성표 줄이 남아 있어도 알리지 않는다
   order by (greatest(0, r.need_qty - r.stock_qty - r.on_order_qty) > 0) desc,
            r.first_need_on - r.lead_days nulls last, r.code, r.band nulls last
$fn$;
comment on function order_material_check(jsonb) is
  '수주를 넣을 때 모자라는 자재. 가상 배치(이 주문 · 아직 계획 없는 다른 주문)의 구성표 · 원료 · 배치당 원액에 '
  '일정의 계획 · 진행 중 지시 소요를 더해 재고 · 발주중과 맞댄다. 모자란 원액은 처방으로 원료에 펼친다. '
  '이 주문이 쓰는 품목만, 막지 않고 보이기만 한다 (0182)';

grant execute on function order_material_check(jsonb) to app_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_readonly') then
    execute 'grant execute on function order_material_check(jsonb) to app_readonly';
  end if;
end $$;
