/* ===========================================================================
   0193 · 장입 되돌림 - 장수 고침 · 로트 교체 · 지시 취소 (겹침 · 끊김 점검 I · 사용자 2026-11-30 «I 진행»)

   0059 는 발행(insert)할 때만 장입 장수를 원재료 로트에서 뺀다. 그래서
     · 기록이 붙기 전에 장입 장수를 고치거나 원재료 로트를 바꿔도(0052 가 허용) 처음 뺀 양 그대로였고
     · 지시를 취소해도 장입한 장이 재고로 돌아올 길이 없었다 - 오기로 취소하고 다시 발행하면 돼지 진피 10장이 두 번 빠진다.

   ── 무엇을 자동으로 하는가 ──────────────────────────────────────────────────
     장수 고침 · 로트 교체   기록 · 인쇄물이 붙기 전에만 된다(0052). 종이가 나가기 전의 오기 고침이라 판정이 아니다.
                            트리거가 차이만큼 맞춘다 - 바꾼 로트는 뺀 만큼 그대로 돌리고, 지금 로트는 장입 장수가 되게.
     지시 취소              자동으로 돌리지 않는다. 그 장을 이미 뜯었는지는 시스템이 모른다(0058 · §1).
                            취소하는 사람이 «재고로 되돌릴 장수» 를 적고 unload_work_order 가 그만큼 돌린다.

   되돌림 줄은 같은 유형(BATCH_LOAD)의 양수다. 그래서 «이 지시가 그 로트에서 장입한 양» 은 늘 BATCH_LOAD 합의
   부호를 뒤집은 값 하나다(wo_loaded). 사유 칸이 «장입 되돌림» 이다.
=========================================================================== */


/* === 1. 이 지시가 장입한 양 =============================================== */
create or replace function wo_loaded(p_wo uuid, p_lot uuid default null) returns numeric
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select coalesce(-sum(sm.qty), 0)
    from stock_movement sm
   where sm.work_order_id = p_wo and sm.type = 'BATCH_LOAD'
     and (p_lot is null or sm.material_lot_id = p_lot)
$fn$;

comment on function wo_loaded(uuid, uuid) is
  '작업 지시가 그 로트에서 장입한 양 = BATCH_LOAD 합의 부호를 뒤집은 값 (0193). 로트를 안 주면 모든 로트';

grant execute on function wo_loaded(uuid, uuid) to app_role, app_readonly;


/* === 2. 장수 고침 · 로트 교체는 차이만큼 ================================== */
create or replace function trg_wo_reload_material()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_lot text; v_left numeric; v_had numeric; v_d numeric; v_take numeric; v_by uuid;
begin
  if new.status = 'CANCELLED' then return new; end if;
  if new.material_lot_id is not distinct from old.material_lot_id
     and new.sheet_count is not distinct from old.sheet_count then
    return new;
  end if;
  v_by := coalesce(current_user_id(), new.issued_by_prod);

  /* 로트를 바꿨으면 옛 로트에서 뺀 것을 그대로 돌린다 */
  if new.material_lot_id is distinct from old.material_lot_id then
    v_had := wo_loaded(new.id, old.material_lot_id);
    if v_had > 0 then
      insert into stock_movement
        (material_lot_id, type, qty, work_order_id, reason_code, reason_detail, registered_by)
      values
        (old.material_lot_id, 'BATCH_LOAD', v_had, new.id, '장입 되돌림',
         format('원재료 로트를 바꿔 %s장을 되돌림', trim_scale(v_had)), v_by);
    end if;
  end if;

  /* 지금 로트에서 장입 장수만큼이 되게. 모자라면 0059 처럼 잔여만큼만 빼고 사유에 적는다 */
  select lot_no, qty_available into v_lot, v_left
    from material_lot where id = new.material_lot_id for update;
  v_d := new.sheet_count - wo_loaded(new.id, new.material_lot_id);

  if v_d > 0 then
    v_take := least(v_d, v_left);
    if v_take > 0 then
      insert into stock_movement
        (material_lot_id, type, qty, work_order_id, reason_code, reason_detail, registered_by)
      values
        (new.material_lot_id, 'BATCH_LOAD', -v_take, new.id, '배치 장입',
         case when v_take < v_d
           then format('장입 %s장 · 로트 %s 잔여 %s장. 장부가 실물보다 적어 잔여만큼만 뺐습니다',
                       new.sheet_count, v_lot, trim_scale(v_left))
           else format('장입 %s장 · 로트 %s', new.sheet_count, v_lot) end,
         v_by);
    end if;
  elsif v_d < 0 then
    insert into stock_movement
      (material_lot_id, type, qty, work_order_id, reason_code, reason_detail, registered_by)
    values
      (new.material_lot_id, 'BATCH_LOAD', -v_d, new.id, '장입 되돌림',
       format('장입 장수를 %s장으로 고쳐 %s장을 되돌림', new.sheet_count, trim_scale(-v_d)), v_by);
  end if;

  return new;
end $fn$;

drop trigger if exists work_order_reload_material on work_order;
create trigger work_order_reload_material after update of material_lot_id, sheet_count on work_order
  for each row execute function trg_wo_reload_material();


/* === 3. 취소한 지시의 장입을 사람이 적은 만큼 되돌린다 ===================== */
create or replace function unload_work_order(p_wo uuid, p_sheets int) returns int
language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_wo record; v_had numeric; v_me uuid;
begin
  v_me := current_user_id();
  if v_me is null then
    raise exception '로그인 정보가 없습니다';
  end if;
  select * into v_wo from work_order where id = p_wo for update;
  if not found then
    raise exception '작업 지시를 찾을 수 없습니다';
  end if;
  if v_wo.status <> 'CANCELLED' then
    raise exception '취소한 작업 지시만 장입을 되돌립니다';
  end if;
  if p_sheets is null or p_sheets <= 0 then
    return 0;
  end if;

  v_had := wo_loaded(p_wo, v_wo.material_lot_id);
  if p_sheets > v_had then
    raise exception '장입한 %장보다 많이 되돌릴 수 없습니다 (적은 값 %장)', trim_scale(v_had), p_sheets;
  end if;

  insert into stock_movement
    (material_lot_id, type, qty, work_order_id, reason_code, reason_detail, registered_by)
  values
    (v_wo.material_lot_id, 'BATCH_LOAD', p_sheets, p_wo, '장입 되돌림',
     format('작업 지시 취소 · %s장을 재고로 되돌림', p_sheets), v_me);
  return p_sheets;
end $fn$;

comment on function unload_work_order(uuid, int) is
  '취소한 작업 지시의 장입을 적은 장수만큼 원재료 로트로 되돌린다 (0193). 장입한 양을 넘지 못한다';

revoke execute on function unload_work_order(uuid, int) from public;
grant execute on function unload_work_order(uuid, int) to app_role;
