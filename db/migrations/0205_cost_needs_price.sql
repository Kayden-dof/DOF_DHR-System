/* ===========================================================================
   0205 · 원가 · 소요 · 단가 - 연결 감사 묶음 D (사용자 2026-12-03 «서로간의 데이터 연결이 끊이지 않도록 연결해놔줄것»)

   ── 1. 원액 단가는 원료 단가에서 (감사 5-6) ───────────────────────────────────────
   make_solution_lot 이 만들 때 한 번 셈하고(원료 하나라도 단가가 없으면 빈 값) 원료 단가를 나중에 채워도 따라오지
   않았다. 원액 로트에 적어 둔 단가가 없으면 v_solution_input(되돌림을 뺀 원료) x 원료 lot_unit_price ÷ 만든 양으로
   그때그때 묻는다. 적어 둔 값이 있으면 그것이 먼저다 - L261105-01 은 인산나트륨 오기(14.41 g)를 두고 단가만 144 g 으로
   다시 셈해 적었다(1,531원/L · 11-27). lot_unit_price 의 원액 갈래가 부른다.

   ── 2. 배치 원가에 공정 소모 · 라벨 출력 (감사 1-4 · 5-3) ─────────────────────────────
   이산화탄소 공정 소모(0200) · 라벨 출력(0186 · 0187)은 재고 조정으로만 적혀 원가에 0원이었다. 소요가 쓰는
   v_material_use(0204)의 조정 줄을 lot_unit_price 로 셈해 재단 전 자재(배치 공통분)에 더한다 - 제품 로트 원가 ·
   형명 원가 · 경영 마진이 v_batch_cost 를 따라온다. 단가 없는 로트는 «원가에서 빠진 것» 에 올린다.

   ── 3. 발주서 금액을 적으면 이은 입고 로트 단가가 따라간다 (감사 5-7) ─────────────────
   입고 때 발주의 쓰는 단가(po_price)를 로트에 옮겨 적어, 발주서 금액(0195)을 입고 뒤에 적으면 로트는 기안 값으로
   남았다. 발주의 단가 칸이 바뀌면 그 발주에 이은 로트 가운데 옛 쓰는 단가 그대로인 것(사람이 따로 고치지 않은 것)을
   새 쓰는 단가로 맞춘다.

   ── 4. 소요 - 진행 중 지시 (감사 5-8 · 5-9) ────────────────────────────────────────
     - 개당 자재의 개수를 예정 개수로 셌다 → 마감 차감과 같은 expected_units (재단 개수, 없으면 예정)
     - 배치당 원액(20X PBS 3.2 L)을 계획일 때만 셌다 → 지시도 한 배치, 그 지시에 넣은 순량을 뺀다.
       0183 은 «지시는 이미 원액을 만들어 쓰는 중일 수 있다» 고 지시를 구성표로만 셌는데, 넣은 순량을 빼면 그 걱정이
       풀린다. 지시 구성표의 같은 원액 줄과는 겹쳐 세지 않는다 (계획과 같은 규칙).

   ── 5. 경영 장 손실률 (감사 3-6) ──────────────────────────────────────────────────
   분모(장입 장수)는 취소 배치를 빼는데 분자(재단 전 폐기 장수)는 넣었다. 같은 배치로 맞춘다.

   돌려주는 칸은 그대로다. 다시 돌려도 된다 (함수 · 뷰 · 트리거는 다시 정의).
=========================================================================== */


/* === 1. 원액 단가 ======================================================== */
create or replace function solution_unit_price(p_lot uuid) returns numeric
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select case when count(*) = 0 or bool_or(lot_unit_price(v.material_lot_id, ml.made_on) is null) then null
              else round(sum(v.qty * lot_unit_price(v.material_lot_id, ml.made_on)) / nullif(ml.qty_received, 0), 4)
         end
    from material_lot ml
    join v_solution_input v on v.solution_lot_id = ml.id
   where ml.id = p_lot and ml.made_on is not null
   group by ml.qty_received
$fn$;
comment on function solution_unit_price(uuid) is
  '원액 로트 1 단위(사용 단위) 값 - 되돌림을 뺀 원료(v_solution_input) x 원료 단가 ÷ 만든 양. 원료 단가가 하나라도 없으면 빈 값 (0205)';

