-- =============================================================================
-- 0208_login_lock_audit.sql · 잠금은 감사추적에 남기고, 시스템관리자가 푼다
--
-- 사용자 결정 2026-12-07 «기록 + 관리자 해제» (로그인 실패 잠금 보강).
--
-- ── 왜 ──────────────────────────────────────────────────────────────────────
-- 0022 의 login_attempt 는 잠금 계산용 자료라 들어오면 지워지고 하루가 지나면
-- 쓸려 나간다. 그래서 "누가 이 사번을 두드렸다" 가 어디에도 남지 않았다.
-- 그리고 잠긴 사람을 풀 길이 10분 기다리기뿐이었다.
--
-- ── 무엇을 남기는가 ─────────────────────────────────────────────────────────
-- 실패 한 번마다 감사추적에 쓰지 않는다. 바깥에서 두드리는 만큼 감사추적이
-- 불어나고 진짜 변경이 그 소음에 묻힌다 (0109 와 같은 판단). **잠기지 않은
-- 상태에서 이번 실패로 잠긴 순간** 하나만 쓴다 - 그것이 "다섯 번 틀렸다" 의
-- 요약이다. 시스템관리자가 푼 것도 쓴다. 그 사람이 누구인지와 함께.
--
--   table_name 'login_lock' · action 'LOCK' / 'UNLOCK'
--   record_id  그 사번의 계정 id. 없는 사번이면 새 uuid - 없는 계정을 두드린
--              것도 사실이므로 남긴다. 사번은 new_value 에 있다.
--   actor_id   LOCK 은 null (누가 두드렸는지 모른다. 지어내지 않는다 §1)
--              UNLOCK 은 푼 사람
--
-- login_attempt 표와 잠금 규칙(15분 안 5회 → 10분)은 바꾸지 않는다.
-- =============================================================================

/* ---------------------------------------------------------------------------
   실패 하나를 적고, 이번에 잠겼으면 감사추적에 남긴다

   서명은 0022 그대로다 (text → void). 권한(0022 · 0053)은 create or replace
   가 그대로 지닌다. 몸통만 sql 에서 plpgsql 로 바뀐다.
--------------------------------------------------------------------------- */
create or replace function login_fail(p_code text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_before int;
  v_after  int;
  v_user   uuid;
begin
  v_before := coalesce(login_lock_seconds(p_code), 0);

  insert into login_attempt (login_code) values (p_code);

  v_after := coalesce(login_lock_seconds(p_code), 0);

  if v_before = 0 and v_after > 0 then
    select id into v_user from app_user where login_code = p_code;
    insert into audit_log (table_name, record_id, action, actor_id, new_value)
    values ('login_lock', coalesce(v_user, gen_random_uuid()), 'LOCK', null,
            jsonb_build_object(
              'login_code',   p_code,
              'user_known',   v_user is not null,
              'failures',     (select count(*) from login_attempt
                                where login_code = p_code
                                  and failed_at > now() - interval '15 minutes'),
              'locked_until', now() + make_interval(secs => v_after)));
  end if;
end
$$;


/* ---------------------------------------------------------------------------
   시스템관리자가 잠금을 푼다

   이름이 unlock 이 아닌 까닭: S04-04 가 기록 잠금(S04)을 푸는 함수가 없음을
   이름으로 본다. 이것은 기록 잠금이 아니라 로그인 시도 제한을 비우는 것이다.

   계정 id 로 받는다. 화면은 계정 줄에서 부르므로 사번을 다시 적게 하지 않는다.
   잠겨 있지 않으면 아무것도 하지 않고 그렇게 말한다 - 감사추적에 빈 해제를
   쌓지 않는다.

   푸는 것은 실패 기록을 지우는 것이다 (login_ok 와 같다). 지운 실패 수와
   남아 있던 잠금 시간을 old_value 에 남긴다.
--------------------------------------------------------------------------- */
create or replace function login_release(p_user uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp as $$
declare
  v_me    uuid := current_user_id();
  v_code  text;
  v_lock  int;
  v_fails int;
begin
  if v_me is null or not has_role('SYS_ADMIN') then
    raise exception '로그인 잠금은 시스템관리자만 풀 수 있습니다'
      using errcode = '42501';
  end if;

  select login_code into v_code from app_user where id = p_user;
  if v_code is null then
    raise exception '없는 계정입니다';
  end if;

  v_lock := coalesce(login_lock_seconds(v_code), 0);
  if v_lock = 0 then
    return '잠겨 있지 않은 계정입니다.';
  end if;

  select count(*) into v_fails from login_attempt where login_code = v_code;
  delete from login_attempt where login_code = v_code;

  insert into audit_log (table_name, record_id, action, actor_id, old_value, new_value)
  values ('login_lock', p_user, 'UNLOCK', v_me,
          jsonb_build_object('failures', v_fails, 'locked_seconds_left', v_lock),
          jsonb_build_object('login_code', v_code));

  return '로그인 잠금을 풀었습니다.';
end
$$;

revoke execute on function login_release(uuid) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_readonly') then
    execute 'revoke execute on function login_release(uuid) from app_readonly';
  end if;
end $$;
grant execute on function login_release(uuid) to app_role;
