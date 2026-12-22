/* ===========================================================================
   0229 · 완료예정일을 요청 납기에 잇는다
   (사용자 2026-12-22 «이거 왜 341일 지났다고 나오냐?» · «아니 그렇게 입력하지 않음..»)

   요청(F705)의 납기는 request_ledger.lines 의 due 에, 지시의 완료예정일은 request_ledger_wo.complete_by 에
   따로 적혔다. 둘을 잇는 것이 없어, 요청에서 납기를 고쳐도 지시의 완료예정일은 옛 값으로 남았고 현황
   «오늘 조치할 일» 은 그 옛 값으로 지난 날을 셌다. 발행일보다 이른 날짜도 그대로 받았다.

   ── 규칙 ───────────────────────────────────────────────────────────────────
     · request_due(lines): 품목 줄 납기 가운데 가장 이른 날. 납기는 종이 그대로 적는 글이라 날짜로 읽히는
       것(2027.01.15 · 2027-1-5 · 2027. 1. 15.)만 센다. 하나도 없으면 null.
     · 이을 때 완료예정일을 비우면 요청 납기로 채운다.
     · 열린 요청의 납기를 고치면, 완료예정일이 옛 납기와 같던 지시(끝나거나 취소한 것은 빼고)는 새 납기로
       따라간다. 납기와 다르게 따로 정한 날짜는 건드리지 않는다.
     · 완료예정일은 지시를 발행한 날 · 이어진 배치 계획의 시작일보다 이를 수 없다. 날짜를 넣거나 바꿀 때만
       본다 - 이미 어긋나 있는 지시도 지시사항은 고칠 수 있다.
     · 자동으로 채우거나 따라갈 날짜가 그보다 이르면 옮기지 않는다. 요청을 고치는 일은 막지 않는다.
   바뀐 완료예정일은 request_ledger_wo 의 감사기록(0201)에 옛 값과 함께 남는다.
=========================================================================== */

create or replace function request_due(p_lines jsonb) returns date
language plpgsql immutable
set search_path = pg_catalog, public, pg_temp as $fn$
declare v text; p text[]; d date; best date;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then return null; end if;
  for v in select l->>'due' from jsonb_array_elements(p_lines) l loop
    p := regexp_match(btrim(coalesce(v, '')), '^(\d{4})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})\s*\.?$');
    if p is null then continue; end if;
    begin
      d := make_date(p[1]::int, p[2]::int, p[3]::int);
    exception when datetime_field_overflow then
      continue;                                       -- 2월 31일처럼 없는 날
    end;
    if best is null or d < best then best := d; end if;
  end loop;
  return best;
end $fn$;
comment on function request_due(jsonb) is '요청 품목 줄의 납기 가운데 가장 이른 날. 날짜로 읽히지 않으면 센 것이 없다 (0229)';
grant execute on function request_due(jsonb) to app_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_readonly') then
    execute 'grant execute on function request_due(jsonb) to app_readonly';
  end if;
end $$;

/** 완료예정일이 이보다 이를 수 없는 날 - 발행일과 이어진 배치 계획 시작일 중 늦은 날 */
create or replace function complete_by_floor(p_wo uuid) returns date
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select greatest((timezone('Asia/Seoul', wo.issued_at))::date,
                  (select max(bp.start_on) from batch_plan bp where bp.work_order_id = wo.id))
    from work_order wo where wo.id = p_wo
$fn$;
grant execute on function complete_by_floor(uuid) to app_role;

create or replace function trg_request_ledger_wo_due()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_floor date := complete_by_floor(new.work_order_id);
begin
  if tg_op = 'INSERT' and new.complete_by is null then
    select request_due(lines) into new.complete_by from request_ledger where id = new.request_id;
    if new.complete_by < v_floor then new.complete_by := null; end if;
    return new;
  end if;
  if new.complete_by < v_floor and (tg_op = 'INSERT' or new.complete_by is distinct from old.complete_by) then
    raise exception '완료예정일 %이 발행일 · 배치 시작일(%)보다 이릅니다. 연도를 확인하십시오', new.complete_by, v_floor;
  end if;
  return new;
end $fn$;
drop trigger if exists request_ledger_wo_due on request_ledger_wo;
create trigger request_ledger_wo_due before insert or update on request_ledger_wo
  for each row execute function trg_request_ledger_wo_due();

create or replace function trg_request_ledger_due_follow()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_old date := request_due(old.lines); v_new date := request_due(new.lines);
begin
  if v_new is null or v_new is not distinct from v_old then return null; end if;
  update request_ledger_wo x set complete_by = v_new
    from work_order wo
   where x.request_id = new.id and x.unlinked_at is null
     and wo.id = x.work_order_id and wo.status not in ('DONE', 'CANCELLED')
     and x.complete_by is not distinct from v_old
     and v_new >= complete_by_floor(x.work_order_id);
  return null;
end $fn$;
drop trigger if exists request_ledger_due_follow on request_ledger;
create trigger request_ledger_due_follow after update on request_ledger
  for each row execute function trg_request_ledger_due_follow();
