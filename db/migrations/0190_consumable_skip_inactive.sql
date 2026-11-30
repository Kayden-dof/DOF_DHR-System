/* ===========================================================================
   0190 · 공정 마감 자동 투입에서 쓰지 않는(비활성) 소모품을 뺀다 (사용자 2026-11-30 «네, 빼 줘»)

   화이트 무지 박스(PM-004)는 지금 쓰지 않아(메디포젠 제품박스로 바뀜) 비활성으로 돌렸지만, DX2401 Rev.00 · Rev.01
   «멸균» 구성표에 제품 1개당 1개로 남아 있다(줄은 제조기록서 개정 때 걷는다). 로트 없는 소모품이라 공정 마감이 구성표
   소요량만큼 자동 투입(0144)하는데, 그 셈이 품목이 꺼졌는지 보지 않아 쓰지 않는 박스가 재고에서 빠지고 투입 기록에 남을 뻔했다.

   바뀌는 것은 자동 투입 대상 거르기 한 줄(and i.is_active)뿐이다. 몸은 0144 의 정의를 그대로 옮겼다.
   S05(로트를 기록하는 품목의 투입 확인) · 마감 · 지시 상태는 그대로다. 다시 돌려도 된다.
=========================================================================== */

create or replace function complete_process(p_pr uuid)
returns void language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  v_wo uuid; v_op uuid; v_reason text; missing text;
  v_worker uuid; v_sheets int; v_units int;
  c record; l record; v_left numeric; v_take numeric;
begin
  select pr.work_order_id, pr.operation_id, pr.no_material_reason, pr.worker_id,
         w.sheet_count, coalesce(pl.qty_produced, w.planned_units, 0)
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

    /* 로트 없이 쓰는 소모품: 구성표 소요량만큼 오래된 입고부터 (0144) */
    for c in
      select b.component_item_id as item_id,
             required_qty(v_op, b.component_item_id, v_sheets, v_units) as need
        from dmr_bom b join item i on i.id = b.component_item_id
       where b.operation_id = v_op and not i.lot_tracked
         and i.is_active   -- 쓰지 않는(비활성) 품목은 구성표에 남아 있어도 투입하지 않는다 (0190)
    loop
      continue when c.need is null or c.need <= 0;
      continue when exists (
        select 1 from material_issue mi join material_lot ml on ml.id = mi.material_lot_id
         where mi.process_record_id = p_pr and ml.item_id = c.item_id);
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

  update process_record set ended_at = coalesce(ended_at, now()) where id = p_pr;

  update work_order set status = 'IN_PROCESS'
   where id = v_wo and status = 'ISSUED';
end $fn$;

comment on function complete_process(uuid) is
  '공정 마감. S05 확인, 로트 없이 쓰는 소모품은 구성표 소요량만큼 오래된 입고부터 자동 투입(쓰지 않는 품목은 빼고), 지시를 공정 중으로 (0144 · 0190)';
