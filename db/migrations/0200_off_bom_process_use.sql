/* ===========================================================================
   0200 · 구성표 밖 자재를 공정 마감 때 재고에서 뺀다 - 이산화탄소 (사용자 2026-12-03)

   «지금 초임계 처리하면 이산화탄소 소비 어떻게 계산되고있지?» · «총 3통일때 4번까지 돌려지더라고.
    그거 계산해서 소비 잡아줘»

   이산화탄소(RM-017)는 제조기록서 구성표에 없어 «구성표 밖 사용량»(0185)으로 소요 · 알림에만 잡혔고, 초임계를
   해도 재고는 그대로였다 (12-01 B261201-01 초임계 뒤에도 2병). 구성표는 서면 제조기록서를 옮긴 것이라 줄을
   더하지 않는다. 대신 품목에 «빼는 공정» 을 둔다.

     item.use_op_code               이 공정(코드)을 마감할 때 구성표 밖 사용량만큼 재고에서 뺀다. 판이 바뀌어도
                                    코드는 같다 (print_op_code 와 같게). 비면 빼지 않는다 (소요 · 알림만)
     stock_movement.process_record_id  그 소모를 뺀 공정 기록 - 한 기록에 한 번만 빼는 표시

   complete_process: 0198 의 몸 그대로 + 마감 끝에 위 품목을 오래된 입고부터 재고 조정(사유 '공정 소모')으로 뺀다.
     투입(material_issue)으로 적으면 제조기록서 · 추적 보고서에 나간다 - 리본(0186)과 같은 길이다.
     양은 소요 셈과 같은 off_bom_need (배치마다면 그 양). 쓰지 않는(비활성) 품목 · 그 판 구성표에 있는 품목은
     dm_off_bom_items 가 이미 거른다. 연구용 배치는 빼지 않는다. 모자라면 있는 만큼만 - 막지 않는다.
   material_needs: 0198 의 몸 그대로 + 진행 중 지시가 «쓴 양» 에 재고 조정으로 뺀 소모(공정 소모 · 라벨 출력)를
     넣는다. 빼 놓고 마감 전까지 소요로 또 세던 것(리본 · 차트 라벨도)을 막는다. 돌려주는 칸은 그대로다.

   자료(이산화탄소 배치당 0.75 병 · 빼는 공정 WS-DX2401-02)는 넣지 않는다 - 운영에 따로 적는다. 다시 돌려도 된다.
=========================================================================== */


/* === 1. 칸 =============================================================== */
alter table item add column if not exists use_op_code text;
comment on column item.use_op_code is
  '이 공정 코드를 마감할 때 구성표 밖 사용량만큼 재고에서 뺀다 (0200). 비면 소요 · 알림에만 센다';

alter table stock_movement add column if not exists process_record_id uuid
  references process_record(id) on delete set null;
comment on column stock_movement.process_record_id is
  '공정 마감 때 뺀 구성표 밖 자재의 그 공정 기록 (0200). 한 기록에 한 번만 뺀다';
create index if not exists stock_movement_pr_idx on stock_movement (process_record_id)
  where process_record_id is not null;


/* === 2. 공정 마감 (0198 그대로 + 구성표 밖 자재 빼기) ===================== */
create or replace function complete_process(p_pr uuid)
returns void language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  v_wo uuid; v_op uuid; v_reason text; missing text;
  v_worker uuid; v_sheets int; v_units int;
  c record; l record; v_left numeric; v_take numeric; v_unused text[];
