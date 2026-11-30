/* ===========================================================================
   0183 · 소요 · 부족도 원액을 배치당 양으로 세고, 모자란 원액은 원료로 펼친다 (사용자 2026-11-30)

   0182 수주 입력의 모자라는 자재 셈과 자재 › 소요 · 부족 화면이 같은 주문에 다른 값을 냈다
   (사용자 2026-11-30 «네, 맞춰 주세요»).

   ── 1. 배치당 원액 (item.batch_use, 0176) ──────────────────────────────────────
   한 배치 사용량을 정해 둔 원액은, 그 원액을 어느 판 구성표에든 둔 제품의 판이면 계획 한 개마다 그 양으로 센다
   (최소 재고선 suggest_min_stock 의 fixed_use 와 같은 고르기, 구성표 셈과 겹쳐 세지 않는다). 20X PBS 는 시행 중인
   DX2401 Rev.00 구성표에 없어 소요 · 부족에 나오지 않았다 - 현장은 작업표준서대로 배치당 3.2 L 를 쓴다.
   진행 중 지시는 그대로 구성표 - 투입 순량으로 센다 (지시는 이미 원액을 만들어 쓰는 중일 수 있다).
   고르기는 dm_batch_solutions() 한 곳에 두고 material_needs · order_material_check 가 함께 쓴다.

   ── 2. 모자란 원액은 원료로 펼친다 ─────────────────────────────────────────────
   원액의 필요 합이 재고(마지막 필요일까지 기한이 남은 AVAILABLE) · 발주중보다 많으면, 모자란 만큼을 자체 제조할
   몫으로 보고 처방(solution_recipe, 0176)대로 원료 줄을 더한다 (source 'SOLUTION', source_id = 원액 품목,
   source_label = '<원액 이름> 제조분'). 20X PBS 가 모자라면 염화나트륨 · 염화칼륨 · 인산염의 소요에 그 몫이 든다.

   ── 3. 수주 입력 셈은 기간 소요를 그대로 받는다 ────────────────────────────────
   0182 order_material_check 는 계획의 원액을 스스로 바꿔 셌다 - 이제 material_needs 가 하므로 뺀다.
   원액 펼치기는 이 주문 · 다른 주문까지 더한 합으로 다시 해야 하므로, 기간 소요의 'SOLUTION' 줄은 받지 않고
   스스로 펼친다.

   돌려주는 칸은 그대로 둔다 - 배포는 이관을 처음부터 다시 돌리므로, 칸을 바꾸면 앞선 0164 · 0167 · 0177 의
   create or replace 가 멈춘다. 새로 막는 것은 없다. 다시 돌려도 된다.
=========================================================================== */

/* === 1. 배치마다 정해 둔 양을 쓰는 원액 ==================================== */
create or replace function dm_batch_solutions()
returns table (device_master_id uuid, solution_item_id uuid, batch_use numeric)
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select distinct d.id, si.id, si.batch_use
    from device_master d
    join device_master d2 on d2.id = d.id or d2.product_code = d.product_code
    join dmr_operation o2 on o2.device_master_id = d2.id
    join dmr_bom b2 on b2.operation_id = o2.id
    join item si on si.id = b2.component_item_id
   where si.type = 'SOLUTION' and si.batch_use is not null
$fn$;
comment on function dm_batch_solutions() is
  '판마다 배치당 정해 둔 양(item.batch_use)으로 세는 원액. 같은 제품의 어느 판 구성표에든 있는 원액 (0176 fixed_use 와 같은 고르기 · 0183)';


