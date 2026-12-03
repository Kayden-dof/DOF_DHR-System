/* ===========================================================================
   0204 · 투입 순량 한 셈 - 연결 감사 묶음 C (사용자 2026-12-03 «서로간의 데이터 연결이 끊이지 않도록 연결해놔줄것»)

   투입은 반납을 뺀 순량(v_issue_net, 0192)이 정본인데, 몇 자리가 총량을 그대로 읽어 같은 사실을 다르게 말했다.

   ── 1. v_material_use - 지시가 자재를 쓴 양 한 곳 ──────────────────────────────────
   투입 순량 + 재고 조정으로 뺀 공정 소모(0200) · 라벨 출력(0186). 소요(material_needs)의 «쓴 양» 과 최소 재고
   제안이 같이 읽는다. 연구용 로트인지(is_research)를 함께 낸다.

   ── 2. 최소 재고 제안 (감사 1-6 · 5-10 · 5-11) ─────────────────────────────────────
     - 지난 개정을 센다 → 현행 판과 곧 시행할 판만 (0196 «현행» 과 같은 답)
     - 구성표 밖 자재(이산화탄소 등)를 못 본다 → off_bom_need x 4 배치로 선을 잡는다. 개당 포장재는 2,000 규칙 그대로
     - 근거 글의 수를 다듬다 끝의 0 을 지워 50 이 5, 10 이 1 로 적혔다 → trim_scale
     - 사용량 셈이 총 투입 · 연구용 로트 포함 · 공정 소모 빠짐 → v_material_use, 연구용 빼고

   ── 3. 검토 플래그 (감사 1-10 · 2-9) ───────────────────────────────────────────────
   «기한 경과» · «미승인 공급자» · «참조 불일치» 가 다 되돌린 투입 줄까지 짚었다. 그 줄은 종이에도 현장 화면에도
   없다. 같은 함수의 «수량 불일치» · «구간 이탈» 처럼 순량이 남은 줄만 본다. 함수 몸은 0156 · 0194 그대로다.

   다시 돌려도 된다 (뷰 · 함수는 다시 정의).
=========================================================================== */


/* === 1. 지시가 자재를 쓴 양 ================================================= */
create or replace view v_material_use as
select pr.work_order_id, ml.item_id, mi.material_lot_id, ml.is_research,
       mi.issued_at as used_at, n.net_qty as qty, 'ISSUE'::text as how
  from v_issue_net n
  join material_issue mi on mi.id = n.material_issue_id
  join process_record pr on pr.id = mi.process_record_id
  join material_lot ml on ml.id = mi.material_lot_id
union all
/* 라벨 출력을 지우면 되돌린 줄(+)이 함께 잡혀 상쇄된다 */
select sm.work_order_id, ml.item_id, sm.material_lot_id, ml.is_research,
       sm.registered_at, -sm.qty, sm.reason_code
  from stock_movement sm
  join material_lot ml on ml.id = sm.material_lot_id
 where sm.type = 'ADJUSTMENT' and sm.work_order_id is not null
   and sm.reason_code in ('공정 소모', '라벨 출력');

comment on view v_material_use is
  '지시가 자재를 쓴 양 - 투입 순량(v_issue_net) + 재고 조정으로 뺀 공정 소모 · 라벨 출력 (0204). 소요 · 최소 재고 제안이 같이 읽는다';

grant select on v_material_use to app_role, app_readonly;


