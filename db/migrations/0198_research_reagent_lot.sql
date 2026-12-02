/* ===========================================================================
   0198 · 연구용 시약 로트 (사용자 2026-12-01 · 12-02)

   연구용 샘플 배치(0197)는 적합 판정을 받은 부자재 대신 연구용 시약 · 소모품을 쓴다 («재고 한도가 없는 연구용
   샘플 로트 번호» · «품목마다» · «소모품은 재고 제한이 없는걸로 무제한 재고로»). 품목마다 «연구용» 자재 로트 하나를
   두고(RS-품목코드), 연구용 배치만 쓰게 하며, 써도 재고가 바뀌지 않는다.

     material_lot.is_research   연구용 로트. 성적서 · 공급자 · 발주 · 유효기한 없음, 수량 0 그대로
     research_lot_for(품목)     그 품목의 연구용 로트 (없으면 만든다)
     ml_is_research(로트)       판정 한 곳

   재고를 바꾸는 트리거 셋(투입 · 투입 정정 · 재고 이동)은 연구용 로트면 수량을 건드리지 않는다. 정식 로트는 그대로다.
   설계: docs/superpowers/specs/2026-12-02-research-reagent-lot-design.md
=========================================================================== */


/* === 1. 칸 · 제약 ========================================================= */
alter table material_lot add column if not exists is_research boolean not null default false;
comment on column material_lot.is_research is
  '연구용 시약 로트 (RS-품목코드). 연구용 샘플 배치만 투입하고, 투입해도 재고가 바뀌지 않는다. 품목마다 하나 (0198)';

create unique index if not exists material_lot_research_one on material_lot (item_id) where is_research;

/* 연구용 로트는 받은 수량이 없고(0) 공급자도 없다 - 두 검사에 그 갈래만 더한다 */
alter table material_lot drop constraint if exists material_lot_qty_received_check;
alter table material_lot add constraint material_lot_qty_received_check check (qty_received > 0 or is_research);

alter table material_lot drop constraint if exists material_lot_source;
alter table material_lot add constraint material_lot_source check (
     (made_on is null and supplier_id is not null and not is_research)
  or (made_on is not null and coa_no is null and coa_date is null and supplier_id is null and supplier_lot_no is null)
  or (is_research and made_on is null and supplier_id is null and coa_no is null and coa_date is null and supplier_lot_no is null));


/* === 2. 판정 · 만들기 ===================================================== */
create or replace function ml_is_research(p_lot uuid) returns boolean
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select coalesce((select is_research from material_lot where id = p_lot), false)
$fn$;
comment on function ml_is_research(uuid) is '연구용 시약 로트인가 (0198)';

create or replace function research_lot_for(p_item uuid) returns uuid
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_id uuid; v_code text; v_type item_type; v_me uuid := current_user_id();
begin
  select id into v_id from material_lot where item_id = p_item and is_research;
  if v_id is not null then
    return v_id;
  end if;

  select code, type into v_code, v_type from item where id = p_item;
  if v_code is null then
    raise exception '품목을 찾을 수 없습니다';
  end if;
  if v_type in ('RAW', 'FIN') or p_item = research_item_id() then
    raise exception '연구용 로트를 둘 수 없는 품목입니다 (%). 원재료 · 완제품은 실제 로트를 씁니다', v_code;
  end if;
  if v_me is null then
    raise exception '세션 사용자가 설정되지 않았습니다 (app.user_id)';
  end if;

  insert into material_lot (item_id, lot_no, received_at, registered_by, qty_received, qty_available, is_research)
  values (p_item, 'RS-' || v_code, now(), v_me, 0, 0, true)
  on conflict (item_id) where is_research do nothing
  returning id into v_id;

  if v_id is null then   -- 동시에 누가 먼저 만들었다
    select id into v_id from material_lot where item_id = p_item and is_research;
  end if;
  return v_id;
end $fn$;
comment on function research_lot_for(uuid) is
  '그 품목의 연구용 시약 로트. 없으면 RS-품목코드 로 만든다. 원재료 · 완제품은 거부 (0198)';

revoke execute on function research_lot_for(uuid) from public;
grant execute on function research_lot_for(uuid) to app_role;
grant execute on function ml_is_research(uuid) to app_role, app_readonly;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_readonly') then
    execute 'revoke execute on function research_lot_for(uuid) from app_readonly';
  end if;
