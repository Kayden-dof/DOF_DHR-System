/* ===========================================================================
   0186 · 라벨 출력 수량 - 현장이 적고, 레진 리본 재고를 그 양으로 줄인다 (사용자 2026-11-30)

   «레진 리본 재고도 제조기록서에는 안나가더라도 소비 잡아줘. 매번 라벨 프린트 수량을 적을수 있도록
    포장 제조기록서에 숨겨진 소비량을 적을수 있는 칸도» · «리본은 라벨 출력량에 따라 소비를 계측해주면
    되고, 기록하는건 라벨 출력 수량을 기록하는쪽으로»

   리본은 제조기록서의 자재가 아니다 - 투입(material_issue)으로 적으면 기록서 · 추적 보고서에 나간다.
   그래서 공정 기록에 «라벨 출력» 줄을 따로 두고, 리본은 재고 증감(stock_movement · 조정 · 사유 '라벨 출력')
   으로 줄인다. 종이에는 나가지 않는다.

     item.print_op_code   이 라벨을 출력하는 공정 코드 (예: WS-DX2401-08). 판(개정)이 바뀌어도 코드는 같다
     item.ribbon_item_id  출력에 쓰는 리본 품목
     item.ribbon_mm       라벨 1장에 풀리는 리본 길이 (mm · 라벨 길이 + 간격)
     label_print          공정 기록마다 라벨 출력 수량 (몇 번이든). 지우면 줄인 리본을 되돌린다

   리본 양 = 장수 x ribbon_mm ÷ 1000 (m) 을 리본의 사용 단위로 바꾼다 - 리본의 «함께 적을 단위» 가 m 이어야
   한다 (alt_ratio = 1 m 의 사용 단위 양). 아니면 줄이지 않는다 (화면이 알린다).
   쓸 수 있는 리본 로트(AVAILABLE · 잔량 · 유효기한)에서 오래된 입고부터 줄이고, 모자라면 있는 만큼만 -
   막지 않는다 (차단은 S01~S05 뿐).

   다시 돌려도 된다. 자료는 넣지 않는다.
=========================================================================== */

alter table item add column if not exists print_op_code text;
alter table item add column if not exists ribbon_item_id uuid references item(id);
alter table item add column if not exists ribbon_mm numeric;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'item_ribbon_ck') then
    alter table item add constraint item_ribbon_ck check (
      (ribbon_item_id is null and ribbon_mm is null) or (ribbon_item_id is not null and ribbon_mm > 0));
  end if;
end $$;

comment on column item.print_op_code is '이 라벨을 출력하는 공정 코드 - 현장 그 공정 기록에 «라벨 출력» 칸이 나온다 (0186)';
comment on column item.ribbon_item_id is '라벨 출력에 쓰는 리본 품목 (0186)';
comment on column item.ribbon_mm is '라벨 1장에 풀리는 리본 길이 mm - 라벨 길이 + 간격 (0186)';


/* === 라벨 출력 ============================================================= */
create table if not exists label_print (
  id                uuid primary key default gen_random_uuid(),
  /* 시연 자료 비우기가 공정 기록을 지운다 - 출력 줄도 함께 간다 */
  process_record_id uuid not null references process_record(id) on delete cascade,
  label_item_id     uuid not null references item(id),
  qty               int  not null check (qty > 0),
  ribbon_item_id    uuid references item(id),
  /* 셈한 리본 양 (리본 사용 단위). 재고가 모자랐으면 실제로 줄인 양은 이보다 적다 - 증감 줄을 본다 */
  ribbon_qty        numeric,
  recorded_by       uuid not null references app_user(id),
  recorded_at       timestamptz not null default now()
);
comment on table label_print is
  '공정 기록마다 라벨 출력 수량 (0186). 제조기록서에는 나가지 않는다. 리본은 재고 증감(조정 · 라벨 출력)으로 줄인다';
create index if not exists label_print_pr_ix on label_print (process_record_id);