begin
  select pr.work_order_id, pr.operation_id, pr.no_material_reason, pr.worker_id,
         w.sheet_count, expected_units(pr.work_order_id, pr.product_lot_id, pr.rework_qty)  -- 개수 한 곳 (0194)
    into v_wo, v_op, v_reason, v_worker, v_sheets, v_units
    from process_record pr
    join work_order w on w.id = pr.work_order_id
    left join product_lot pl on pl.id = pr.product_lot_id
   where pr.id = p_pr for update of pr;

  if not found then
    raise exception '공정 기록을 찾을 수 없습니다';
  end if;

  if v_reason is null then
    select string_agg(i.name, ', ') into missing
      from dmr_bom b join item i on i.id = b.component_item_id
     where b.operation_id = v_op
       and i.lot_tracked
       and not exists (
         select 1 from material_issue mi
           join material_lot ml on ml.id = mi.material_lot_id
          where mi.process_record_id = p_pr
            and ml.item_id = b.component_item_id);

    if missing is not null then
      raise exception 'S05: 자재가 기록되지 않았습니다 (%). 기록하거나 해당없음 사유를 입력하십시오', missing;
    end if;

  end if;

  /* «사용 안 함 · 품목 …» 사유(현장 «-»)는 그 품목만 뺀다 (0194). 다른 사유는 지금처럼 자동 투입을 건너뛴다 */
  if v_reason like '사용 안 함 · %' then
    v_unused := string_to_array(substr(v_reason, length('사용 안 함 · ') + 1), ' · ');
  end if;

  if v_reason is null or v_unused is not null then
    /* 로트 없이 쓰는 소모품: 구성표 소요량만큼 오래된 입고부터 (0144) */
    for c in
      select b.component_item_id as item_id,
             required_qty(v_op, b.component_item_id, v_sheets, v_units) as need
        from dmr_bom b join item i on i.id = b.component_item_id
       where b.operation_id = v_op and not i.lot_tracked
         and i.is_active   -- 쓰지 않는(비활성) 품목은 구성표에 남아 있어도 투입하지 않는다 (0190)
         and not (i.name = any(coalesce(v_unused, '{}'::text[])))   -- 기록서에 «-» 로 적은 품목 (0194)
    loop
      continue when c.need is null or c.need <= 0;
      continue when exists (
        select 1 from material_issue mi join material_lot ml on ml.id = mi.material_lot_id
         where mi.process_record_id = p_pr and ml.item_id = c.item_id);
      /* 연구용 배치의 소모품은 정식 재고를 찾지 않고 그 품목의 연구용 로트에서 한 줄 (0198) */
      if wo_is_research(v_wo) then
        insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
        values (p_pr, research_lot_for(c.item_id), c.need, coalesce(current_user_id(), v_worker));
        continue;
      end if;
      v_left := c.need;
      for l in
        select id, qty_available from material_lot
         where item_id = c.item_id and status = 'AVAILABLE' and qty_available > 0
           and (expiry_date is null or expiry_date >= (now() at time zone 'Asia/Seoul')::date)
         order by received_at, lot_no
         for update
      loop
        exit when v_left <= 0;
        v_take := least(v_left, l.qty_available);
        insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
        values (p_pr, l.id, v_take, coalesce(current_user_id(), v_worker));
        v_left := v_left - v_take;
      end loop;
    end loop;
  end if;

  /* 구성표 밖 자재를 이 공정 마감 때 재고에서 뺀다 (0200 · 이산화탄소). 제조기록서의 자재가 아니라서
     투입(material_issue)이 아니라 재고 조정(사유 '공정 소모')으로 줄인다 - 종이 · 추적 보고서에 나가지 않는다 (0186 과 같게).
     양은 소요 셈과 같은 off_bom_need. 공정 기록마다 한 번. 모자라면 있는 만큼만 - 막지 않는다.
     연구용 배치는 정식 재고에서 빼지 않는다 (0198 과 같게) */
  if (v_reason is null or v_unused is not null) and not wo_is_research(v_wo) then
    for c in
      select i.id as item_id, i.name, i.usage_uom, o.code as op_code,
             off_bom_need(x.basis, x.qty, x.per, x.round_up, v_units::numeric) as need
        from dmr_operation o
        join dm_off_bom_items() x on x.device_master_id = o.device_master_id
        join item i on i.id = x.item_id
       where o.id = v_op and i.use_op_code = o.code
         and not (i.name = any(coalesce(v_unused, '{}'::text[])))
    loop
      continue when c.need is null or c.need <= 0;
      continue when exists (
        select 1 from stock_movement sm join material_lot ml on ml.id = sm.material_lot_id
         where sm.process_record_id = p_pr and ml.item_id = c.item_id);
      v_left := c.need;
      for l in
        select id, qty_available from material_lot
         where item_id = c.item_id and status = 'AVAILABLE' and qty_available > 0 and not is_research
           and (expiry_date is null or expiry_date >= (now() at time zone 'Asia/Seoul')::date)
         order by received_at, lot_no
         for update
      loop
        exit when v_left <= 0;
        v_take := least(v_left, l.qty_available);
        insert into stock_movement (material_lot_id, type, qty, work_order_id, reason_code, reason_detail,
                                    registered_by, process_record_id)
        values (l.id, 'ADJUSTMENT', -v_take, v_wo, '공정 소모',
                format('%s 마감 · %s 배치 사용량 %s %s', c.op_code, c.name, trim_scale(c.need), c.usage_uom),
                coalesce(current_user_id(), v_worker), p_pr);
        v_left := v_left - v_take;
      end loop;
    end loop;
  end if;

  update process_record set ended_at = coalesce(ended_at, now()) where id = p_pr;

  update work_order set status = 'IN_PROCESS'
   where id = v_wo and status = 'ISSUED';
end $fn$;

comment on function complete_process(uuid) is
  '공정 마감. S05 확인, 로트 없이 쓰는 소모품은 구성표 소요량만큼 자동 투입, 빼는 공정이 이 공정인 구성표 밖 자재는 재고 조정(공정 소모)으로 뺀다, 지시를 공정 중으로 (0144 · 0190 · 0194 · 0198 · 0200)';


/* === 3. 자재 소요 (0198 그대로 + 재고 조정으로 뺀 지시 소모를 쓴 양에) ===== */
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
  issued as (
    select u.wo_id, u.item_id, sum(u.net) as net
      from (
        select pr.work_order_id as wo_id, ml.item_id,
               mi.qty - coalesce((select sum(sm.qty) from stock_movement sm
                                   where sm.material_issue_id = mi.id and sm.type = 'RETURN'), 0) as net
          from material_issue mi
          join process_record pr on pr.id = mi.process_record_id
          join material_lot ml on ml.id = mi.material_lot_id
        union all
        /* 투입이 아니라 재고 조정으로 뺀 그 지시의 소모 - 공정 소모(0200) · 라벨 출력(0186 · 0187).
           빼 놓고 소요로 또 세지 않게 한다. 라벨 출력을 지우면 되돌린 줄(+)이 함께 잡혀 상쇄된다 */
        select sm.work_order_id, ml.item_id, -sm.qty
          from stock_movement sm
          join material_lot ml on ml.id = sm.material_lot_id
         where sm.type = 'ADJUSTMENT' and sm.work_order_id is not null
           and sm.reason_code in ('공정 소모', '라벨 출력')
      ) u
     group by u.wo_id, u.item_id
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
