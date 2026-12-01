/* ===========================================================================
   0197 · 연구용 샘플 배치 (사용자 2026-12-01)

   품질 · 연구개발이 요청하는 샘플은 허가 형명 밖 크기가 많고 연구용 시약으로 만든다. 만드는 일은 DHR 배치로
   하되(공정 기록 · 제조기록서 그대로) 그 산출물이 출고 · 판매 재고 · 경영 숫자 · 수주 충당에 섞이면 안 된다
   («그런 부분은 아예 별도로 관리되는게 좋을거 같아» · «재단하고 끝» · «상황에 따라 끝단을 지정할수 있도록»).

     work_order.purpose           STD 정식 · RND 연구용 샘플. 발행 뒤 바꾸지 못한다
     work_order.end_operation_id  연구용의 끝 공정. 기본은 재단 공정(cut_operation_id). 정식은 null = 전 공정
     product_lot.size_note        «연구용 샘플 (형명 없음)» 로트의 크기 · 개수 내역

   판정은 한 벌만 둔다 - wo_is_research · pl_is_research · wo_op_in_scope. 새는 길마다 이것을 부른다.
   설계: docs/superpowers/specs/2026-12-01-research-batch-design.md
=========================================================================== */


/* === 1. 칸 ================================================================ */
alter table work_order add column if not exists purpose text not null default 'STD';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'work_order_purpose_check') then
    alter table work_order add constraint work_order_purpose_check check (purpose in ('STD', 'RND'));
  end if;
end $$;
comment on column work_order.purpose is
  '용도. STD 정식 · RND 연구용 샘플 (출고 · 재고 · 경영 현황 · 수주 충당에 들어가지 않는다). 발행 뒤 고정 (0197)';

alter table work_order add column if not exists end_operation_id uuid references dmr_operation(id);
comment on column work_order.end_operation_id is
  '연구용 배치의 끝 공정. 이 공정보다 뒤 공정은 기록하지 않는다. 정식은 null = 마지막 공정까지 (0197)';

alter table product_lot add column if not exists size_note text;
comment on column product_lot.size_note is
  '연구용 샘플 (형명 없음) 로트의 크기 · 개수 내역. 그 밖의 로트는 null (0197)';


/* === 2. 연구용 샘플 품목 · 채번 ============================================ */
/* 관리 화면에서 코드 · 이름을 고쳐도 판정이 흔들리지 않게 고정 id 로 본다 */
create or replace function research_item_id() returns uuid
language sql immutable as $fn$ select '5e5ea0c0-0197-4000-8000-000000000001'::uuid $fn$;
comment on function research_item_id() is
  '«연구용 샘플 (형명 없음)» 품목. 연구용 배치의 재단 로트로만 쓴다 (0197)';

insert into item (id, code, name, type, purchase_uom, usage_uom, conversion, shelf_life_months)
values (research_item_id(), 'RS-SAMPLE', '연구용 샘플 (형명 없음)', 'FIN', 'EA', 'EA', 1, 24)
on conflict (id) do nothing;

/*
 * 로트 번호가 정식(공통 규칙)과 한눈에 갈리게 품목별 규칙을 둔다. 채번 규칙은 원래 화면에서 넣는 값이라
 * 공통 PRODUCT_LOT 규칙이 있는 설치에서만, 그 규칙의 등록자로 심는다.
 */
insert into numbering_rule (target, item_id, pattern, reset, seq_width, effective_from, registered_by)
select 'PRODUCT_LOT', research_item_id(), 'RS-{YY}{MM}{DD}{SEQ:2}', 'DAILY', 2,
       (timezone('Asia/Seoul', now()))::date, c.registered_by
  from numbering_rule c
 where c.target = 'PRODUCT_LOT' and c.is_active and c.item_id is null and c.item_type is null
   and not exists (select 1 from numbering_rule x
                    where x.target = 'PRODUCT_LOT' and x.item_id = research_item_id() and x.is_active)
 limit 1;


