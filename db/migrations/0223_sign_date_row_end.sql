/* ===========================================================================
   0223 · 서명 일자의 사유 기준을 «그 줄이 끝난 날» 까지로 (전수 감사 F-13 · 사용자 2026-12-15 «권고대로 진행»)

   화면(lib/br-form.ts)은 서명 일자를 «그 줄이 끝난 날» 로 채운다 (사용자 2026-12-03). 밤을 넘기는 줄
   (12/02 ~ 12/03)이면 12-03 이다. 그런데 DB 는 작업일(12-02)과 다르면 사유를 물었다 - 화면이 채운 값을
   그대로 적어도 막혔다.

   작업일부터 그 기록서(같은 기록 · 같은 양식)의 날짜 붙은 시각 칸에 적힌 마지막 날까지는 사유 없이 받는다.
   작업일보다 앞선 날 · 그 뒤의 날은 전처럼 사유가 있어야 한다. 마지막 날은 화면 timeDays 와 같은 셈이다
   (해는 작업일의 해, 끝이 시작보다 앞선 달 · 날이면 다음 해, 끝이 없으면 시작한 날).
   트리거 몸은 0140 그대로이고 일자 조건 한 곳만 바뀐다.
=========================================================================== */

create or replace function br_record_last_day(p_record uuid, p_doc uuid, p_work date) returns date
language plpgsql stable
set search_path = pg_catalog, public, pg_temp as $f$
declare
  v    text;
  a    text[];
  b    text[];
  y    int := extract(year from p_work)::int;
  d    date;
  best date;
begin
  for v in select be.value from br_entry be
            where be.process_record_id = p_record and be.doc_id = p_doc and be.sign is null
              and be.value ~ '\d{1,2}/\d{1,2}\s+\d{1,2}:\d{2}'
  loop
    v := regexp_replace(v, '^.*\|', '');
    a := regexp_match(btrim(split_part(v, '~', 1)), '^(\d{1,2})/(\d{1,2})\s+\d{1,2}:\d{2}$');
    b := regexp_match(btrim(split_part(v, '~', 2)), '^(\d{1,2})/(\d{1,2})\s+\d{1,2}:\d{2}$');
    begin
      if b is not null then
        d := make_date(y + case when a is not null and b[1]::int * 100 + b[2]::int < a[1]::int * 100 + a[2]::int
                                then 1 else 0 end, b[1]::int, b[2]::int);
      elsif a is not null then
        d := make_date(y, a[1]::int, a[2]::int);
      else
        d := null;
      end if;
    exception when others then
      d := null;   -- 없는 날(2/30 등)은 세지 않는다
    end;
    if d is not null and (best is null or d > best) then best := d; end if;
  end loop;
  return best;
end $f$;

comment on function br_record_last_day(uuid, uuid, date) is
  '그 기록서의 날짜 붙은 시각 칸에 적힌 마지막 날 (0223). 화면 timeDays 와 같은 셈, 없으면 null';

create or replace function trg_br_entry_sign()
returns trigger language plpgsql as $fn$
declare
  v_actor uuid := current_user_id();
  v_why   text := btrim(coalesce(new.why, ''));
  v_day   date;
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  r       record;
begin
  if tg_op = 'UPDATE' and old.sign is not null and new.sign is distinct from old.sign then
    raise exception '서명 칸의 종류는 바꿀 수 없습니다';
  end if;
  if new.sign is null then
    return new;
  end if;

  new.why := nullif(v_why, '');
  /* 비우면 시스템이 채우는 값으로 돌아간다. 묻지 않는다 */
  if new.value = '' then
    return new;
  end if;

  select pr.worker_id, pr.work_date into r
    from process_record pr where pr.id = new.process_record_id;

  if new.sign = 'date' then
    if new.value !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception '일자는 YYYY-MM-DD 로 적습니다';
    end if;
    begin
      v_day := new.value::date;
    exception when others then
      raise exception '없는 날짜입니다 (%)', new.value;
    end;
    if v_day > v_today then
      raise exception '아직 오지 않은 날입니다 (%)', new.value;
    end if;
  else
    if not exists (select 1 from app_user where full_name = new.value and is_active) then
      raise exception '작업(검사)자는 사용 중인 계정의 이름으로 고릅니다';
    end if;
  end if;

  if v_why = '' then
    if v_actor is distinct from r.worker_id then
      raise exception '기록한 작업자가 아닌 계정이 고칩니다. 사유를 적으십시오';
    end if;
    /* 작업일부터 그 기록서 시각 칸에 적힌 마지막 날까지는 화면이 채우는 «그 줄이 끝난 날» 이다 (0223) */
    if new.sign = 'date' and v_day <> r.work_date
       and not (v_day > r.work_date
                and v_day <= coalesce(br_record_last_day(new.process_record_id, new.doc_id, r.work_date),
                                      r.work_date)) then
      raise exception '작업일(%)과 다른 날입니다. 사유를 적으십시오', r.work_date;
    end if;
  end if;
  return new;
end $fn$;