/* === 1 · 2. 자재 필요 ====================================================== */
create or replace function material_needs(p_from date, p_to date)
returns table (item_id uuid, band text, need_on date, qty numeric, unit_known boolean,
               source text, source_id uuid, source_label text)
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  with plans as (
    select bp.id, bp.label, bp.sheets, greatest(bp.start_on, p_from) as need_on, bp.device_master_id,
           sl.item_id as line_item, i.code as line_code
      from batch_plan bp
      left join sales_order_line sl on sl.id = bp.sales_order_line_id
      left join sales_order so on so.id = sl.sales_order_id
      left join item i on i.id = sl.item_id
     where bp.sheets is not null
       and bp.start_on <= p_to
       /* 지시가 없거나, 이은 지시가 취소된 계획 (0177) */
       and (bp.work_order_id is null
            or exists (select 1 from work_order cw where cw.id = bp.work_order_id and cw.status = 'CANCELLED'))
       /* 취소된 주문 · 줄로 올린 계획은 소요에 넣지 않는다 (0177). 계획은 일정에 남는다 */
       and (sl.id is null or (sl.cancelled_at is null and so.cancelled_at is null))
  ),
  fixed as (select * from dm_batch_solutions()),
  plan_bom as (
    select p.id, p.label, p.sheets, p.need_on, p.line_item,
           b.component_item_id, b.basis, o.id as op_id,
           case when b.basis = 'SHEET_TIER' then required_qty(o.id, b.component_item_id, p.sheets, 0)
                when p.line_item is not null and model_per_sheet(p.device_master_id, p.line_item) is not null
                  then required_qty(o.id, b.component_item_id, p.sheets,
                                    p.sheets * model_per_sheet(p.device_master_id, p.line_item))
           end as q
      from plans p
      join dmr_operation o on o.device_master_id = p.device_master_id
      join dmr_bom b on b.operation_id = o.id
     /* 배치당 양으로 세는 원액은 아래 줄로 (0183) */
     where not exists (select 1 from fixed f
                        where f.device_master_id = p.device_master_id and f.solution_item_id = b.component_item_id)
  ),
  wo_req as (
    select wo.id, wo.batch_no, b.component_item_id,
           case when b.basis = 'PER_UNIT' and wo.planned_units is null then null
                else required_qty(o.id, b.component_item_id, wo.sheet_count, coalesce(wo.planned_units, 0))
           end as r
      from work_order wo
      join dmr_operation o on o.device_master_id = wo.device_master_id
      join dmr_bom b on b.operation_id = o.id
     where wo.status not in ('DONE', 'CANCELLED')
  ),
  wo_bom as (
    select id, batch_no, component_item_id, sum(coalesce(r, 0)) as known_need, bool_or(r is null) as unk
      from wo_req
     group by id, batch_no, component_item_id
  ),
  issued as (
    select pr.work_order_id as wo_id, ml.item_id,
           sum(mi.qty - coalesce((select sum(sm.qty) from stock_movement sm
                                   where sm.material_issue_id = mi.id and sm.type = 'RETURN'), 0)) as net
      from material_issue mi
      join process_record pr on pr.id = mi.process_record_id
      join material_lot ml on ml.id = mi.material_lot_id
     group by pr.work_order_id, ml.item_id
  ),
  base as (
    select pb.component_item_id as item_id, null::text as band, pb.need_on, pb.q as qty, pb.q is not null as unit_known,
           'PLAN'::text as source, pb.id as source_id, pb.label as source_label
      from plan_bom pb
    union all
    select dm.raw_item_id, case when p.line_code is null then null else model_band(p.line_code) end,
           p.need_on, p.sheets::numeric, true, 'PLAN'::text, p.id, p.label
      from plans p join device_master dm on dm.id = p.device_master_id
     where dm.raw_item_id is not null
    union all
    /* 배치당 양으로 세는 원액 - 계획 한 개에 한 배치 (0183) */
    select f.solution_item_id, null::text, p.need_on, f.batch_use, true, 'PLAN'::text, p.id, p.label
      from plans p join fixed f on f.device_master_id = p.device_master_id
    union all
    select w.component_item_id, null::text, p_from, w.known_need - coalesce(x.net, 0), true,
           'WO'::text, w.id, w.batch_no
      from wo_bom w left join issued x on x.wo_id = w.id and x.item_id = w.component_item_id
     where w.known_need - coalesce(x.net, 0) > 0
    union all
    select w.component_item_id, null::text, p_from, null::numeric, false,
           'WO'::text, w.id, w.batch_no
      from wo_bom w left join issued x on x.wo_id = w.id and x.item_id = w.component_item_id
     where w.unk and x.net is null
  ),
  /* 원액: 재고 · 발주중으로 모자란 만큼을 자체 제조할 몫으로 본다 (0183) */
  sol as (
    select b.item_id, coalesce(sum(b.qty) filter (where b.unit_known), 0) as need,
           min(b.need_on) as first_on, max(b.need_on) as last_on
      from base b join item i on i.id = b.item_id
     where i.type = 'SOLUTION'
     group by b.item_id
  ),
  sol_short as (
    select s.item_id, s.first_on,
           greatest(0, s.need
             - (select coalesce(sum(ml.qty_available), 0) from material_lot ml
                 where ml.item_id = s.item_id and ml.status = 'AVAILABLE'
                   and (ml.expiry_date is null or ml.expiry_date >= s.last_on))
             - (select coalesce(sum(greatest(0, po.qty - po_received(po.id))), 0) from purchase_order po
                 where po.item_id = s.item_id and po.status = 'ORDERED')) as short
      from sol s
  )
  select b.item_id, b.band, b.need_on, b.qty, b.unit_known, b.source, b.source_id, b.source_label
    from base b
  union all
  select sr.input_item_id, null::text, ss.first_on, ss.short * sr.qty_per_unit, true,
         'SOLUTION'::text, ss.item_id, si.name || ' 제조분'
    from sol_short ss
    join solution_recipe sr on sr.solution_item_id = ss.item_id
    join item si on si.id = ss.item_id
   where ss.short > 0
$fn$;
comment on function material_needs(date, date) is
  '기간 안의 계획과 진행 중인 지시가 쓸 자재. 계획은 구성표 · 장당 개수로 (시작일이 지난 계획은 기간 첫날에, '
  '이은 지시가 취소된 계획도, 취소된 주문 · 줄의 계획은 빼고, 배치당 양을 정한 원액은 계획마다 그 양으로), '
  '지시는 필요 - 투입 순량. 재고 · 발주중으로 모자란 원액은 처방으로 원료 줄(SOLUTION)을 더한다. '
  '모르면 qty null (0164 · 0167 · 0177 · 0183)';


/* === 3. 수주 입력 셈 - 기간 소요를 그대로 받고 원액만 스스로 펼친다 (칸은 0182 그대로) === */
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
  '일정의 계획 · 진행 중 지시 소요(material_needs)를 더해 재고 · 발주중과 맞댄다. 모자란 원액은 처방으로 원료에 펼친다. '
  '이 주문이 쓰는 품목만, 막지 않고 보이기만 한다 (0182 · 0183)';

grant execute on function dm_batch_solutions() to app_role;
grant execute on function material_needs(date, date) to app_role;
grant execute on function order_material_check(jsonb) to app_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_readonly') then
    execute 'grant execute on function dm_batch_solutions() to app_readonly';
    execute 'grant execute on function material_needs(date, date) to app_readonly';
    execute 'grant execute on function order_material_check(jsonb) to app_readonly';
  end if;
end $$;