/* === 3. 판정 ============================================================== */
create or replace function wo_is_research(p_wo uuid) returns boolean
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select coalesce((select purpose = 'RND' from work_order where id = p_wo), false)
$fn$;
comment on function wo_is_research(uuid) is '연구용 샘플 배치인가 (0197)';

create or replace function pl_is_research(p_lot uuid) returns boolean
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select coalesce((select wo.purpose = 'RND' from product_lot pl join work_order wo on wo.id = pl.work_order_id
                    where pl.id = p_lot), false)
$fn$;
comment on function pl_is_research(uuid) is '연구용 샘플 배치의 제품 로트인가 - 품목과 관계없이 (0197)';

create or replace function wo_end_seq(p_wo uuid) returns int
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select o.seq from work_order wo join dmr_operation o on o.id = wo.end_operation_id
   where wo.id = p_wo and wo.purpose = 'RND'
$fn$;
comment on function wo_end_seq(uuid) is '연구용 배치의 끝 공정 차례. 정식이면 null (0197)';

create or replace function wo_op_in_scope(p_wo uuid, p_op uuid) returns boolean
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select case when wo_end_seq(p_wo) is null then true
              else coalesce((select o.seq <= wo_end_seq(p_wo) from dmr_operation o where o.id = p_op), false) end
$fn$;
comment on function wo_op_in_scope(uuid, uuid) is
  '그 공정이 이 지시의 범위인가. 정식은 전 공정, 연구용은 끝 공정까지 (0197)';

create or replace function wo_runs_to_last(p_wo uuid) returns boolean
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select wo_end_seq(p_wo) is null
      or wo_end_seq(p_wo) >= (select max(o.seq) from work_order wo join dmr_operation o
                                on o.device_master_id = wo.device_master_id where wo.id = p_wo)
$fn$;
comment on function wo_runs_to_last(uuid) is
  '마지막 공정까지 가는 지시인가. 정식은 늘 참, 연구용은 끝 공정이 마지막 공정일 때 - 멸균 위탁을 받는 조건 (0197)';

create or replace function wo_packs_on_finish(p_wo uuid) returns boolean
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select wo_end_seq(p_wo) is null
      or wo_end_seq(p_wo) > coalesce((select o.seq from work_order wo
                                        join dmr_operation o on o.id = cut_operation_id(wo.device_master_id)
                                       where wo.id = p_wo), 0)
$fn$;
comment on function wo_packs_on_finish(uuid) is
  '배치 종료 때 «재단 완료» 로트를 «포장 완료» 로 올리는가. 재단에서 끝난 연구용은 올리지 않는다 (0197)';

grant execute on function research_item_id() to app_role, app_readonly;
grant execute on function wo_is_research(uuid) to app_role, app_readonly;
grant execute on function pl_is_research(uuid) to app_role, app_readonly;
grant execute on function wo_end_seq(uuid) to app_role, app_readonly;
grant execute on function wo_op_in_scope(uuid, uuid) to app_role, app_readonly;
grant execute on function wo_runs_to_last(uuid) to app_role, app_readonly;
grant execute on function wo_packs_on_finish(uuid) to app_role, app_readonly;


/* === 4. 작업 지시의 용도 · 끝 공정 규칙 ===================================== */
create or replace function trg_wo_research_rules()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_dm uuid; v_max int; v_seq int;
begin
  if tg_op = 'UPDATE' and new.purpose is distinct from old.purpose then
    raise exception '용도(정식 · 연구용 샘플)는 발행 뒤 바꿀 수 없습니다. 지시를 취소하고 새로 발행하십시오';
  end if;

  if new.purpose = 'STD' then
    if new.end_operation_id is not null then
      raise exception '끝 공정은 연구용 샘플 배치에만 정합니다. 정식 배치는 마지막 공정까지 갑니다';
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' and new.end_operation_id is null then
    new.end_operation_id := cut_operation_id(new.device_master_id);
  end if;
  if new.end_operation_id is null then
    raise exception '연구용 샘플 배치는 끝 공정을 정해야 합니다';
  end if;

  select device_master_id, seq into v_dm, v_seq from dmr_operation where id = new.end_operation_id;
  if v_dm is distinct from new.device_master_id then
    raise exception '끝 공정이 이 제품표준서의 공정이 아닙니다';
  end if;

  if tg_op = 'UPDATE' and new.end_operation_id is distinct from old.end_operation_id then
    if old.status in ('DONE', 'CANCELLED') then
      raise exception '종료 · 취소한 배치의 끝 공정은 바꿀 수 없습니다';
    end if;
    if btrim(coalesce(current_setting('app.change_reason', true), '')) = '' then
      raise exception '끝 공정을 바꾸는 사유를 적으십시오';
    end if;
    select max(o.seq) into v_max from process_record pr join dmr_operation o on o.id = pr.operation_id
     where pr.work_order_id = new.id;
    if v_max is not null and v_seq < v_max then
      raise exception '이미 기록된 공정(%차례)보다 앞으로 끝 공정을 당길 수 없습니다', v_max;
    end if;
  end if;
  return new;