end $$;


/* === 3. 연구용 로트 자체의 규칙 =========================================== */
create or replace function trg_ml_research_rules()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
begin
  if tg_op = 'UPDATE' and new.is_research is distinct from old.is_research then
    raise exception '연구용 로트 표시는 바꿀 수 없습니다';
  end if;
  if new.is_research then
    if new.purchase_order_id is not null then
      raise exception '연구용 로트 %은(는) 발주에 잇지 않습니다', new.lot_no;
    end if;
    if new.expiry_date is not null or new.thickness_band is not null then
      raise exception '연구용 로트 %에는 유효기한 · 두께를 적지 않습니다', new.lot_no;
    end if;
  end if;
  return new;
end $fn$;
drop trigger if exists material_lot_research_rules on material_lot;
create trigger material_lot_research_rules before insert or update on material_lot
  for each row execute function trg_ml_research_rules();

/* 원액 품목 = 제조일 (0118 그대로 + 맨 앞 한 줄): 연구용 로트는 원액 품목이어도 제조일 없이 둔다 (최종 검토 I-1) */
create or replace function trg_ml_made_item()
returns trigger language plpgsql as $fn$
declare v_type item_type;
begin
  if new.is_research then
    return new;                                   -- 연구용 시약 로트 (0198)
  end if;
  select type into v_type from item where id = new.item_id;
  if v_type is null then
    return new;
  end if;

  if v_type = 'SOLUTION' and new.made_on is null then
    raise exception '원액 품목의 로트에는 제조일이 있어야 합니다 (로트 %)', new.lot_no;
  end if;
  if v_type <> 'SOLUTION' and new.made_on is not null then
    raise exception '원액 품목의 로트에만 제조일이 있습니다 (로트 %)', new.lot_no;
  end if;
  return new;
end $fn$;

/* S02 (0144 그대로 + 맨 앞 한 줄): 연구용 로트는 성적서 없이 둔다 */
create or replace function trg_ml_s02()
returns trigger language plpgsql as $fn$
declare v_tracked boolean; v_name text;
begin
  if new.is_research then
    return new;                                   -- 연구용 시약 로트 (0198)
  end if;
  if new.made_on is not null then
    return new;                                   -- 원액 갈래는 0118 이 본다
  end if;
  if new.coa_no is not null and btrim(new.coa_no) <> ''
     and new.coa_date is not null
     and new.supplier_lot_no is not null and btrim(new.supplier_lot_no) <> '' then
    return new;
  end if;
  select lot_tracked, name into v_tracked, v_name from item where id = new.item_id;
  if coalesce(v_tracked, true) then
    /* 표의 검사가 막던 자리다 - 같은 오류 갈래(검사 위반)로 낸다 */
    raise exception 'S02: % 은(는) 성적서 번호 · 일자 · 공급자 로트번호가 있어야 입고할 수 있습니다', v_name
      using errcode = 'check_violation';
  end if;
  /* 로트 없이 쓰는 소모품: 빈 글은 비운 것으로 둔다 */
  new.coa_no := nullif(btrim(coalesce(new.coa_no, '')), '');
  new.supplier_lot_no := nullif(btrim(coalesce(new.supplier_lot_no, '')), '');
  return new;
end $fn$;


/* === 4. 투입 · 정정 · 재고 이동 ============================================ */
/* 연구용 로트는 연구용 샘플 배치에만 (화면을 거치지 않는 관리 투입 · 강제 투입 · 마감 자동 투입까지) */
create or replace function trg_mi_research()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
begin
  if ml_is_research(new.material_lot_id)
     and not wo_is_research((select work_order_id from process_record where id = new.process_record_id)) then
    raise exception '연구용 로트 %은(는) 연구용 샘플 배치에만 씁니다. 정식 배치에는 입고된 로트를 고르십시오',
      (select lot_no from material_lot where id = new.material_lot_id);
  end if;
  return new;
end $fn$;
drop trigger if exists material_issue_research on material_issue;
create trigger material_issue_research before insert or update of material_lot_id, process_record_id on material_issue
  for each row execute function trg_mi_research();