/* === 소요 - «쓴 양» 을 v_material_use 로 (몸은 0200 그대로) ===================== */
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
  wo_req as (
    select wo.id, wo.batch_no, b.component_item_id,
           case when b.basis = 'PER_UNIT' and wo.planned_units is null then null
                else required_qty(o.id, b.component_item_id, wo.sheet_count, coalesce(wo.planned_units, 0))
           end as r
      from work_order wo
      join dmr_operation o on o.device_master_id = wo.device_master_id
      join dmr_bom b on b.operation_id = o.id
     where wo.status not in ('DONE', 'CANCELLED')
       and not wo_is_research(wo.id)   -- 연구용 배치는 연구용 로트를 쓴다 (0198)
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
           off_bom_need(x.basis, x.qty, x.per, x.round_up, wo.planned_units::numeric) as r
      from work_order wo join offb x on x.device_master_id = wo.device_master_id
     where wo.status not in ('DONE', 'CANCELLED')
       and not wo_is_research(wo.id)   -- 연구용 배치는 연구용 로트를 쓴다 (0198)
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


/* === 2. 최소 재고 제안 (몸은 0176 + 위 세 곳) ================================ */
create or replace function suggest_min_stock(p_days int default 90)
returns int language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  c_sheets constant int := 20;      -- 표준 배치 장입 (사용자 2026-11-26 «20장입»)
  c_pack_min constant int := 2000;  -- 개당 기준 포장재의 최소 재고선 (사용자 2026-11-26 «지금은 2000장»)
  n int := 0; r record; v_min numeric; v_basis text; v_detail text; v_done uuid[] := '{}';
begin
  for r in
    with base as (
      /*
       * 현행 판과 곧 시행할 판. 둘의 구성표가 다를 수 있다 - 품목마다 큰 쪽을 쓴다 (pick). 새 개정이 시행돼도
       * 옛 개정이 ACTIVE 로 남으므로(0196) 지난 개정은 뺀다 - 발행 · 계획과 같은 «현행» (0204 · 연결 감사 5-10)
       */
      select dm.id, dm.product_code, dm.revision, dm.expected_units
        from device_master dm
       where dm.status = 'ACTIVE'
         and (dm_is_current(dm.id) or not dm_effective(dm.id))
    ),
    small as (
      /* 가장 작은 형명 = 원료 한 장에서 가장 많이 나오는 형명 */
      select b.id as dm,
             (select m.code from dm_models(b.id) m
               where model_per_sheet(b.id, m.id) is not null
               order by model_per_sheet(b.id, m.id) desc, m.code limit 1) as code,
             (select max(model_per_sheet(b.id, m.id)) from dm_models(b.id) m) as per_sheet
        from base b
    ),
    line as (
      select b.id as dm, b.product_code, b.revision, bom.component_item_id as item_id, bom.basis::text as basis,
             case bom.basis
               when 'SHEET_TIER' then (
                 select t.qty from dmr_bom_tier t
                  where t.dmr_bom_id = bom.id and c_sheets >= t.min_sheets
                    and (t.max_sheets is null or c_sheets <= t.max_sheets)
                  order by t.min_sheets desc limit 1)
               when 'PER_UNIT' then bom.qty_per_unit * coalesce(c_sheets * s.per_sheet, b.expected_units)
             end as qty
        from base b
        join small s on s.dm = b.id
        join dmr_operation o on o.device_master_id = b.id
        join dmr_bom bom on bom.operation_id = o.id
    ),
    direct as (
      select item_id, dm, product_code, revision, sum(qty) as per_batch, bool_or(basis = 'PER_UNIT') as per_unit
        from line where qty is not null group by item_id, dm, product_code, revision
    ),
    /* 원액 한 단위(사용 단위)를 만들 때 든 원료의 양 - 지난 원액 제조 기록의 합으로 */
    sol as (
      select sl.item_id as solution_item, sum(sl.qty_received) as made
        from material_lot sl
       where sl.id in (select solution_lot_id from v_solution_input)
       group by sl.item_id
    ),
    past as (
      select sl.item_id as solution_item, ml.item_id as input_item, sum(v.qty) / s.made as per_unit
        from v_solution_input v
        join material_lot sl on sl.id = v.solution_lot_id
        join material_lot ml on ml.id = v.material_lot_id
        join sol s on s.solution_item = sl.item_id
       where s.made > 0
       group by sl.item_id, ml.item_id, s.made
    ),
    /*
     * 원액 1 단위(사용 단위)에 드는 원료. 처방표(solution_recipe, 0176)가 있으면 처방, 없으면 지난 제조
     * 기록의 비율. 20X PBS 의 하나뿐인 로트 L261105-01 은 제이인산나트륨을 오기대로 14.41 g 넣어 만들어
     * 지난 비율로는 열 배 작게 셈된다 (사용자 2026-11-27 «1L 단위로 소비량 계산해서»).
     */
    ratio as (
      select sr.solution_item_id as solution_item, sr.input_item_id as input_item, sr.qty_per_unit as per_unit,
             true as recipe
        from solution_recipe sr
      union all
      select p.solution_item, p.input_item, p.per_unit, false
        from past p
       where not exists (select 1 from solution_recipe sr where sr.solution_item_id = p.solution_item)
    ),
    /*
     * 한 배치 사용량을 정해 둔 원액 (item.batch_use, 0176 · 사용자 2026-11-27 «1배치에 3.2L 쓴다고 하고»).
     * 그 원액을 어느 판 구성표에든 둔 제품이면, 그 제품의 발효 판마다 이 사용량을 쓴다 - 20X PBS 는 작성 중인
     * DX2401 Rev.01 구성표에만 있고 시행 중인 Rev.00 서면에는 투입자재로 없지만, 현장은 작업표준서대로 쓴다.
     * 정해 둔 원액은 구성표 셈(direct)으로 다시 세지 않는다.
     */
    fixed_use as (
      select distinct b.id as dm, b.product_code, b.revision, si.id as solution_item, si.batch_use as per_batch
        from item si
        join dmr_bom bom2 on bom2.component_item_id = si.id
        join dmr_operation o2 on o2.id = bom2.operation_id
        join device_master dm2 on dm2.id = o2.device_master_id
        join base b on b.product_code = dm2.product_code
       where si.type = 'SOLUTION' and si.batch_use is not null
    ),
    sol_line as (
      select d.dm, d.product_code, d.revision, d.item_id as solution_item, d.per_batch, null::numeric as fixed
        from direct d join item si on si.id = d.item_id
       where si.type = 'SOLUTION' and si.batch_use is null
      union all
      select f.dm, f.product_code, f.revision, f.solution_item, f.per_batch, f.per_batch from fixed_use f
    ),
    via as (
      select ra.input_item as item_id, s.dm, s.product_code, s.revision,
             sum(s.per_batch * ra.per_unit) as per_batch,
             string_agg(distinct si.code
                        || case when s.fixed is not null
                                then format(' 배치당 %s %s', trim_scale(s.fixed)::text, si.usage_uom)
                                else '' end
                        || case when ra.recipe then format(' · 1 %s 당 처방', si.usage_uom) else ' · 지난 제조 비율' end, ' · ') as through
        from sol_line s
        join ratio ra on ra.solution_item = s.solution_item
        join item si on si.id = s.solution_item
       group by ra.input_item, s.dm, s.product_code, s.revision
    ),
    /*
     * 구성표 밖 자재 (0185 · 이산화탄소 · 차트 라벨 · 박스 등). 소요 · 수주 알림이 세는 그 양을 선에도 센다 -
     * 배치 기준은 그 양, 개수 기준은 가장 작은 형명 개수로 (0204 · 연결 감사 5-11). 배치마다 올리는 것(박스)은
     * 개당 포장재가 아니라 배치 셈이다.
     */
    offb as (
      select x.item_id, b.id as dm, b.product_code, b.revision,
             off_bom_need(x.basis, x.qty, x.per, x.round_up,
                          coalesce(c_sheets * s.per_sheet, b.expected_units)::numeric) as per_batch,
             (x.basis = 'UNIT' and not x.round_up) as per_unit,
             format('구성표 밖 %s %s', trim_scale(x.qty)::text,
                    case when x.basis = 'BATCH' then '배치당'
                         else format('제품 %s개당%s', trim_scale(x.per)::text,
                                     case when x.round_up then ' · 배치마다 올림' else '' end) end) as through
        from base b
        join small s on s.dm = b.id
        join dm_off_bom_items() x on x.device_master_id = b.id
    ),
    total as (
      select item_id, dm, product_code, revision, sum(per_batch) as per_batch,
             bool_or(per_unit) as per_unit, string_agg(through, ' · ') as through
        from (select item_id, dm, product_code, revision, per_batch, per_unit, null::text as through from direct
              union all
              select item_id, dm, product_code, revision, per_batch, false, through from via
              union all
              select item_id, dm, product_code, revision, per_batch, per_unit, through from offb
               where per_batch is not null) u
       group by item_id, dm, product_code, revision
    ),
    pick as (
      select distinct on (t.item_id) t.*, s.code as small_code, s.per_sheet
        from total t join small s on s.dm = t.dm
       where t.per_batch > 0
       order by t.item_id, t.per_batch desc
    )
    select i.id, i.usage_uom, i.type::text as type, p.product_code, p.revision, p.per_batch, p.per_unit, p.through,
           p.small_code, p.per_sheet
      from pick p join item i on i.id = p.item_id
     where i.is_active
       and i.type <> 'SOLUTION'   -- 자체 생산 원액은 선을 두지 않는다 (0172). 원료 셈(via)에는 그대로 든다
  loop
    v_detail := format('한 배치 소요 %s %s (%s %s · %s장%s%s)',
                       trim(trailing '.' from trim(trailing '0' from round(r.per_batch, 3)::text)),
                       r.usage_uom, r.product_code, r.revision, c_sheets,
                       case when r.per_unit and r.small_code is not null
                            then format(' · 가장 작은 형명 %s 장당 %s개', r.small_code, r.per_sheet) else '' end,
                       case when r.through is null then ''
                            when r.through like '구성표 밖%' then ' · ' || r.through
                            else format(' · 원액 %s', r.through) end);
    if r.type = 'PACK' and r.per_unit then
      /* 개당 기준 포장재는 지금은 고정 수량 (사용자 2026-11-26 «포장재 최소 수량은 2000장으로 합시다 지금은») */
      v_min := c_pack_min;
      v_basis := format('포장재 최소 수량 %s (사용자 2026-11-26) · 참고 %s', c_pack_min, v_detail);
    else
      /* 개수로 세는 단위는 올린다 */
      v_min := case when r.usage_uom in ('EA', '개', '장', '매', '통', '병', 'BOX', 'box', '박스', 'roll', 'ROLL', '롤')
                    then ceil(r.per_batch * 4) else round(r.per_batch * 4, 3) end;
      v_basis := v_detail || ' x 4 배치';
    end if;
    /*
     * 직접 정정한 선은 두고 자동값 · 근거만 고친다 (0175 · 사용자 2026-11-27 «재고에서 최소 재고선을
     * 바로 고칠 수 있도록»). 자동값은 늘 새로 셈해 둬야 «자동값으로 되돌리기» 가 지금 구성표의 값으로 간다.
     */
    update item
       set min_stock = case when min_stock_manual then min_stock else v_min end,
           min_stock_auto = v_min, min_stock_basis = v_basis
     where id = r.id
       and ((not min_stock_manual and min_stock is distinct from v_min)
            or min_stock_auto is distinct from v_min
            or min_stock_basis is distinct from v_basis);
    v_done := v_done || r.id;
    n := n + 1;
  end loop;

  /*
   * 구성표에도 원액 원료에도 구성표 밖 사용량에도 없는 품목: 사용량 셈을 제안값으로만 (0015 · 0169).
   * 쓴 양은 소요(material_needs)와 같은 v_material_use - 반납을 뺀 투입 + 공정 소모 · 라벨 출력, 연구용 로트는
   * 빼고 (0204 · 연결 감사 1-6 · 5-11)
   */
  for r in
    select i.id, i.usage_uom, coalesce(i.lead_days, 14) as lead_days,
           coalesce(sum(u.qty), 0) as used,
           count(distinct u.work_order_id) as batches
      from item i
      left join v_material_use u on u.item_id = i.id and not u.is_research
           and u.used_at >= now() - make_interval(days => p_days)
     where i.is_active and i.type not in ('FIN', 'SOLUTION')
       and not (i.id = any(v_done))
     group by i.id
  loop
    if r.used > 0 then
      update item
         set min_stock_auto = ceil(r.used / p_days::numeric * r.lead_days * 1.5),
             min_stock_basis = format(
               '최근 %s일 사용량 %s %s (배치 %s건) 기준. 일평균 x 리드타임 %s일 x 1.5',
               p_days, round(r.used, 2), r.usage_uom, r.batches, r.lead_days)
       where id = r.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $fn$;

comment on function suggest_min_stock(int) is
  '최소 재고선: 현행 · 곧 시행할 판의 표준 배치 20장 소요 x 4 (포장재는 가장 작은 형명, 원액 원료는 처방 x 원액 사용량, 구성표 밖 자재 포함)를 min_stock 으로. 직접 정정한 품목은 선을 두고 자동값만. 그 밖은 v_material_use 사용량 셈을 제안값으로. 자체 생산(원액 · 완제품)은 두지 않는다 (0172 · 0175 · 0176 · 0204)';


/* === 3. 검토 플래그 - 순량이 남은 줄만 =========================================== */
create or replace function review_flags_base(p_wo uuid)
returns table (kind text, detail text, day_no int, ref text)
language sql stable as $$

  select '수량 불일치'::text,
         format('%s %s: 불출 %s, 반납 %s - 반납이 더 큼',
                i.name, ml.lot_no,
                trim(to_char(x.issued, 'FM999999990.###')),
                trim(to_char(x.returned, 'FM999999990.###'))),
         null::int, ml.lot_no
    from (
      select mi.material_lot_id,
             sum(mi.qty) as issued,
             coalesce((select sum(sm.qty) from stock_movement sm
                        where sm.work_order_id = p_wo
                          and sm.type = 'RETURN'
                          and sm.material_lot_id = mi.material_lot_id), 0) as returned
        from material_issue mi
        join process_record pr on pr.id = mi.process_record_id
       where pr.work_order_id = p_wo
       group by mi.material_lot_id
    ) x
    join material_lot ml on ml.id = x.material_lot_id
    join item i on i.id = ml.item_id
   where x.returned > x.issued

  union all

  select '구간 이탈'::text,
         format('%s(%s) %s: 장입 %s장 기준 %s %s 인데 %s %s 기입',
                o.name, o.code, i.name, wo.sheet_count,
                trim(to_char(x.need, 'FM999999990.###'))
                  || case when x.need_max > x.need
                          then '~' || trim(to_char(x.need_max, 'FM999999990.###')) else '' end,
                i.usage_uom,
                trim(to_char(x.put,  'FM999999990.###')), i.usage_uom),
         pr.day_no, o.code
    from (
      /* 투입 - 반납 (0154). 반납은 stock_movement 의 RETURN 줄이다 (0041 · 0056) */
      select pr2.id as pr_id, ml2.item_id,
             sum(mi2.qty - coalesce((select sum(sm.qty) from stock_movement sm
                                      where sm.material_issue_id = mi2.id and sm.type = 'RETURN'), 0)) as put,
             required_qty(pr2.operation_id, ml2.item_id, wo2.sheet_count, 0) as need,
             required_qty_max(pr2.operation_id, ml2.item_id, wo2.sheet_count) as need_max
        from material_issue mi2
        join process_record pr2 on pr2.id = mi2.process_record_id
        join work_order wo2 on wo2.id = pr2.work_order_id
        join material_lot ml2 on ml2.id = mi2.material_lot_id
       where pr2.work_order_id = p_wo
       group by pr2.id, ml2.item_id, pr2.operation_id, wo2.sheet_count
    ) x
    join process_record pr on pr.id = x.pr_id
    join dmr_operation o on o.id = pr.operation_id
    join work_order wo on wo.id = pr.work_order_id
    join item i on i.id = x.item_id
    join dmr_bom b on b.operation_id = pr.operation_id and b.component_item_id = x.item_id
   where b.basis = 'SHEET_TIER'
     and x.need is not null
     and (x.put < x.need or x.put > coalesce(x.need_max, x.need))

  union all

  select '기입 누락'::text,
         format('%s(%s) %s일차: 자재를 기록하지 않고 마감함 - 사유 "%s"',
                o.name, o.code, pr.day_no, pr.no_material_reason),
         pr.day_no, o.code
    from process_record pr
    join dmr_operation o on o.id = pr.operation_id
   where pr.work_order_id = p_wo
     and pr.no_material_reason is not null
     /* 기록서에 «-»(사용 안 함)로 적은 자재는 적지 않은 것이 아니다 (0155) */
     and pr.no_material_reason not like '사용 안 함 · %'
     /* 로트 없이 쓰는 소모품만 걸린 공정은 적을 자재가 없다 (0129) */
     and exists (select 1 from dmr_bom b join item bi on bi.id = b.component_item_id
                  where b.operation_id = pr.operation_id and bi.lot_tracked)

  union all

  select '참조 불일치'::text,
         format('지정 원재료는 %s 인데 %s 가 투입됨 (%s · %s)',
                spec.lot_no, ml.lot_no, o.name, o.code),
         pr.day_no, ml.lot_no
    from material_issue mi
    join v_issue_net n on n.material_issue_id = mi.id and n.net_qty > 0   -- 다 되돌린 줄은 종이에 없다 (0204)
    join process_record pr on pr.id = mi.process_record_id
    join dmr_operation o on o.id = pr.operation_id
    join material_lot ml on ml.id = mi.material_lot_id
    join item i on i.id = ml.item_id
    join work_order wo on wo.id = pr.work_order_id
    join material_lot spec on spec.id = wo.material_lot_id
   where pr.work_order_id = p_wo
     and i.type = 'RAW'
     and ml.id <> wo.material_lot_id

  union all

  /* --- 8. 예정 개수와 재단 개수가 다름 (형명별이 아니라 총량) ------------- */
  select '수량 불일치'::text,
         format('예정 %s개, 재단 %s개', wo.planned_units, x.made),
         null::int, wo.batch_no
    from work_order wo
    join (
      select work_order_id, sum(qty_produced)::int as made
        from product_lot where work_order_id = p_wo group by work_order_id
    ) x on x.work_order_id = wo.id
   where wo.id = p_wo
     and wo.planned_units is not null
     and x.made <> wo.planned_units
$$;

grant execute on function review_flags_base(uuid) to app_role;

create or replace function review_flags(p_wo uuid)
returns table (kind text, detail text, day_no int, ref text)
language plpgsql stable
security definer
set search_path = pg_catalog, public, pg_temp
set plan_cache_mode = force_generic_plan as $$
#variable_conflict use_column
begin
  return query
  select r.kind, r.detail, r.day_no, r.ref
    from review_flags_base(p_wo) r

  union all

  /* 유효기한이 지난 자재가 들어갔는가 (§8.5 "기입 누락" 이 아니라 사실 대조) */
  select distinct '기한 경과'::text,
         format('%s %s일차: %s %s - 유효기한 %s, 투입일 %s',
                o.code, pr.day_no, i.name, ml.lot_no,
                to_char(ml.expiry_date, 'YYYY-MM-DD'),
                to_char(pr.work_date,  'YYYY-MM-DD')),
         pr.day_no, ml.lot_no
    from material_issue mi
    join v_issue_net n on n.material_issue_id = mi.id and n.net_qty > 0   -- 다 되돌린 줄은 짚지 않는다 (0204)
    join process_record pr on pr.id = mi.process_record_id
    join dmr_operation o on o.id = pr.operation_id
    join material_lot ml on ml.id = mi.material_lot_id
    join item i on i.id = ml.item_id
   where pr.work_order_id = p_wo
     and ml.expiry_date is not null
     and ml.expiry_date < pr.work_date

  union all

  /*
   * 공급자.
   *
   * 승인기한은 날짜라 그 날 유효했는지 물을 수 있다. 상태는 이력이 없어서
   * 그 날 무엇이었는지 모른다 - 그래서 "지금" 이라고 밝혀 적는다.
   */
  select distinct '미승인 공급자'::text,
         format('%s %s일차: %s %s - 공급자 %s %s',
                o.code, pr.day_no, i.name, ml.lot_no, s.name,
                case when s.approved_until is not null and s.approved_until < pr.work_date
                     then '승인기한이 ' || to_char(s.approved_until, 'YYYY-MM-DD')
                          || ' 로 투입일 ' || to_char(pr.work_date, 'YYYY-MM-DD') || ' 이전'
                     else '상태가 지금 ' || s.status end),
         pr.day_no, ml.lot_no
    from material_issue mi
    join v_issue_net n on n.material_issue_id = mi.id and n.net_qty > 0   -- 다 되돌린 줄은 짚지 않는다 (0204)
    join process_record pr on pr.id = mi.process_record_id
    join dmr_operation o on o.id = pr.operation_id
    join material_lot ml on ml.id = mi.material_lot_id
    join item i on i.id = ml.item_id
    join supplier s on s.id = ml.supplier_id
   where pr.work_order_id = p_wo
     and (s.status <> 'APPROVED'
          or (s.approved_until is not null and s.approved_until < pr.work_date))

  union all

  /*
   * 제품 개수 기준 자재 (§8.5 "수량 불일치").
   *
   * 장입 구간 기준은 0023 부터 보고 있었는데 제품 개수 기준은 아무도 안 봤다.
   * 포장재 · 라벨이 여기 해당한다. 다시 포장한 것이 있으면 그만큼 더 드므로
   * 기록에 적힌 재포장 수량을 더해 견준다.
   */
  select '수량 불일치'::text,
         format('%s %s일차 %s: %s - 제품 %s개%s 기준 %s %s 인데 %s %s 기입',
                o.code, pr.day_no, pl.lot_no, i.name, pl.qty_produced,
                case when coalesce(pr.rework_qty, 0) > 0
                     then ' + 재포장 ' || pr.rework_qty || '개' else '' end,
                trim(to_char(x.need, 'FM999999990.###')), i.usage_uom,
                trim(to_char(x.put,  'FM999999990.###')), i.usage_uom),
         pr.day_no, o.code
    from (
      select pr2.id as pr_id, ml2.item_id, sum(n2.net_qty) as put,
             required_qty(pr2.operation_id, ml2.item_id, wo2.sheet_count,
                          expected_units(pr2.work_order_id, pr2.product_lot_id, pr2.rework_qty)) as need   -- 개수 한 곳 (0194)
        from material_issue mi2
        join v_issue_net n2 on n2.material_issue_id = mi2.id   /* 반납을 뺀 양 (0192) */
        join process_record pr2 on pr2.id = mi2.process_record_id
        join work_order wo2 on wo2.id = pr2.work_order_id
        join product_lot pl2 on pl2.id = pr2.product_lot_id
        join material_lot ml2 on ml2.id = mi2.material_lot_id
       where pr2.work_order_id = p_wo
       group by pr2.id, ml2.item_id, pr2.operation_id, wo2.sheet_count,
                pl2.qty_produced, pr2.rework_qty
    ) x
    join process_record pr on pr.id = x.pr_id
    join product_lot pl on pl.id = pr.product_lot_id
    join dmr_operation o on o.id = pr.operation_id
    join item i on i.id = x.item_id
    join dmr_bom b on b.operation_id = pr.operation_id
                  and b.component_item_id = x.item_id
   where b.basis = 'PER_UNIT'
     and x.need is not null
     and x.put <> x.need


  union all

  /* 기록서에 적은 로트가 이 공정의 투입에 없다 (0194 · 알림만) */
  select '기록서 ≠ 투입'::text,
         format('%s %s일차: 기록서에 %s %s 을(를) 적었는데 이 공정의 투입 기록이 없습니다',
                o.code, pr.day_no, u.item_name, u.lot_no),
         pr.day_no, u.lot_no
    from process_record pr
    join dmr_operation o on o.id = pr.operation_id
    cross join lateral br_unissued_lots(pr.id) u
   where pr.work_order_id = p_wo

  order by 3 nulls last, 1, 2;
end
$$;

grant execute on function review_flags(uuid) to app_role;