end $fn$;

drop trigger if exists work_order_research_rules on work_order;
create trigger work_order_research_rules before insert or update of purpose, end_operation_id on work_order
  for each row execute function trg_wo_research_rules();


/* === 5. 끝 공정 뒤는 기록하지 않는다 ======================================== */
create or replace function research_end_msg(p_wo uuid) returns text
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select format('이 연구용 배치의 끝 공정은 %s입니다. 끝 공정을 먼저 바꾸십시오', o.name)
    from work_order wo join dmr_operation o on o.id = wo.end_operation_id where wo.id = p_wo
$fn$;

create or replace function trg_pr_end_op()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
begin
  if not wo_op_in_scope(new.work_order_id, new.operation_id) then
    raise exception '%', research_end_msg(new.work_order_id);
  end if;
  return new;
end $fn$;

drop trigger if exists process_record_end_op on process_record;
create trigger process_record_end_op before insert on process_record
  for each row execute function trg_pr_end_op();


/* === 6. 연구용 재단 로트 ==================================================== */
create or replace function trg_pl_research_rules()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_research boolean := wo_is_research(new.work_order_id);
begin
  /* 재단 앞 공정을 끝으로 고른 연구용 배치는 제조번호를 받지 않는다 */
  if v_research and not wo_op_in_scope(new.work_order_id,
       (select cut_operation_id(device_master_id) from work_order where id = new.work_order_id)) then
    raise exception '%', research_end_msg(new.work_order_id);
  end if;

  if new.item_id = research_item_id() then
    if not v_research then
      raise exception '연구용 샘플 품목은 연구용 샘플 배치에서만 재단할 수 있습니다';
    end if;
    if btrim(coalesce(new.size_note, '')) = '' then
      raise exception '연구용 샘플은 크기 · 개수 메모를 적으십시오 (예: 3x3 2개, 4x6 1개)';
    end if;
  elsif new.size_note is not null then
    raise exception '크기 메모는 연구용 샘플 품목 로트에만 적습니다. 형명이 있는 로트는 형명이 크기입니다';
  end if;
  return new;
end $fn$;

drop trigger if exists product_lot_research_rules on product_lot;
create trigger product_lot_research_rules before insert on product_lot
  for each row execute function trg_pl_research_rules();

/*
 * 재단 함수 두 개에 크기 메모를 더한다. 옛 5인자 판(0097 · 0039)을 지우고 6인자로 다시 만든다 - 5인자로 부르는
 * 곳은 기본값으로 그대로 돈다. 이관은 배포마다 처음부터 다시 돌므로 0097 · 0039 가 옛 판을 다시 만들고 여기서
 * 다시 지운다. 본문은 그 둘 그대로다.
 */
drop function if exists cut_product_lot_field(uuid, uuid, int, int, date);
drop function if exists cut_product_lot(uuid, uuid, int, int, date);

create or replace function cut_product_lot(
  p_work_order uuid,
  p_item       uuid,
  p_produced   int,
  p_sample     int,
  p_on         date default null,
  p_size_note  text default null)
returns uuid
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  v_on      date := coalesce(p_on, (timezone('Asia/Seoul', now()))::date);
  v_lot_no  text;
  v_months  int;
  v_ref     uuid;
  v_id      uuid;
  v_actor   uuid := current_user_id();