/* 0013 그대로 + 연구용 로트는 남은 양을 보지 않고 재고를 바꾸지 않는다 */
create or replace function trg_mi_consume()
returns trigger language plpgsql as $fn$
declare v_left numeric; v_lot text;
begin
  if ml_is_research(new.material_lot_id) then
    return new;                                   -- 연구용 시약 로트 (0198)
  end if;

  select qty_available, lot_no into v_left, v_lot
    from material_lot where id = new.material_lot_id for update;

  if v_left < new.qty then
    raise exception '로트 %의 잔여 수량(%)보다 많이 불출할 수 없습니다 (요청 %)',
      v_lot, v_left, new.qty;
  end if;

  update material_lot
     set qty_available = qty_available - new.qty,
         status = case when qty_available - new.qty = 0 and status = 'AVAILABLE'
                       then 'CONSUMED' else status end
   where id = new.material_lot_id;
  return new;
end $fn$;

/* 0056 그대로 + 연구용 로트는 정정해도 재고를 바꾸지 않는다 (로트 · 공정 고정 검사는 그대로) */
create or replace function trg_mi_amend()
returns trigger language plpgsql as $fn$
declare v_left numeric; v_lot text; v_delta numeric;
begin
  if new.material_lot_id is distinct from old.material_lot_id then
    raise exception '투입 로트는 바꿀 수 없습니다. 반납하고 다시 기록하십시오';
  end if;
  if new.process_record_id is distinct from old.process_record_id then
    raise exception '투입 기록을 다른 공정으로 옮길 수 없습니다';
  end if;

  if new.qty = old.qty then
    return new;
  end if;
  if ml_is_research(new.material_lot_id) then
    return new;                                   -- 연구용 시약 로트 (0198)
  end if;

  v_delta := new.qty - old.qty;          -- 늘면 양수, 줄면 음수

  select qty_available, lot_no into v_left, v_lot
    from material_lot where id = new.material_lot_id for update;

  if v_delta > 0 and v_left < v_delta then
    raise exception '로트 %의 잔여 수량(%)보다 많이 늘릴 수 없습니다 (추가 %)',
      v_lot, v_left, v_delta;
  end if;

  update material_lot
     set qty_available = qty_available - v_delta,
         status = case
           when qty_available - v_delta = 0 and status = 'AVAILABLE' then 'CONSUMED'
           when qty_available - v_delta > 0 and status = 'CONSUMED'  then 'AVAILABLE'
           else status end
   where id = new.material_lot_id;

  return new;
end $fn$;

/* 원액 제조의 원료로는 거부 - 무제한 자재가 정식 원액 재고가 된다 */
create or replace function trg_sm_research()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
begin
  if new.type = 'SOLUTION' and ml_is_research(new.material_lot_id) then
    raise exception '연구용 로트 %은(는) 원액 제조 원료로 쓰지 않습니다',
      (select lot_no from material_lot where id = new.material_lot_id);
  end if;
  return new;
end $fn$;
drop trigger if exists stock_movement_research on stock_movement;
create trigger stock_movement_research before insert on stock_movement
  for each row execute function trg_sm_research();

/* 0015 그대로 + 연구용 로트는 반납 · 조정해도 수량을 바꾸지 않는다 */
create or replace function trg_sm_apply()
returns trigger language plpgsql as $fn$
declare v_left numeric; v_lot text;
begin
  if ml_is_research(new.material_lot_id) then
    return new;                                   -- 연구용 시약 로트 (0198)
  end if;

  select qty_available, lot_no into v_left, v_lot
    from material_lot where id = new.material_lot_id for update;

  if v_left + new.qty < 0 then
    raise exception '로트 %의 잔여(%)를 넘어서 차감할 수 없습니다 (요청 %)',
      v_lot, v_left, new.qty;
  end if;

  update material_lot
     set qty_available = qty_available + new.qty,
         status = case
           when qty_available + new.qty = 0 and status = 'AVAILABLE' then 'CONSUMED'
           when qty_available + new.qty > 0 and status = 'CONSUMED'  then 'AVAILABLE'
           else status end
   where id = new.material_lot_id;
  return new;
end $fn$;


/* === 5. 값 - 작업일 기준 최근 입고 단가 ================================= */
create or replace function lot_unit_price(p_lot uuid, p_on date) returns numeric
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select case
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
  '투입 값을 셈할 단가. 정식 로트는 자기 단가, 연구용 로트는 직접 적은 단가 또는 그 날까지 같은 품목의 가장 늦은 입고 단가 (0198)';
