/* ===========================================================================
   0220 · 로그인 시도는 확인과 기록을 한 번에 (전수 감사 F-04 · 사용자 2026-12-15 «권고대로 진행»)

   로그인 · 화면 잠금 풀기 · 본인 확인은 «잠겼나 보고 → 비밀번호를 맞춰 보고 → 틀렸으면 적는다» 세 걸음이었다.
   한꺼번에 여러 번 보내면 모두 첫 걸음에서 «안 잠김» 을 보고 지나가 다섯 번 제한을 넘는다.

     login_begin(사번)          잠겼으면 남은 초를 돌려주고 아무것도 적지 않는다. 아니면 이번 시도를 실패로 먼저
                                적고 그 번호를 돌려준다. 사번마다 차례로 돈다(트랜잭션 잠금) - 동시에 와도 여섯째는
                                잠김을 본다.
     login_fail_end(사번, 번호)  맞춰 보니 틀렸다. 이 시도가 다섯째였으면 잠긴 순간을 감사추적에 남긴다(0208 과 같은
                                모양). 남은 잠금 초를 돌려준다. 번호가 없으면(시작을 못 적었으면) login_fail 로 적는다.
     맞았으면 login_ok - 쌓인 시도를 지운다 (0022 그대로).

   잠금 규칙(15분 안 5회 → 10분) · login_attempt 표 · 0208 의 잠금 기록과 관리자 해제는 그대로다.
   login_fail · login_lock_seconds 는 남긴다 (관리 화면 · 시험이 읽는다).
=========================================================================== */

create or replace function login_begin(p_code text)
returns table (attempt_id bigint, lock_seconds int)
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  v_lock int;
begin
  perform pg_advisory_xact_lock(hashtextextended('login_attempt:' || coalesce(p_code, ''), 0));
  v_lock := coalesce(login_lock_seconds(p_code), 0);
  if v_lock > 0 then
    return query select null::bigint, v_lock;
    return;
  end if;
  return query insert into login_attempt (login_code) values (p_code) returning login_attempt.id, 0;
end $fn$;

comment on function login_begin(text) is
  '로그인 시도 시작 (0220). 잠겼으면 (null, 남은 초), 아니면 이번 시도를 실패로 먼저 적고 (번호, 0)';

create or replace function login_fail_end(p_code text, p_attempt bigint)
returns int
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  v_lock int;
  v_rank int;
  v_user uuid;
begin
  if p_attempt is null then
    perform login_fail(p_code);
    return coalesce(login_lock_seconds(p_code), 0);
  end if;

  v_lock := coalesce(login_lock_seconds(p_code), 0);
  if v_lock > 0 then
    /* 이 시도가 15분 안의 다섯째면 이번에 잠긴 것이다 - 한 번만 남긴다 (그 시도 뒤의 잠김 기록이 없을 때) */
    select count(*) into v_rank from login_attempt
     where login_code = p_code and failed_at > now() - interval '15 minutes' and id <= p_attempt;
    if v_rank = 5 and not exists (
         select 1 from audit_log
          where table_name = 'login_lock' and action = 'LOCK' and new_value->>'login_code' = p_code
            and acted_at >= (select failed_at from login_attempt where id = p_attempt)) then
      select id into v_user from app_user where login_code = p_code;
      insert into audit_log (table_name, record_id, action, actor_id, new_value)
      values ('login_lock', coalesce(v_user, gen_random_uuid()), 'LOCK', null,
              jsonb_build_object(
                'login_code',   p_code,
                'user_known',   v_user is not null,
                'failures',     (select count(*) from login_attempt
                                  where login_code = p_code
                                    and failed_at > now() - interval '15 minutes'),
                'locked_until', now() + make_interval(secs => v_lock)));
    end if;
  end if;
  return v_lock;
end $fn$;

comment on function login_fail_end(text, bigint) is
  '로그인 시도가 틀렸다 (0220). 다섯째 시도면 잠긴 순간을 감사추적에, 남은 잠금 초를 돌려준다';

do $$
declare f text;
begin
  foreach f in array array['login_begin(text)', 'login_fail_end(text, bigint)'] loop
    execute format('revoke execute on function public.%s from public', f);
    if exists (select 1 from pg_roles where rolname = 'app_readonly') then
      execute format('revoke execute on function public.%s from app_readonly', f);
    end if;
    execute format('grant execute on function public.%s to app_role', f);
  end loop;
end $$;