begin
  if v_actor is null then
    raise exception '세션 사용자가 설정되지 않았습니다 (app.user_id)';
  end if;

  select months, ref_id into v_months, v_ref from shelf_life_at(p_item, v_on);

  /* 제조일로 채번한다. 소급 입력해도 번호의 날짜가 제조일과 같다 (0097) */
  v_lot_no := next_number('PRODUCT_LOT', p_item, v_on);

  insert into product_lot (
    work_order_id, lot_no, item_id, qty_produced, qty_sample, qty_available,
    manufactured_on, expiry_date, shelf_life_ref, registered_by, size_note)
  values (
    p_work_order, v_lot_no, p_item, p_produced, p_sample, p_produced - p_sample,
    v_on, (v_on + make_interval(months => v_months))::date, v_ref, v_actor,
    nullif(btrim(p_size_note), ''))
  returning id into v_id;

  update work_order set status = 'CUT'
   where id = p_work_order and status in ('ISSUED','IN_PROCESS');

  return v_id;
end $fn$;

/* search_path 는 0062 가 옛 5인자 판에 걸어 둔 것을 그대로 옮긴다 - 임시 표로 기록 검사를 바꿔치기하지 못하게 */
create or replace function cut_product_lot_field(
  p_wo uuid, p_item uuid, p_produced int, p_sample int, p_made_on date, p_size_note text default null
) returns uuid language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $$
declare v_op uuid; v_dm uuid; v_me uuid;
begin
  v_me := current_user_id();
  if v_me is null then
    raise exception '로그인 정보가 없습니다';
  end if;

  select device_master_id into v_dm from work_order where id = p_wo;
  if v_dm is null then
    raise exception '작업 지시를 찾을 수 없습니다';
  end if;

  v_op := cut_operation_id(v_dm);
  if v_op is null then
    raise exception '이 제품에는 재단 공정이 없습니다';
  end if;

  if not exists (
    select 1 from process_record pr
     where pr.work_order_id = p_wo
       and pr.operation_id = v_op
       and pr.worker_id = v_me
  ) then
    raise exception '재단 공정을 시작한 뒤에 재단 결과를 기록할 수 있습니다';
  end if;

  return cut_product_lot(p_wo, p_item, p_produced, p_sample, p_made_on, p_size_note);
end $$;

revoke execute on function cut_product_lot(uuid, uuid, int, int, date, text) from public;
revoke execute on function cut_product_lot_field(uuid, uuid, int, int, date, text) from public;
grant execute on function cut_product_lot(uuid, uuid, int, int, date, text) to app_role;
grant execute on function cut_product_lot_field(uuid, uuid, int, int, date, text) to app_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_readonly') then
    execute 'revoke execute on function cut_product_lot(uuid, uuid, int, int, date, text) from app_readonly';
    execute 'revoke execute on function cut_product_lot_field(uuid, uuid, int, int, date, text) from app_readonly';
  end if;
end $$;
grant execute on function research_end_msg(uuid) to app_role, app_readonly;


/* === 7. 새는 길 - 출고 · 수주 · 계획 · 멸균 (DB 가 막는다) ================== */
/* 이름 앞자리 0 - 같은 때의 다른 출고 트리거(상태 · 승인 · 멸균 보고서)보다 먼저 돌아 까닭을 바로 말한다 */
create or replace function trg_shipment_research()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
begin
  if pl_is_research(new.product_lot_id) then
    raise exception '제조번호 %은(는) 연구용 샘플 배치의 로트라 출고할 수 없습니다',
      (select lot_no from product_lot where id = new.product_lot_id);
  end if;
  return new;
end $fn$;
drop trigger if exists shipment_0_research on shipment;
create trigger shipment_0_research before insert on shipment
  for each row execute function trg_shipment_research();

create or replace function trg_wo_so_line_research()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
begin
  if wo_is_research(new.work_order_id) then
    raise exception '연구용 샘플 배치는 주문 줄에 걸지 않습니다. 이 배치의 제품은 출고하지 않습니다';
  end if;
  return new;
