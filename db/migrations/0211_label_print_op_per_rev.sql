-- =============================================================================
-- 0211_label_print_op_per_rev.sql · 라벨 출력 공정을 판(제품표준서 개정)마다 다르게 둘 수 있다
--
-- 사용자 2026-12-07 «261201배치는 그대로 놔둬야 함».
--
-- ── 왜 ──────────────────────────────────────────────────────────────────────
-- 0186 은 라벨을 출력하는 공정을 품목 하나에 한 코드(item.print_op_code)로 적었다 - «판이 바뀌어도 코드는
-- 같다». DX2401 Rev.01 확정본은 차트 라벨 PM-029 · 무지 라벨 PM-006 출력을 08 포장에서 07 재단으로
-- 옮겼다. 품목의 코드를 07 로 바꾸면 Rev.00 으로 낸 지시(B261201-01 · 연구용, 07 재단에서 끝남)의
-- 07 기록에도 «라벨 출력» 칸이 생긴다. Rev.00 은 08 에서 출력하는 판이다.
--
-- ── 무엇을 ──────────────────────────────────────────────────────────────────
--   item_print_op            품목 · 판(device_master)마다 라벨 출력 공정 코드. 있으면 그 판은 이 코드를 쓴다
--   label_print_op(품목, 판)  그 판에서 이 라벨을 출력하는 공정 코드 = 판의 줄, 없으면 item.print_op_code
--   라벨 출력 줄(label_print)을 넣을 때 그 공정 기록의 공정 코드가 위 값과 같아야 한다 - 화면 밖 길도 막는다
--
-- 품목의 print_op_code 는 «기본 · 새 판» 값으로 남는다. 옛 판만 줄로 따로 적는다.
-- 자료(Rev.00 → 08)는 넣지 않는다 - 운영에 감사 남는 SQL 로 따로 적는다. 다시 돌려도 된다.
-- =============================================================================

create table if not exists item_print_op (
  id               uuid primary key default gen_random_uuid(),
  item_id          uuid not null references item(id),
  device_master_id uuid not null references device_master(id),
  op_code          text not null check (btrim(op_code) <> ''),
  created_at       timestamptz not null default now(),
  unique (item_id, device_master_id)
);
comment on table item_print_op is
  '라벨 출력 공정을 판마다 따로 둔다 (0211). 줄이 있으면 그 판의 지시는 이 공정에서 라벨 출력을 적고, 없으면 item.print_op_code';

create or replace function label_print_op(p_item uuid, p_dm uuid)
returns text language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select coalesce(
    (select x.op_code from item_print_op x where x.item_id = p_item and x.device_master_id = p_dm),
    (select i.print_op_code from item i where i.id = p_item))
$fn$;
comment on function label_print_op(uuid, uuid) is
  '그 판(device_master)에서 이 라벨을 출력하는 공정 코드 - item_print_op 의 줄, 없으면 item.print_op_code (0211)';

create or replace function trg_label_print_before()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare r record; v_op text; v_dm uuid;
begin
  if not exists (select 1 from item where id = new.label_item_id and print_op_code is not null) then
    raise exception '라벨 출력을 적는 품목이 아닙니다';
  end if;
  /* 그 기록의 판에서 이 라벨을 출력하는 공정이어야 한다 (0211) */
  select o.code, o.device_master_id into v_op, v_dm
    from process_record pr join dmr_operation o on o.id = pr.operation_id
   where pr.id = new.process_record_id;
  if v_op is distinct from label_print_op(new.label_item_id, v_dm) then
    raise exception '이 공정에서 출력하는 라벨이 아닙니다 (이 판은 % 에서 출력)',
      coalesce(label_print_op(new.label_item_id, v_dm), '-');
  end if;
  select * into r from label_ribbon_qty(new.label_item_id, new.qty);
  new.ribbon_item_id := r.ribbon_item_id;
  new.ribbon_qty := round(r.qty, 6);   -- 재고 숫자가 끝없는 소수가 되지 않게
  return new;
end $fn$;

/* 감사 · 권한 (0201 과 같게 - 지우기는 0124 부터 열려 있고 감사추적에 남는다) */
drop trigger if exists item_print_op_audit on item_print_op;
create trigger item_print_op_audit after insert or update or delete on item_print_op
  for each row execute function trg_audit('id');
drop trigger if exists item_print_op_no_truncate on item_print_op;
create trigger item_print_op_no_truncate before truncate on item_print_op
  for each statement execute function trg_block_delete();

grant select, insert, update, delete on item_print_op to app_role;
grant execute on function label_print_op(uuid, uuid) to app_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_readonly') then
    execute 'grant select on item_print_op to app_readonly';
    execute 'grant execute on function label_print_op(uuid, uuid) to app_readonly';
  end if;
end $$;
