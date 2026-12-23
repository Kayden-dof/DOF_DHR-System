-- =============================================================================
-- 0230 · 아침 알림 - 그날 처음 열 때 급한 일을 띄운다 (사용자 2026-12-23)
--
--   UI 디자인 감사 23번 «아침 알림» · 카드 «화면 안에서만»
--
-- 그날 관리 화면을 처음 열면 «오늘 조치할 일» 가운데 급한 것(지난 것 · 사흘 안)을 창으로 띄운다.
-- 한 번 본 날을 계정에 적는다 - 브라우저에 두면 다른 PC · 앱에서 같은 것이 또 뜬다.
--
--   user_ui_pref.morning       아침 알림을 받는가. 내 설정에서 끈다
--   user_ui_pref.morning_seen  마지막으로 본 날 (한국 날짜). 비면 아직 안 봄
--
-- 본인만 쓰고 감사추적을 걸지 않는 것은 0228 과 같다 (행 트리거가 이미 본다).
-- =============================================================================

alter table user_ui_pref add column if not exists morning      boolean not null default true;
alter table user_ui_pref add column if not exists morning_seen date;

comment on column user_ui_pref.morning is '아침 알림을 받는가 (0230). 기본은 받음';
comment on column user_ui_pref.morning_seen is '아침 알림을 마지막으로 본 날 - 한국 날짜 (0230)';