alter table stock_movement add column if not exists label_print_id uuid references label_print(id) on delete set null;
comment on column stock_movement.label_print_id is '라벨 출력으로 줄인 리본 (0186)';

/* 리본 양 - 라벨 장수 x 1장 리본 길이를 리본의 사용 단위로. 리본의 함께 적을 단위가 m 이 아니면 null */
create or replace function label_ribbon_qty(p_label uuid, p_n int)
returns table (ribbon_item_id uuid, qty numeric)
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select l.ribbon_item_id,
         case when r.alt_uom = 'm' and r.alt_ratio > 0 then p_n * l.ribbon_mm / 1000.0 * r.alt_ratio end
    from item l left join item r on r.id = l.ribbon_item_id
   where l.id = p_label
$fn$;
comment on function label_ribbon_qty(uuid, int) is
  '라벨 출력의 리본 양 (리본 사용 단위). 장수 x ribbon_mm ÷ 1000 x 리본 alt_ratio(1 m 의 사용 단위 양) (0186)';

create or replace function trg_label_print_before()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare r record;
begin
  if not exists (select 1 from item where id = new.label_item_id and print_op_code is not null) then
    raise exception '라벨 출력을 적는 품목이 아닙니다';
  end if;
  select * into r from label_ribbon_qty(new.label_item_id, new.qty);
  new.ribbon_item_id := r.ribbon_item_id;
  new.ribbon_qty := round(r.qty, 6);   -- 재고 숫자가 끝없는 소수가 되지 않게
  return new;
end $fn$;

create or replace function trg_label_print_after()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  v_wo uuid; v_left numeric; v_take numeric; l record; v_label text; v_m numeric;
begin
  if new.ribbon_qty is null or new.ribbon_qty <= 0 then
    return new;
  end if;
  select work_order_id into v_wo from process_record where id = new.process_record_id;
  select code into v_label from item where id = new.label_item_id;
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
  return new;
end $fn$;

/* 출력 줄을 지우면 그 줄로 줄인 리본을 되돌린다. 시연 자료 비우기 중에는 돌리지 않는다 (0180 과 같은 까닭) */
create or replace function trg_label_print_delete()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare m record;
begin
  if only_demo_data() then
    return old;
  end if;
  for m in select material_lot_id, qty, work_order_id from stock_movement where label_print_id = old.id loop
    insert into stock_movement (material_lot_id, type, qty, work_order_id, reason_code, reason_detail, registered_by)
    values (m.material_lot_id, 'ADJUSTMENT', -m.qty, m.work_order_id, '라벨 출력',
            format('라벨 출력 기록 지움 · %s장', old.qty), coalesce(current_user_id(), old.recorded_by));
  end loop;
  return old;
end $fn$;

drop trigger if exists label_print_before on label_print;
create trigger label_print_before before insert on label_print
  for each row execute function trg_label_print_before();
drop trigger if exists label_print_after on label_print;
create trigger label_print_after after insert on label_print
  for each row execute function trg_label_print_after();
drop trigger if exists label_print_delete on label_print;
create trigger label_print_delete before delete on label_print
  for each row execute function trg_label_print_delete();

/* 감사 · 권한. 고쳐 쓰지 않는다 - 잘못 적으면 지우고 다시 적는다 */
drop trigger if exists label_print_audit on label_print;
create trigger label_print_audit after insert or update or delete on label_print
  for each row execute function trg_audit('id');
drop trigger if exists label_print_no_truncate on label_print;
create trigger label_print_no_truncate before truncate on label_print
  for each statement execute function trg_block_delete();

grant select, insert, delete on label_print to app_role;
revoke update, truncate on label_print from app_role;
grant execute on function label_ribbon_qty(uuid, int) to app_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_readonly') then
    execute 'revoke all on label_print from app_readonly';
    execute 'grant select on label_print to app_readonly';
    execute 'grant execute on function label_ribbon_qty(uuid, int) to app_readonly';
  end if;
end $$;