end $fn$;
drop trigger if exists work_order_so_line_research on work_order_so_line;
create trigger work_order_so_line_research before insert or update on work_order_so_line
  for each row execute function trg_wo_so_line_research();

create or replace function trg_so_line_research()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
begin
  if new.item_id = research_item_id() then
    raise exception '연구용 샘플 품목은 주문 줄에 적지 않습니다';
  end if;
  return new;
end $fn$;
drop trigger if exists sales_order_line_research on sales_order_line;
create trigger sales_order_line_research before insert or update of item_id on sales_order_line
  for each row execute function trg_so_line_research();

/*
 * 주문 줄에 이어진 계획에서 연구용 지시를 내면 거부한다. 계획 → 주문 잇기(0164 batch_plan_attach_line)는 잇지
 * 못한 것을 경고로 삼키므로, 여기서 막지 않으면 그 주문 줄이 말없이 «충당 안 됨» 이 된다.
 */
create or replace function trg_batch_plan_research()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
begin
  if new.work_order_id is not null and new.sales_order_line_id is not null and wo_is_research(new.work_order_id) then
    raise exception '주문 줄에 이어진 배치 계획에서는 연구용 샘플 지시를 낼 수 없습니다. 주문에 잇지 않은 계획에서 내거나 계획 없이 발행하십시오';
  end if;
  return new;
end $fn$;
drop trigger if exists batch_plan_research on batch_plan;
create trigger batch_plan_research before insert or update of work_order_id, sales_order_line_id on batch_plan
  for each row execute function trg_batch_plan_research();

create or replace function trg_steril_lot_research()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_wo uuid; v_lot text;
begin
  select work_order_id, lot_no into v_wo, v_lot from product_lot where id = new.product_lot_id;
  if wo_is_research(v_wo) and not wo_runs_to_last(v_wo) then
    raise exception '제조번호 %은(는) 연구용 샘플 배치의 로트이고 끝 공정이 마지막 공정이 아니라 멸균 위탁에 넣지 않습니다. 멸균까지 보내려면 끝 공정을 마지막 공정으로 바꾸십시오', v_lot;
  end if;
  return new;
end $fn$;
drop trigger if exists steril_batch_lot_research on steril_batch_lot;
create trigger steril_batch_lot_research before insert or update of product_lot_id on steril_batch_lot
  for each row execute function trg_steril_lot_research();


/* === 8. 새는 길 - 셈 (마지막 정의를 옮기고 연구용 조건만 더한다) =========== */
/* 0180 */
create or replace function lot_ship_left(p_lot uuid)
returns int language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select case
           when pl_is_research(pl.id) then 0   -- 연구용 샘플 (0197)
           when pl.status not in ('PACKED', 'STERILIZING', 'TESTED', 'RELEASE_APPROVED') or pl.qty_available <= 0 then 0
           when exists (select 1 from steril_report_skip k where k.product_lot_id = pl.id) then pl.qty_available
           when lot_steril_report(pl.id) is null then 0
           else greatest(0, least(pl.qty_available,
                                  lot_steril_qty(pl.id)
                                  - coalesce((select sum(sh.qty) from shipment sh where sh.product_lot_id = pl.id), 0)))::int
         end
    from product_lot pl where pl.id = p_lot
$fn$;
comment on function lot_ship_left(uuid) is
  '지금 출고할 수 있는 수량. 상태 · 멸균 보고서(또는 생략) · 보고서 있는 멸균 수량 - 이미 나간 수량. 연구용 샘플은 0 (0180 · 0197)';

/* 0015 */
create or replace view v_finished_stock as
select pl.id, pl.lot_no, pl.item_id, i.code, i.name,
       pl.qty_available, pl.qty_produced, pl.qty_sample,
       pl.manufactured_on, pl.expiry_date, pl.status, pl.location,
       (pl.expiry_date - (timezone('Asia/Seoul', now()))::date) as days_left,
       wo.batch_no
  from product_lot pl
  join item i on i.id = pl.item_id
  join work_order wo on wo.id = pl.work_order_id
 where not wo_is_research(wo.id);   -- 연구용 샘플은 완제품 재고가 아니다 (0197)