create or replace function lot_unit_price(p_lot uuid, p_on date) returns numeric
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select case
           when ml.made_on is not null and not ml.is_research
             then coalesce(ml.unit_price, solution_unit_price(ml.id))   -- 원액: 적어 둔 값, 없으면 원료에서 (0205)
           when not ml.is_research then ml.unit_price
           else coalesce(ml.unit_price,
                  (select r.unit_price from material_lot r
                    where r.item_id = ml.item_id and not r.is_research and r.unit_price is not null
                      and (timezone('Asia/Seoul', r.received_at))::date <= p_on
                    order by r.received_at desc, r.lot_no desc limit 1))
         end
    from material_lot ml where ml.id = p_lot
$fn$;
comment on function lot_unit_price(uuid, date) is
  '투입 값을 셈할 단가. 정식 로트는 자기 단가, 원액은 적어 둔 단가 또는 원료 단가에서(solution_unit_price), 연구용 로트는 직접 적은 단가 또는 그 날까지 같은 품목의 가장 늦은 입고 단가 (0198 · 0205)';

grant execute on function solution_unit_price(uuid) to app_role, app_readonly;
grant execute on function lot_unit_price(uuid, date) to app_role, app_readonly;


/* === 2. 배치 원가 - 공정 소모 · 라벨 출력을 재단 전 자재에 ===================== */
create or replace view v_batch_cost as
select wo.id as work_order_id, wo.batch_no,
       -- 원재료: 배치에 지정된 로트에서 장입 장수만큼
       coalesce((select ml.unit_price * wo.sheet_count
                   from material_lot ml where ml.id = wo.material_lot_id), 0) as raw_cost,
       -- 재단 전 공정 자재 (반납을 뺀 양 · 0192) + 배치에 걸린 재고 조정 소모 (공정 소모 · 라벨 출력 · 0205)
       coalesce((select sum(n.net_qty * coalesce(lot_unit_price(ml.id, pr.work_date), 0))
                   from v_issue_net n
                   join process_record pr on pr.id = n.process_record_id
                   join material_lot ml on ml.id = n.material_lot_id
                  where pr.work_order_id = wo.id and pr.product_lot_id is null), 0)
       + coalesce((select sum(u.qty * coalesce(lot_unit_price(u.material_lot_id,
                                                                (timezone('Asia/Seoul', u.used_at))::date), 0))
                     from v_material_use u
                    where u.work_order_id = wo.id and u.how <> 'ISSUE'), 0) as pre_cut_cost,
       -- 재단 후 공정 자재 (제품 로트별로 이미 갈림)
       coalesce((select sum(n.net_qty * coalesce(lot_unit_price(ml.id, pr.work_date), 0))
                   from v_issue_net n
                   join process_record pr on pr.id = n.process_record_id
                   join material_lot ml on ml.id = n.material_lot_id
                  where pr.work_order_id = wo.id and pr.product_lot_id is not null), 0) as post_cut_cost,

       -- 공수 · 설비 (재단 전 = 배치 공통분)
       coalesce((select sum(c.hours * c.labour_rate) from v_process_cost c
                  where c.work_order_id = wo.id and c.product_lot_id is null), 0) as pre_cut_labour,
       coalesce((select sum(c.hours * c.equip_rate) from v_process_cost c
                  where c.work_order_id = wo.id and c.product_lot_id is null), 0) as pre_cut_equip,
       coalesce((select sum(c.hours * c.labour_rate) from v_process_cost c
                  where c.work_order_id = wo.id and c.product_lot_id is not null), 0) as post_cut_labour,
       coalesce((select sum(c.hours * c.equip_rate) from v_process_cost c
                  where c.work_order_id = wo.id and c.product_lot_id is not null), 0) as post_cut_equip,

       -- 무엇이 빠졌는가. 화면이 이 수를 그대로 적는다
       (select count(*)::int from v_process_cost c
         where c.work_order_id = wo.id and not c.timed)                            as untimed_records,
       (select count(*)::int from v_process_cost c
         where c.work_order_id = wo.id and c.timed and c.labour_rate is null)      as no_rate_records,
       (select count(distinct c.equipment_id)::int from v_process_cost c
         where c.work_order_id = wo.id and c.equipment_id is not null
           and c.equip_rate is null)                                               as no_equip_cost
  from work_order wo;