grant execute on function lot_unit_price(uuid, date) to app_role, app_readonly;


/* === 6. 공정 마감 · 라벨 출력 (0194 · 0187 그대로 + 연구용 갈래) ========== */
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

  update process_record set ended_at = coalesce(ended_at, now()) where id = p_pr;

  update work_order set status = 'IN_PROCESS'
   where id = v_wo and status = 'ISSUED';
end $fn$;

create or replace function trg_label_print_after()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  v_wo uuid; v_left numeric; v_take numeric; l record; v_label text; v_m numeric; v_self boolean;
begin
  select work_order_id into v_wo from process_record where id = new.process_record_id;
  /* 연구용 배치는 리본 · 라벨을 정식 재고에서 빼지 않는다 (사용자 «소모품은 무제한 재고로» · 0198) */
  if wo_is_research(v_wo) then
    return new;
  end if;
  select code, print_consumes into v_label, v_self from item where id = new.label_item_id;

  /* 리본 (0186) */
  if new.ribbon_qty is not null and new.ribbon_qty > 0 then
    v_m := new.qty * (select ribbon_mm from item where id = new.label_item_id) / 1000.0;
    v_left := new.ribbon_qty;
    for l in
      select id, qty_available from material_lot
       where item_id = new.ribbon_item_id and status = 'AVAILABLE' and qty_available > 0
         and (expiry_date is null or expiry_date >= (now() at time zone 'Asia/Seoul')::date)
       order by received_at, lot_no
       for update
    loop
      exit when v_left <= 0;
      v_take := least(v_left, l.qty_available);
      insert into stock_movement (material_lot_id, type, qty, work_order_id, reason_code, reason_detail,
                                  registered_by, label_print_id)
      values (l.id, 'ADJUSTMENT', -v_take, v_wo, '라벨 출력',
              format('%s %s장 출력 · 리본 %s m', v_label, new.qty, round(v_m, 2)),
              new.recorded_by, new.id);
      v_left := v_left - v_take;
    end loop;
  end if;

  /* 그 라벨 (0187) - 출력한 장수만큼 */
  if coalesce(v_self, false) then
    v_left := new.qty;
    for l in
      select id, qty_available from material_lot
       where item_id = new.label_item_id and status = 'AVAILABLE' and qty_available > 0
         and (expiry_date is null or expiry_date >= (now() at time zone 'Asia/Seoul')::date)
       order by received_at, lot_no
       for update
    loop
      exit when v_left <= 0;
      v_take := least(v_left, l.qty_available);
      insert into stock_movement (material_lot_id, type, qty, work_order_id, reason_code, reason_detail,
                                  registered_by, label_print_id)
      values (l.id, 'ADJUSTMENT', -v_take, v_wo, '라벨 출력',
              format('%s %s장 출력', v_label, new.qty), new.recorded_by, new.id);
      v_left := v_left - v_take;
    end loop;
  end if;
  return new;
end $fn$;


/* === 7. 자재 소요 (0185 그대로 + 진행 중 연구용 배치 뺌) =================== */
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
    select pr.work_order_id as wo_id, ml.item_id,
           sum(mi.qty - coalesce((select sum(sm.qty) from stock_movement sm
                                   where sm.material_issue_id = mi.id and sm.type = 'RETURN'), 0)) as net
      from material_issue mi
      join process_record pr on pr.id = mi.process_record_id
      join material_lot ml on ml.id = mi.material_lot_id
     group by pr.work_order_id, ml.item_id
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


/* === 8. 재고 · 최소 재고 · 지출 뷰에서 연구용 로트를 뺀다 (0015 · 0172 · 0120) === */
create or replace view v_material_stock as
select i.id as item_id, i.code, i.name, i.type, i.usage_uom, i.min_stock,
       coalesce(sum(ml.qty_available) filter (where ml.status = 'AVAILABLE'), 0) as on_hand,
       count(ml.id) filter (where ml.status = 'AVAILABLE')  as lot_count,
       min(ml.expiry_date) filter (where ml.status = 'AVAILABLE') as nearest_expiry
  from item i
  left join material_lot ml on ml.item_id = i.id and not ml.is_research   -- 0198
 where i.is_active and i.type <> 'FIN'
 group by i.id;

