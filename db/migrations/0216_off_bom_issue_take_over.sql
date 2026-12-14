-- =============================================================================
-- 0216_off_bom_issue_take_over.sql · 마감 뒤에 온 투입이 앞서 뺀 공정 소모를 갈음한다 (전수 감사 D-02)
--
-- 사용자 2026-12-15 «권고대로 진행» (감사 결정 1 - (가) 투입이 공정 소모를 갈음).
--
-- ── 왜 ──────────────────────────────────────────────────────────────────────
-- 0210 은 «투입 먼저, 마감 나중» 차례만 막았다. 반대 차례 - 09 포장을 먼저 마감해 제품박스(PM-038) ·
-- 봉인라벨(PM-039)이 공정 소모로 오래된 입고부터 빠지고, 그 뒤 기록서에 적은 로트를 «기록서대로 투입»
-- 하면 - 같은 품목이 재고에서 두 번 빠졌다 (2,000개 배치면 박스 2,000 · 라벨 4,000 이 더). 같은 로트가
-- 공정 소모로 바닥났다면 투입이 «잔여 수량보다 많이» 로 막혔다.
--
-- 그래서 투입을 넣기 전에(BEFORE INSERT) 그 공정 기록에 같은 품목 공정 소모가 남아 있으면 투입한 양까지
-- 되돌리는 짝 줄(조정 +, 사유 «공정 소모», 같은 지시 · 기록, «투입으로 갈음»)을 넣는다. 재고는 한 번만
-- 빠지고, 추적(제품 로트 계보)에는 종이에 적은 로트가 오른다. v_material_use · 소요는 «공정 소모» 를
-- -qty 합으로 세므로 짝 줄이 있으면 저절로 0 이 된다.
--
-- 덧붙여 마감의 건너뛰기를 순량으로 본다: 투입을 넣었다가 다 반납한 품목은 투입이 없는 것으로,
-- 투입이 갈음한 공정 소모는 남은 것이 없는 것으로 본다. 나머지는 0210 그대로다.
--
-- 운영 자료는 옮길 것이 없다 (12-14 대조: 같은 기록 같은 품목 투입 + 공정 소모 0건). 다시 돌려도 된다.
-- =============================================================================


/* === 1. 투입이 공정 소모를 갈음한다 ======================================= */
create or replace function trg_mi_take_over()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  v_item uuid; v_lot_no text; v_wo uuid; v_left numeric; v_give numeric; r record;
begin
  select item_id, lot_no into v_item, v_lot_no from material_lot where id = new.material_lot_id;
  select work_order_id into v_wo from process_record where id = new.process_record_id;
  v_left := new.qty;

  /* 공정 소모는 오래된 입고부터 뺐으므로(0200) 되돌릴 때는 새 입고부터 */
  for r in
    select sm.material_lot_id as lot, -sum(sm.qty) as taken
      from stock_movement sm join material_lot ml on ml.id = sm.material_lot_id
     where sm.process_record_id = new.process_record_id and ml.item_id = v_item
       and sm.type = 'ADJUSTMENT' and sm.reason_code = '공정 소모'
     group by sm.material_lot_id, ml.received_at, ml.lot_no
    having sum(sm.qty) < 0
     order by ml.received_at desc, ml.lot_no desc
  loop
    exit when v_left is null or v_left <= 0;
    v_give := least(v_left, r.taken);
    insert into stock_movement (material_lot_id, type, qty, work_order_id, reason_code, reason_detail,
                                registered_by, process_record_id)
    values (r.lot, 'ADJUSTMENT', v_give, v_wo, '공정 소모',
            format('투입으로 갈음 · %s 투입 %s', v_lot_no, trim_scale(new.qty)),
            coalesce(current_user_id(), new.issued_by), new.process_record_id);
    v_left := v_left - v_give;
  end loop;
  return new;
end $fn$;

/* before 트리거는 이름 차례로 돈다: own · research · s04(잠금) 다음, 재고를 빼는 consume(after) 앞 */
drop trigger if exists material_issue_take_over on material_issue;
create trigger material_issue_take_over before insert on material_issue
  for each row execute function trg_mi_take_over();

comment on function trg_mi_take_over() is
  '투입을 넣기 전에 그 공정 기록에 같은 품목 공정 소모(0200)가 남아 있으면 투입한 양까지 되돌린다 - 재고는 한 번만 빠진다 (0216)';


/* === 2. 공정 마감 - 건너뛰기를 순량으로 (몸은 0210 그대로) ================= */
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
      /* 이 기록에서 이 품목의 공정 소모가 아직 남아 있으면 또 빼지 않는다. 투입이 갈음해 순량이 0 이면
         남은 것이 없다 (0200 · 0216) */
      continue when coalesce((
        select -sum(sm.qty) from stock_movement sm join material_lot ml on ml.id = sm.material_lot_id
         where sm.process_record_id = p_pr and ml.item_id = c.item_id
           and sm.type = 'ADJUSTMENT' and sm.reason_code = '공정 소모'), 0) > 0;
      /* 그 기록에 같은 품목 투입 순량이 있으면 또 빼지 않는다. 다 반납한 투입 줄은 없는 것으로 본다
         (0210 · 0216, 순량은 v_issue_net 한 곳 - 0204) */
      continue when exists (
        select 1 from v_issue_net n join material_lot ml on ml.id = n.material_lot_id
         where n.process_record_id = p_pr and ml.item_id = c.item_id and n.net_qty > 0);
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
  '공정 마감. S05 확인, 로트 없이 쓰는 소모품은 구성표 소요량만큼 자동 투입, 빼는 공정이 이 공정인 구성표 밖 자재는 재고 조정(공정 소모)으로 뺀다 - 그 기록에 같은 품목 투입 순량이나 남은 공정 소모가 있으면 건너뛴다, 지시를 공정 중으로 (0144 · 0190 · 0194 · 0198 · 0200 · 0210 · 0216)';