/* 0196 */
create or replace function order_plan_lines()
returns table (line_id uuid, order_id uuid, customer_name text, customer_po_no text, due_on date,
               item_id uuid, item_code text, line_qty int, left_qty int, covered int, fg_stock int,
               dm_id uuid, dm_label text, per_sheet int, sheet_min int, sheet_max int, band text, multi_wo boolean)
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select l.id, o.id, c.name, o.customer_po_no, o.due_on,
         l.item_id, i.code, l.qty, so_line_left(l.id), so_line_covered(l.id),
         (select coalesce(sum(pl.qty_available), 0)::int
            from product_lot pl
           where pl.item_id = l.item_id
             and pl.status not in ('SHIPPED', 'DISPOSED')
             and not pl_is_research(pl.id)   -- 연구용 샘플 (0197)
             and not exists (select 1 from work_order_so_line x join work_order wo on wo.id = x.work_order_id
                              where x.work_order_id = pl.work_order_id and x.sales_order_line_id = l.id
                                and x.unlinked_at is null and wo.status <> 'CANCELLED')),
         d.id, coalesce(d.product_code, di.code) || ' ' || d.revision,
         model_per_sheet(d.id, l.item_id), d.sheet_min, d.sheet_max, model_band(i.code),
         exists (select 1 from work_order_so_line x
                  where x.sales_order_line_id = l.id and x.unlinked_at is null
                    and exists (select 1 from work_order_so_line y
                                 where y.work_order_id = x.work_order_id and y.id <> x.id and y.unlinked_at is null))
    from sales_order_line l
    join sales_order o on o.id = l.sales_order_id
    join customer c on c.id = o.customer_id
    join item i on i.id = l.item_id
    /* 그 형명이 드는 현행 판 (0196 dm_for_item) */
    join device_master d on d.id = dm_for_item(l.item_id)
    join item di on di.id = d.item_id
   where l.cancelled_at is null and o.cancelled_at is null
     and so_line_left(l.id) > 0
   order by coalesce(o.ship_by, o.due_on) nulls last, o.customer_po_no
$fn$;
comment on function order_plan_lines() is
  '생산 계획을 제안할 주문 줄. 남은 수량이 있고 그 형명이 드는 시행 중인 판이 있는 줄, 출고 마감일(없으면 납품요청일) 차례. fg_stock 은 내보낼 수 있는 남은 양 (이 줄에 걸린 지시의 로트 · 출하 · 폐기 로트 · 연구용 샘플 뺌), 보이기만 한다 (0164 · 0167 · 0177 · 0196 현행 판 · 0197)';

/* 0044 */
create or replace view v_output_daily as
select pl.manufactured_on                     as made_on,
       dm.product_code, dm.product_name,
       i.code  as item_code,
       i.name  as item_name,
       count(*)::int                          as lots,
       sum(pl.qty_produced)::int              as produced,
       sum(pl.qty_sample)::int                as sampled,
       sum(pl.qty_available)::int             as available
  from product_lot pl
  join item i        on i.id = pl.item_id
  join work_order wo on wo.id = pl.work_order_id
  join device_master dm on dm.id = wo.device_master_id
 where not wo_is_research(wo.id)   -- 0197
 group by 1, 2, 3, 4, 5;

/* 0044 */
create or replace view v_output_monthly as
with made as (
  select date_trunc('month', pl.manufactured_on)::date as month,
         count(*)::int             as lots,
         sum(pl.qty_produced)::int as produced,
         sum(pl.qty_sample)::int   as sampled
    from product_lot pl
   where not pl_is_research(pl.id)   -- 0197
   group by 1
),
shipped as (
  select date_trunc('month', s.shipped_at)::date as month,
         sum(s.qty)::int as shipped
    from shipment s group by 1
),
reworked as (
  select date_trunc('month', pr.work_date)::date as month,
         sum(pr.rework_qty)::int as rework
    from process_record pr
   where pr.rework_qty is not null
     and not wo_is_research(pr.work_order_id)   -- 0197
   group by 1
)
select coalesce(made.month, shipped.month, reworked.month) as month,
       coalesce(made.lots, 0)      as lots,
       coalesce(made.produced, 0)  as produced,
       coalesce(made.sampled, 0)   as sampled,
       coalesce(shipped.shipped, 0) as shipped,
       coalesce(reworked.rework, 0) as rework
  from made
  full join shipped  on shipped.month  = made.month
  full join reworked on reworked.month = coalesce(made.month, shipped.month);

