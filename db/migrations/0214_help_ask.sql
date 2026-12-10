-- =============================================================================
-- 0214_help_ask.sql - 사용안내 질문창의 기록
-- 근거: 사용자 2026-12-10 «AI를 통한 질문 안내만 만드는게 좋아보이고»
--       «쓸데없는 질문에 대해서는 사전 차단 ... 제품에 대한 질문에 대해서만 API Key 를 이용»
--
-- 질문 하나에 한 줄을 남긴다. 답한 것만이 아니라 **걸러 낸 것도** 남긴다 - 무엇을
-- 묻는지, 무엇이 막혔는지를 보아야 거르는 규칙과 안내 지식을 고칠 수 있다.
--
-- 남기는 까닭은 셋이다.
--   1. 하루 한도. 바깥 AI 를 부른 횟수(ANSWERED · REFUSED · FAILED)를 사람마다 센다.
--   2. 같은 질문 다시 쓰기. 같은 화면 · 같은 역할 · 같은 안내 판에서 같은 질문이 오면
--      저장된 답을 그대로 보여 주고 바깥을 부르지 않는다 (CACHED).
--   3. 드는 돈. 토큰 수를 그대로 적는다. 셈은 나중에 한다.
--
-- 제조 기록이 아니다. 감사추적을 걸지 않고(로그인 시도 · 막힌 접속과 같은 감시 자료),
-- 고치거나 지우는 권한도 주지 않는다 - 적고 읽기만 한다.
-- =============================================================================

create table if not exists help_ask (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid        not null references app_user(id),
  asked_at     timestamptz not null default now(),
  -- 한국 날짜. 하루 한도를 이 날로 끊는다 (UTC 로 끊으면 오전 9시 전이 전날로 간다)
  day          date        not null default (timezone('Asia/Seoul', now()))::date,
  path         text,                 -- 물을 때 보던 화면 주소
  seat         text,                 -- 그때 앉은 역할 (쉼표로)
  question     text        not null, -- 적은 그대로 (500자까지 받는다)
  q_norm       text        not null, -- 빈칸 · 문장부호를 걷어 낸 것. 같은 질문을 알아보는 열쇠
  outcome      text        not null check (outcome in
                 ('ANSWERED', 'CACHED', 'BLOCKED', 'LIMIT', 'OFF', 'REFUSED', 'FAILED')),
  block_code   text,                 -- 걸렀으면 그 까닭 (lib/help/gate.ts)
  answer       text,
  guide_ver    text,                 -- 답할 때 쓴 안내 지식의 판. 판이 바뀌면 저장된 답을 다시 쓰지 않는다
  model        text,
  stop_reason  text,
  in_tokens    int,
  out_tokens   int,
  cache_read   int,
  cache_write  int,
  ms           int                   -- 묻고 답이 끝날 때까지
);

create index if not exists help_ask_user_day on help_ask (user_id, day);
create index if not exists help_ask_day       on help_ask (day);
create index if not exists help_ask_reuse     on help_ask (q_norm, path, seat, guide_ver)
  where outcome = 'ANSWERED';

comment on table help_ask is
  '사용안내 질문창 기록 (0214). 걸러 낸 질문 · 저장된 답 다시 쓰기 · 바깥 AI 호출 · 토큰 수. 감시 자료이며 제조 기록이 아니다';

revoke all on help_ask from app_role;
grant select, insert on help_ask to app_role;