create or replace view v_reorder_alert as
with pending as (
  select po.item_id, sum(greatest(po.qty - po_received(po.id), 0)) as on_order
    from purchase_order po
   where po.status = 'ORDERED'
   group by po.item_id
)
select i.id, i.code, i.name, i.usage_uom, i.lead_days,
       coalesce(sum(ml.qty_available), 0) as on_hand,
       coalesce(max(p.on_order), 0) as on_order,
       i.min_stock, i.min_stock_auto, i.min_stock_basis
  from item i
  left join material_lot ml on ml.item_id = i.id and ml.status = 'AVAILABLE' and not ml.is_research   -- 0198
  left join pending p on p.item_id = i.id
 where i.is_active and i.min_stock is not null
   and i.type not in ('SOLUTION', 'FIN')
 group by i.id
having coalesce(sum(ml.qty_available), 0) + coalesce(max(p.on_order), 0) < i.min_stock;

create or replace view v_material_spend as
select date_trunc('month', timezone('Asia/Seoul', ml.received_at))::date as month,
       i.id as item_id, i.code, i.name, i.type,
       sum(ml.qty_received) as qty,
       sum(ml.qty_received * coalesce(ml.unit_price, 0)) as amount
  from material_lot ml
  join item i on i.id = ml.item_id
 where ml.made_on is null and not ml.is_research   -- 0198
 group by 1, 2, 3, 4, 5;


/* === 9. 원가 - 투입 값은 lot_unit_price(로트, 작업일) 한 곳 (0192 그대로) ===== */
create or replace view v_batch_cost as
select wo.id as work_order_id, wo.batch_no,
       -- 원재료: 배치에 지정된 로트에서 장입 장수만큼
       coalesce((select ml.unit_price * wo.sheet_count
                   from material_lot ml where ml.id = wo.material_lot_id), 0) as raw_cost,
       -- 재단 전 공정 자재 (반납을 뺀 양 · 0192)
       coalesce((select sum(n.net_qty * coalesce(lot_unit_price(ml.id, pr.work_date), 0))
                   from v_issue_net n
                   join process_record pr on pr.id = n.process_record_id
                   join material_lot ml on ml.id = n.material_lot_id
                  where pr.work_order_id = wo.id and pr.product_lot_id is null), 0) as pre_cut_cost,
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

create or replace view v_product_lot_cost as
with base as (
  select pl.id, pl.lot_no, pl.item_id, pl.work_order_id, pl.qty_produced,
         pl.qty_produced * item_area_cm2(i.code) as area
    from product_lot pl
    join item i on i.id = pl.item_id
),
w as (
  select b.*,
         sum(b.qty_produced) over (partition by b.work_order_id) as batch_qty,
         sum(b.area)         over (partition by b.work_order_id) as batch_area,
         bool_or(b.area is null) over (partition by b.work_order_id) as unsized
    from base b
),
s as (
  /* 넓이를 모르는 형명이 섞인 배치는 수량 몫 - 넓이 0 으로 두면 그 로트가 공짜가 된다 */
  select w.*,
         case when w.unsized or coalesce(w.batch_area, 0) = 0
              then w.qty_produced::numeric / nullif(w.batch_qty, 0)
              else w.area / w.batch_area end as share
    from w
)
select s.id as product_lot_id, s.lot_no, s.item_id, s.work_order_id, s.qty_produced,
       -- 배치 공통분(원재료 + 재단 전 공정)을 면적 몫으로 배분
       round((bc.raw_cost + bc.pre_cut_cost) * s.share, 2) as shared_cost,
       -- 이 로트에만 들어간 재단 후 자재 (반납을 뺀 양)
       coalesce((select sum(n.net_qty * coalesce(lot_unit_price(ml.id, pr.work_date), 0))
                   from v_issue_net n
                   join process_record pr on pr.id = n.process_record_id
                   join material_lot ml on ml.id = n.material_lot_id
                  where pr.product_lot_id = s.id), 0) as own_cost,
       round((bc.pre_cut_labour + bc.pre_cut_equip) * s.share, 2) as shared_conv_cost,
       coalesce((select round(sum(c.hours * (coalesce(c.labour_rate, 0)
                                           + coalesce(c.equip_rate, 0))), 2)
                   from v_process_cost c where c.product_lot_id = s.id), 0) as own_conv_cost
  from s
  join v_batch_cost bc on bc.work_order_id = s.work_order_id;
