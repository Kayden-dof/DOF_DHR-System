/* =============================================================================
   0212 - 공정 시작은 적은 작업일의 일차로 (사용자 2026-12-09)

   B261201-01: 12-09 에 동결건조 · 재단을 소급해 적었다. 동결건조를 4일차(12-04)에서 시작해
   마감하자 0148 이 7일차(12-07)로 옮겼는데, 화면은 4일차에 남아 재단(작업일 12-07)이 4일차에
   들어갔다. 시작 폼이 «4일차의 다른 기록은 12-04 에 했습니다» 하고 알렸지만 넣는 자리는 그대로였다.
   사용자 «4일차에 붙으면 안될거같긴한데» → «적은 작업일의 일차로» (2026-12-09).

   규칙 (넣을 때만 - 고치기 fix_record_day · 마감 이동 0148 은 그대로)
   · 고른 일차에 기록이 있고 그 일차의 날짜(가장 이른 작업일 - 현장 화면 · 인쇄 머리와 같다)가
     적은 작업일과 다를 때만 옮긴다. 빈 일차(새로 시작 · 건너뛰어 연 일차)는 적은 날이 그 일차의 날짜다.
   · 갈 곳: 그 날짜인 일차 → 없으면 기록 없는 일차의 날짜 셈(앞 일차 날짜 + 하루씩, 0147)으로 맞는 빈 일차.
     마지막 일차보다 뒤 날이면 마지막 일차 + 걸친 날 수 (0148 끝나는 일차 · 일차 건너뛰기와 같은 달력 셈).
   · 갈 곳이 이미 마감(인쇄)됐거나 맞는 자리가 없으면 옮기지 않는다 - 막지 않는다 (§1).
     화면은 지금처럼 날짜가 다르다고 알린다.
============================================================================= */

create or replace function start_day_for(p_wo uuid, p_day int, p_date date)
returns int language plpgsql stable
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  v_chosen   date;
  v_hit      int;
  v_prev     int;
  v_prev_d   date;
  v_next     int;
  v_max      int;
  v_max_d    date;
  v_to       int;
begin
  if p_wo is null or p_day is null or p_date is null then
    return p_day;
  end if;

  select min(work_date) into v_chosen
    from process_record where work_order_id = p_wo and day_no = p_day;
  if v_chosen is null or v_chosen = p_date then
    return p_day;
  end if;

  /* 그 날짜인 일차 */
  select min(x.day_no) into v_hit
    from (select day_no, min(work_date) as d from process_record
           where work_order_id = p_wo group by day_no) x
   where x.d = p_date;
  if v_hit is not null then
    return v_hit;
  end if;

  /* 마지막 일차보다 뒤 날 - 걸친 날 수만큼 뒤 일차 (0148 · 일차 건너뛰기와 같은 달력 셈) */
  select x.day_no, x.d into v_max, v_max_d
    from (select day_no, min(work_date) as d from process_record
           where work_order_id = p_wo group by day_no) x
   order by x.day_no desc limit 1;
  if p_date > v_max_d then
    return v_max + (p_date - v_max_d);
  end if;

  /* 사이 날 - 앞 일차 날짜에서 하루씩 (현장 화면의 기록 없는 일차 날짜와 같은 셈) */
  select x.day_no, x.d into v_prev, v_prev_d
    from (select day_no, min(work_date) as d from process_record
           where work_order_id = p_wo group by day_no) x
   where x.d < p_date
   order by x.d desc, x.day_no desc limit 1;
  if v_prev is null then
    return p_day;
  end if;
  v_to := v_prev + (p_date - v_prev_d);
  select min(day_no) into v_next
    from process_record where work_order_id = p_wo and day_no > v_prev;
  if v_next is not null and v_to >= v_next then
    return p_day;
  end if;
  return v_to;
end $fn$;

comment on function start_day_for(uuid, int, date) is
  '0212 - 공정 시작 때 넣을 일차. 고른 일차에 다른 날 기록이 있으면 적은 작업일의 일차로.';

create or replace function trg_pr_day_by_date()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare v_to int;
begin
  v_to := start_day_for(new.work_order_id, new.day_no, new.work_date);
  if v_to is distinct from new.day_no
     and not is_locked(new.work_order_id, v_to, new.worker_id) then
    new.day_no := v_to;
  end if;
  return new;
end $fn$;

/* 이름 차례로 S04(process_record_s04) 보다 먼저 돈다 - 잠금은 옮긴 일차로 본다 */
drop trigger if exists process_record_day_by_date on process_record;
create trigger process_record_day_by_date before insert on process_record
  for each row execute function trg_pr_day_by_date();

grant execute on function start_day_for(uuid, int, date) to app_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_readonly') then
    execute 'grant execute on function start_day_for(uuid, int, date) to app_readonly';
  end if;
end $$;
