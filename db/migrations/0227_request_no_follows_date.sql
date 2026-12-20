/* ===========================================================================
   0227 · 요청 번호가 접수일을 따라간다
   (사용자 2026-12-21 «이거 내가 21일로 수정했는데, SR-261221-01로 변경이 안돼는데 날짜에 따라 바뀌는게 아닌가?»)

   0201 은 번호를 등록 때 한 번 붙이고 다시는 바꾸지 않았다. 그래서 접수일을 12-22 → 12-21 로 고쳐도
   SR-261222-01 이 남아, 번호의 날짜와 접수일이 어긋났다. 지시번호 · 배치번호를 날짜에 맞춘 것(12-17)과
   같이, 열린 요청은 접수일이 번호의 날짜와 다르면 그 날짜의 다음 차례로 새 번호를 받는다.

   ── 규칙 ───────────────────────────────────────────────────────────────────
     · 번호를 직접 고치는 것은 여전히 거부한다 («요청 번호는 바꿀 수 없습니다»).
     · 닫힌 요청은 여전히 고칠 수 없다 - 끝난 요청의 번호는 그대로다.
     · 열린 요청을 고칠 때(상태를 바꾸는 저장은 빼고), 번호가 SR-YYMMDD-nn 꼴이고 그 YYMMDD 가 접수일과
       다르면 next_request_no(접수일) 로 바꾼다. 접수일을 고칠 때뿐 아니라, 이미 날짜만 고쳐 둔 요청도
       한 번 더 저장하면 맞춰진다.
     · 옛 번호는 audit_log(0201 trg_audit) 의 old_value 에 남는다. 비운 옛 차례는 다시 쓰지 않는다
       (next_request_no 는 남은 번호의 최댓값 + 1 이라, 마지막 차례가 빠지면 그 차례가 다시 나올 수 있다 -
       같은 날 다른 요청과 겹치지 않으므로 unique 는 지켜진다).
=========================================================================== */

create or replace function trg_request_ledger_rules()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
begin
  if tg_op = 'INSERT' then
    if new.request_no is null or btrim(new.request_no) = '' then
      new.request_no := next_request_no(new.received_on);
    end if;
    return new;
  end if;

  if new.request_no is distinct from old.request_no then
    raise exception '요청 번호는 바꿀 수 없습니다 (%)', old.request_no;
  end if;
  if old.status <> 'OPEN' then
    raise exception '닫힌 요청은 고칠 수 없습니다 (%)', old.request_no;
  end if;
  if new.status is distinct from old.status then
    if new.status = 'CANCELLED' and btrim(coalesce(new.closed_reason, '')) = '' then
      raise exception '요청을 취소하는 사유를 적으십시오';
    end if;
    new.closed_by := current_user_id();
    new.closed_at := now();
    return new;
  end if;

  /* 0227 - 번호의 날짜가 접수일과 다르면 접수일의 다음 차례로 */
  if old.request_no ~ '^SR-[0-9]{6}-[0-9]+$'
     and substring(old.request_no from 4 for 6) <> to_char(new.received_on, 'YYMMDD') then
    new.request_no := next_request_no(new.received_on);
  end if;
  return new;
end $fn$;