/* 0120 - 만든 것 · 부적합 · 장입 · 재공 부적합에서 연구용을 뺀다. 자재 지출(입고)은 그대로 */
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

/* 0191 - 만든 것의 원가에서 연구용을 뺀다. v_product_lot_cost 는 로트별 원가라 그대로 (추적 인쇄가 쓴다) */
create or replace view v_board_money as
with lot_cost as (
  select c.product_lot_id,
         c.shared_cost + c.own_cost as material,
         c.shared_conv_cost + c.own_conv_cost as conv,
         (c.shared_cost + c.own_cost + c.shared_conv_cost + c.own_conv_cost)
           / nullif(c.qty_produced, 0) as unit_cost
    from v_product_lot_cost c
),
ship as (
  select date_trunc('month', sh.shipped_at)::date as month,
         sum(sh.qty)::int as shipped_qty,
         sum(sh.qty * l.unit_price * (l.qty - l.free_qty) / l.qty) as revenue,
         coalesce(sum(sh.qty) filter (where l.unit_price is null), 0)::int as unpriced_qty,
         sum(sh.qty * lc.unit_cost) as shipped_cost
    from shipment sh
    left join sales_order_line l on l.id = sh.sales_order_line_id
    left join lot_cost lc on lc.product_lot_id = sh.product_lot_id
   group by 1
),
made as (
  select date_trunc('month', pl.manufactured_on)::date as month,
         sum(lc.material) as made_material,
         sum(lc.conv) as made_conv
    from product_lot pl
    join lot_cost lc on lc.product_lot_id = pl.id
   where not pl_is_research(pl.id)   -- 0197
   group by 1
),
spend as (
  select month, sum(amount) as spend from v_material_spend group by 1
),
months as (
  select month from ship union select month from made union select month from spend
)
select m.month,
       coalesce(s.shipped_qty, 0)            as shipped_qty,
       round(coalesce(s.revenue, 0))         as revenue,
       coalesce(s.unpriced_qty, 0)           as unpriced_qty,
       round(coalesce(s.shipped_cost, 0))    as shipped_cost,
       round(coalesce(d.made_material, 0))   as made_material,
       round(coalesce(d.made_conv, 0))       as made_conv,
       round(coalesce(p.spend, 0))           as spend
  from months m
  left join ship s  on s.month = m.month
  left join made d  on d.month = m.month
  left join spend p on p.month = m.month;


/* 0192 - 형명별 원가 · 단가 없는 원가 목록에서 연구용을 뺀다 (경영 현황 «제품코드별 자재 원가» · 마진 · 원가 화면) */
create or replace view v_item_cost as
select lc.item_id, i.code as item_code, i.name as item_name,
       item_area_cm2(i.code)                              as area_cm2,
       date_trunc('month', pl.manufactured_on)::date      as month,
       sum(lc.qty_produced)::int                          as qty,
       round(sum(lc.shared_cost), 2)                      as shared_cost,
       round(sum(lc.own_cost), 2)                         as own_cost,
       round(sum(lc.shared_conv_cost), 2)                 as shared_conv_cost,
       round(sum(lc.own_conv_cost), 2)                    as own_conv_cost
  from v_product_lot_cost lc
  join item i on i.id = lc.item_id
  join product_lot pl on pl.id = lc.product_lot_id
 where not pl_is_research(pl.id)   -- 0197
 group by lc.item_id, i.code, i.name, 4, 5;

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
 where ml.unit_price is null and n.net_qty > 0 and wo.status <> 'CANCELLED'
   and not wo_is_research(wo.id);   -- 0197
