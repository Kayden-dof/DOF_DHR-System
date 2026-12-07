-- =============================================================================
-- 0209_br_form_written_lock.sql · 기록이 적힌 기록서 양식은 그 자리에서 바꾸지 못한다
--
-- 연결 감사 2026-12-03 2-2 «정할 것» · 사용자 2026-12-07 «순차적으로 전부 다 진행해줘».
--
-- ── 왜 ──────────────────────────────────────────────────────────────────────
-- 기록서 칸은 양식(mfg_doc.form) 안의 자리(p · t · r · c)로 정해지고, 현장이 적은 값
-- (br_entry · solution_br_entry · br_time_equipment)은 그 문서 줄(doc_id)과 자리를 가리킨다.
-- 적힌 뒤에 그 문서의 모양을 바꾸면 지난 일차를 다시 그릴 때 값이 다른 칸 아래 찍히거나 빠진다 -
-- 자료 식별자는 같은 채로. 판 묶음(device_master_id)을 옮겨도 그 일차의 양식이 범위
-- (br_form_in_scope)에서 빠진다. 지금까지는 적재 스크립트(load-br-forms --allow-written 없이)만
-- 건너뛰었고 DB 는 막지 않았다.
--
-- ── 무엇을 막는가 ──────────────────────────────────────────────────────────
-- «적혔다» = 그 문서 줄을 가리키는 br_entry · solution_br_entry · br_time_equipment 가 한 줄이라도
-- 있다 (적재 스크립트가 보던 br_entry 에 원액 로트 기록 · 시각 줄 설비를 더했다 - 셋 다 칸 자리를 가리킨다).
-- 그런 줄에서 모양 · 판 묶음 · 정체(제품 · 문서번호 · 개정 · 종류 · 공정)를 바꾸면 거절한다.
-- 고친 양식은 새 개정(새 mfg_doc 줄)으로 올린다 - 기록 화면은 이미 doc_id 로 양식을 고르므로
-- 새 줄을 세우는 데 화면 고침이 따르지 않는다.
--
-- 막지 않는 것: 현행 표시(is_current) · 제목 · 비고 · 장수 · 발행일 같은 문서 대장 칸. 새 개정을 올리면
-- 옛 판의 is_current 를 내려야 한다. 지우기는 이미 S03(_no_delete)이 막는다.
--
-- 예외 길은 두지 않는다. 적재 스크립트의 --allow-written 도 이제 이 규칙을 넘지 못한다 - 글자 오기 하나도
-- 칸 자리가 같은지는 사람이 눈으로 보장할 뿐이고, 감사에서 증명할 길이 없다. 새 개정으로 올린다.
-- =============================================================================

create or replace function br_form_written(p_doc uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp as $$
  select exists (select 1 from br_entry where doc_id = p_doc)
      or exists (select 1 from solution_br_entry where doc_id = p_doc)
      or exists (select 1 from br_time_equipment where doc_id = p_doc);
$$;

comment on function br_form_written(uuid) is
  '이 문서 줄(기록서 양식)을 가리키는 현장 기록이 있는가 - 있으면 모양 · 판 묶음 · 정체를 바꾸지 못한다 (0209)';

create or replace function trg_mfg_doc_written_lock()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp as $$
begin
  if (new.form             is distinct from old.form
   or new.device_master_id is distinct from old.device_master_id
   or new.product_code     is distinct from old.product_code
   or new.doc_no           is distinct from old.doc_no
   or new.revision         is distinct from old.revision
   or new.kind             is distinct from old.kind
   or new.op_code          is distinct from old.op_code)
   and br_form_written(old.id) then
    raise exception '기록이 적힌 기록서 양식(% %)은 고칠 수 없습니다. 고친 양식은 새 개정으로 올리십시오', old.doc_no, old.revision
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists mfg_doc_written_lock on mfg_doc;
create trigger mfg_doc_written_lock before update on mfg_doc
  for each row execute function trg_mfg_doc_written_lock();