create or replace view v_cost_no_price as
select wo.id as work_order_id, wo.batch_no, ml.id as material_lot_id, ml.lot_no,
       i.code as item_code, i.name as item_name
  from work_order wo
  join material_lot ml on ml.id = wo.material_lot_id
  join item i on i.id = ml.item_id
 where ml.unit_price is null and wo.sheet_count > 0 and wo.status <> 'CANCELLED'
   and not wo_is_research(wo.id)   -- 0197
union
select wo.id, wo.batch_no, ml.id, ml.lot_no, i.code, i.name
  from v_issue_net n
  join process_record pr on pr.id = n.process_record_id
  join work_order wo on wo.id = pr.work_order_id
  join material_lot ml on ml.id = n.material_lot_id
  join item i on i.id = ml.item_id
 where lot_unit_price(ml.id, pr.work_date) is null   -- 원액은 원료 단가에서 (0205)
   and n.net_qty > 0 and wo.status <> 'CANCELLED'
   and not wo_is_research(wo.id)   -- 0197
union
/* 재고 조정 소모 (공정 소모 · 라벨 출력 · 0205) */
select wo.id, wo.batch_no, ml.id, ml.lot_no, i.code, i.name
  from (select u.work_order_id, u.material_lot_id, max(u.used_at) as used_at, sum(u.qty) as qty
          from v_material_use u where u.how <> 'ISSUE'
         group by 1, 2) u
  join work_order wo on wo.id = u.work_order_id
  join material_lot ml on ml.id = u.material_lot_id
  join item i on i.id = ml.item_id
 where lot_unit_price(ml.id, (timezone('Asia/Seoul', u.used_at))::date) is null
   and u.qty > 0 and wo.status <> 'CANCELLED'
   and not wo_is_research(wo.id);


/* === 3. 발주서 금액 → 이은 입고 로트 단가 ======================================= */
create or replace function trg_po_lot_price()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_old numeric; v_new numeric;
begin
  v_old := coalesce(old.doc_amount / nullif(old.qty, 0), old.unit_price, old.total_amount / nullif(old.qty, 0));
  v_new := po_price(new.id);
  if v_new is null or v_new is not distinct from v_old then
    return null;
  end if;
  update material_lot
     set unit_price = v_new
   where purchase_order_id = new.id and not is_research
     and (unit_price is null or (v_old is not null and abs(unit_price - v_old) < 0.005));
  return null;
end $fn$;
drop trigger if exists purchase_order_lot_price on purchase_order;
create trigger purchase_order_lot_price after update of doc_amount, unit_price, total_amount, qty on purchase_order
  for each row execute function trg_po_lot_price();


