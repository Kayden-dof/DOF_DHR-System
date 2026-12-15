/* ===========================================================================
   0222 · 발행권은 한 번만 쓴다 (전수 감사 F-12 · 사용자 2026-12-15 «권고대로 진행»)

   인쇄 단추의 발행권(lib/print.ts)은 30분 동안 살아 있다. 같은 발행권으로 다시 누르면(두 번 누름 · 다시 보내기)
   인쇄 대장에 회차가 하나 더 붙고, 종이는 한 장인데 대장은 두 장이 된다.

   발행권마다 무작위 표(nonce)를 하나 넣고, 쓴 표를 여기 적는다. 같은 표가 다시 오면 새로 적지 않고 그때 나간
   회차를 그대로 돌려준다. 발행권 안의 값과 종이 자료 지문(data_hash)의 HMAC 몸은 그대로다 - 표는 발행권에만 있다.
   지우지 않는다 (인쇄 대장과 같다). 고쳐 쓰지도 않는다. 시연 자료 비우기(purge_demo_data)가 인쇄 대장 줄을
   지울 때만 함께 지워진다 (on delete cascade · dhr_purging 0217).
=========================================================================== */

create table if not exists print_ticket_use (
  nonce           text primary key,
  record_print_id uuid not null references record_print(id) on delete cascade,
  used_at         timestamptz not null default now()
);

comment on table print_ticket_use is
  '쓴 발행권 (0222). 같은 발행권이 다시 오면 그때 나간 인쇄 대장 줄을 돌려준다';

create or replace function trg_print_ticket_use_frozen()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
begin
  if tg_op = 'DELETE' and dhr_purging() then
    return old;
  end if;
  raise exception '쓴 발행권 기록은 고치거나 지울 수 없습니다';
end $fn$;

drop trigger if exists print_ticket_use_frozen on print_ticket_use;
create trigger print_ticket_use_frozen before update or delete
  on print_ticket_use for each row execute function trg_print_ticket_use_frozen();

grant select, insert on print_ticket_use to app_role;
revoke update, delete, truncate on print_ticket_use from app_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_readonly') then
    execute 'grant select on print_ticket_use to app_readonly';
  end if;
end $$;
