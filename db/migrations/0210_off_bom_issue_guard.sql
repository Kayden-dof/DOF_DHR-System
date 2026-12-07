-- =============================================================================
-- 0210_off_bom_issue_guard.sql · 공정 마감 소모는 이미 투입한 품목을 또 빼지 않는다
--
-- 사용자 2026-12-07 «작업표준서 및 제조기록서 개정된 (Rev.01) … DHR 시스템에 바로 반영» ·
-- 질문 4 «권고대로» (WS-DX2401-09 Rev.01 의 메디포젠 제품박스 PM-038 개당 1 · 투명 무지라벨 PM-039
-- 개당 2 는 구성표 밖, 09 마감 때 공정 소모로 뺀다).
--
-- ── 왜 ──────────────────────────────────────────────────────────────────────
-- 확정본 제조기록서 F706-DX2401-09 Rev.01 에는 두 자재의 로트 칸이 있다. 현장이 그 칸을 적고
-- «기록서대로 투입» 으로 넣으면 material_issue 로 재고가 빠지고, 마감(complete_process)이 0200 의
-- 구성표 밖 소모로 같은 품목을 한 번 더 뺀다 - 0200 은 재고 조정(stock_movement)만 보고 투입은
-- 보지 않았다. 그 기록에 같은 품목 투입이 있으면 마감 소모를 건너뛴다. 나머지는 0200 그대로다.
--
-- 자료(구성표 · 빼는 공정 · 시간표 · 판 시행)는 넣지 않는다 - 운영에 감사 남는 SQL 로 따로 적는다.
-- 다시 돌려도 된다.
-- =============================================================================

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
      /* 그 기록에 같은 품목을 투입(material_issue)으로 이미 넣었으면 또 빼지 않는다 (0210) */
      continue when exists (
        select 1 from material_issue mi join material_lot ml on ml.id = mi.material_lot_id
         where mi.process_record_id = p_pr and ml.item_id = c.item_id);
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
  '공정 마감. S05 확인, 로트 없이 쓰는 소모품은 구성표 소요량만큼 자동 투입, 빼는 공정이 이 공정인 구성표 밖 자재는 재고 조정(공정 소모)으로 뺀다 - 그 기록에 같은 품목 투입이 있으면 건너뛴다, 지시를 공정 중으로 (0144 · 0190 · 0194 · 0198 · 0200 · 0210)';