/* === 4. 소요 (몸은 0204 + 위 두 곳) ========================================= */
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
  /* 구성표 밖 자재 (0185) - 그 판 구성표에 없고, 품목 «쓰는 제품» 에 이 제품이 있는 것 */
  offb as (select * from dm_off_bom_items()),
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
  /* 진행 중 지시 - 개당 자재의 개수는 마감 차감과 같은 expected_units (재단 개수, 없으면 예정 · 0194 · 0205) */
  wos as (
    select wo.id, wo.batch_no, wo.device_master_id, wo.sheet_count, nullif(expected_units(wo.id), 0) as units
      from work_order wo
     where wo.status not in ('DONE', 'CANCELLED')
       and not wo_is_research(wo.id)   -- 연구용 배치는 연구용 로트를 쓴다 (0198)
  ),
  wo_req as (
    select wo.id, wo.batch_no, b.component_item_id,
           case when b.basis = 'PER_UNIT' and wo.units is null then null
                else required_qty(o.id, b.component_item_id, wo.sheet_count, coalesce(wo.units, 0))
           end as r
      from wos wo
      join dmr_operation o on o.device_master_id = wo.device_master_id
      join dmr_bom b on b.operation_id = o.id
     /* 배치당 양으로 세는 원액은 계획과 같이 아래 줄로 (0183 · 0205) */
     where not exists (select 1 from fixed f
                        where f.device_master_id = wo.device_master_id and f.solution_item_id = b.component_item_id)
  ),
  wo_bom as (
    select id, batch_no, component_item_id, sum(coalesce(r, 0)) as known_need, bool_or(r is null) as unk
      from wo_req
     group by id, batch_no, component_item_id
  ),
  /* 그 지시가 쓴 양 - 투입 순량 + 재고 조정으로 뺀 공정 소모 · 라벨 출력. 셈은 v_material_use 한 곳 (0204) */
  issued as (
    select u.work_order_id as wo_id, u.item_id, sum(u.qty) as net
      from v_material_use u
     group by u.work_order_id, u.item_id
  ),
  /* 진행 중 지시의 구성표 밖 자재 - 지시 개수로, 그 지시에 투입한 순량은 뺀다 (0185) */
  wo_off as (
    select wo.id, wo.batch_no, x.item_id,
           off_bom_need(x.basis, x.qty, x.per, x.round_up, wo.units::numeric) as r
      from wos wo join offb x on x.device_master_id = wo.device_master_id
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
    /* 구성표 밖 자재 - 계획 한 개에 한 배치, 개수는 장수 x 장당 개수 (0185) */
    select x.item_id, null::text, p.need_on, q.q, q.q is not null, 'PLAN'::text, p.id, p.label
      from plans p join offb x on x.device_master_id = p.device_master_id
      cross join lateral (select off_bom_need(x.basis, x.qty, x.per, x.round_up,
                                 case when p.line_item is not null
                                      then p.sheets * model_per_sheet(p.device_master_id, p.line_item) end) as q) q
    union all
    /*
     * 배치당 양으로 세는 원액 - 진행 중 지시도 한 배치, 그 지시에 넣은 순량은 뺀다 (0205 · 연결 감사 5-9).
     * 지시가 되는 순간 계획에서 빠지고 지시 구성표(Rev.00 에 20X PBS 없음)로만 세어 소요에서 사라졌다
     */
    select f.solution_item_id, null::text, p_from, f.batch_use - coalesce(x.net, 0), true, 'WO'::text, w.id, w.batch_no
      from wos w join fixed f on f.device_master_id = w.device_master_id
      left join issued x on x.wo_id = w.id and x.item_id = f.solution_item_id
     where f.batch_use - coalesce(x.net, 0) > 0
    union all
    select w.id_item, null::text, p_from, w.r - coalesce(x.net, 0), true, 'WO'::text, w.id, w.batch_no
      from (select id, batch_no, item_id as id_item, r from wo_off) w
      left join issued x on x.wo_id = w.id and x.item_id = w.id_item
     where w.r is not null and w.r - coalesce(x.net, 0) > 0
    union all
    select w.item_id, null::text, p_from, null::numeric, false, 'WO'::text, w.id, w.batch_no
      from wo_off w left join issued x on x.wo_id = w.id and x.item_id = w.item_id
     where w.r is null and x.net is null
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


/* === 5. 경영 기간 숫자 (몸은 0197 + 장 손실률 분자) ============================= */
create or replace view v_board_period as
with p as (
  select unnest(array['day', 'week', 'month']) as period
),
made as (
  select p.period,
         case p.period
           when 'day'   then pl.manufactured_on
           when 'week'  then date_trunc('week',  pl.manufactured_on)::date
           else              date_trunc('month', pl.manufactured_on)::date
         end as bucket,
         count(*)::int             as lots,
         sum(pl.qty_produced)::int as produced,
         sum(pl.qty_sample)::int   as sampled
    from product_lot pl, p
   where not pl_is_research(pl.id)   -- 0197
   group by 1, 2
),
shipped as (
  select p.period,
         case p.period
           when 'day'   then s.shipped_at
           when 'week'  then date_trunc('week',  s.shipped_at)::date
           else              date_trunc('month', s.shipped_at)::date
         end as bucket,
         sum(s.qty)::int as shipped
    from shipment s, p
   group by 1, 2
),
/* 제품 부적합. 제조일 기준으로 묶는다 - 만든 것과 견주는 값이므로 */
nc as (
  select p.period,
         case p.period
           when 'day'   then pl.manufactured_on
           when 'week'  then date_trunc('week',  pl.manufactured_on)::date
           else              date_trunc('month', pl.manufactured_on)::date
         end as bucket,
         sum(n.qty) filter (where n.outcome = 'REWORK')::int     as rework,
         sum(n.qty) filter (where n.outcome = 'CONCESSION')::int as concession,
         sum(n.qty) filter (where n.outcome = 'SCRAP')::int      as scrap
    from product_nonconformity n
    join product_lot pl on pl.id = n.product_lot_id, p
   where not pl_is_research(pl.id)   -- 0197
   group by 1, 2
),
/* 재단 전. 장 단위이고 배치 발행일 기준이다 */
charged as (
  select p.period,
         case p.period
           when 'day'   then (timezone('Asia/Seoul', wo.issued_at))::date
           when 'week'  then date_trunc('week',  timezone('Asia/Seoul', wo.issued_at))::date
           else              date_trunc('month', timezone('Asia/Seoul', wo.issued_at))::date
         end as bucket,
         sum(wo.sheet_count)::int as sheets
    from work_order wo, p
   where wo.status <> 'CANCELLED'
     and not wo_is_research(wo.id)   -- 0197
   group by 1, 2
),
wip as (
  select p.period,
         case p.period
           when 'day'   then (timezone('Asia/Seoul', wo.issued_at))::date
           when 'week'  then date_trunc('week',  timezone('Asia/Seoul', wo.issued_at))::date
           else              date_trunc('month', timezone('Asia/Seoul', wo.issued_at))::date
         end as bucket,
         sum(n.sheets) filter (where n.outcome = 'SCRAP')::int  as sheet_scrap,
         sum(n.sheets) filter (where n.outcome = 'REWORK')::int as sheet_rework
    from wip_nonconformity n
    join work_order wo on wo.id = n.work_order_id, p
   where not wo_is_research(wo.id)   -- 0197
     and wo.status <> 'CANCELLED'     -- 분모(charged)와 같은 배치 (0205 · 연결 감사 3-6)
   group by 1, 2
),
spend as (
  select p.period,
         case p.period
           when 'day'   then (timezone('Asia/Seoul', ml.received_at))::date
           when 'week'  then date_trunc('week',  timezone('Asia/Seoul', ml.received_at))::date
           else              date_trunc('month', timezone('Asia/Seoul', ml.received_at))::date
         end as bucket,
         sum(ml.qty_received * coalesce(ml.unit_price, 0)) as amount
    from material_lot ml, p
   where ml.made_on is null
   group by 1, 2
),
keys as (
  select period, bucket from made
  union select period, bucket from shipped
  union select period, bucket from charged
  union select period, bucket from spend
)
select k.period, k.bucket,
       coalesce(made.lots, 0)         as lots,
       coalesce(made.produced, 0)     as produced,
       coalesce(made.sampled, 0)      as sampled,
       coalesce(shipped.shipped, 0)   as shipped,
       coalesce(nc.rework, 0)         as rework,
       coalesce(nc.concession, 0)     as concession,
       coalesce(nc.scrap, 0)          as scrap,
       coalesce(nc.rework, 0) + coalesce(nc.concession, 0) + coalesce(nc.scrap, 0) as found,
       case when coalesce(made.produced, 0) > 0
            then round(coalesce(nc.scrap, 0)::numeric  * 100 / made.produced, 2) end as scrap_pct,
       case when coalesce(made.produced, 0) > 0
            then round(coalesce(nc.rework, 0)::numeric * 100 / made.produced, 2) end as rework_pct,
       coalesce(charged.sheets, 0)      as sheets,
       coalesce(wip.sheet_scrap, 0)     as sheet_scrap,
       coalesce(wip.sheet_rework, 0)    as sheet_rework,
       case when coalesce(charged.sheets, 0) > 0
            then round(coalesce(wip.sheet_scrap, 0)::numeric * 100 / charged.sheets, 2)
       end as sheet_scrap_pct,
       coalesce(spend.amount, 0)        as spend
  from keys k
  left join made    on made.period    = k.period and made.bucket    = k.bucket
  left join shipped on shipped.period = k.period and shipped.bucket = k.bucket
  left join nc      on nc.period      = k.period and nc.bucket      = k.bucket
  left join charged on charged.period = k.period and charged.bucket = k.bucket
  left join wip     on wip.period     = k.period and wip.bucket     = k.bucket
  left join spend   on spend.period   = k.period and spend.bucket   = k.bucket;
