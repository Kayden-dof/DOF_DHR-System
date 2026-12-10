-- =============================================================================
-- 0215_help_ask_db.sql - 질문창 숫자 질문은 DB 가 먼저 답한다 (사용자 2026-12-10)
--
-- «DB 먼저 확인해서 답을 하고 그다음 그 답이 아니라고 할때 AI 로 판단을 해보는 형태로»
--
-- «이번 달 몇 배치» 처럼 기간과 숫자를 물으면 앱이 DB 로 세어 바로 답한다
-- (lib/help/facts.ts). 바깥 AI 를 부르지 않으므로 하루 한도에 세지 않는다.
-- 묻는 사람이 «원하는 답이 아닙니다» 를 누르면 그때 AI 에게 다시 묻는다.
--
--   outcome 'DB'  - DB 가 답했다
--   after_db      - DB 답을 물리고 다시 물은 것. 그 답은 그날의 숫자를 문맥으로 썼으므로
--                   같은 질문의 저장된 답으로 다시 쓰지 않는다 (app/api/help/route.ts)
-- =============================================================================

alter table help_ask drop constraint if exists help_ask_outcome_check;
alter table help_ask add constraint help_ask_outcome_check check (outcome in
  ('ANSWERED', 'CACHED', 'BLOCKED', 'LIMIT', 'OFF', 'REFUSED', 'FAILED', 'DB'));

alter table help_ask add column if not exists after_db boolean not null default false;

comment on column help_ask.after_db is
  'DB 가 센 답을 «원하는 답이 아닙니다» 로 물리고 AI 에게 다시 물은 것 (0215). 저장된 답으로 다시 쓰지 않는다';
