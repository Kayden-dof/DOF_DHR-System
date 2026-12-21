-- =============================================================================
-- 0228 · 계정별 화면 꾸밈 - 즐겨찾기 · 현황 배치 · 테마 (사용자 2026-12-21)
--
--   "https://maison.medqraft.app/dashboard - 디자인 참고해서 우리 프로그램에도 디자인 적용 좀 하자"
--   "디자인중 UX 요소를 가져오라는거임." → 1단계 + 현황 편집 · 할 일
--
-- Maison 처럼 사람마다 자주 여는 화면을 별로 찍어 레일 맨 위에 두고, 현황 첫 화면의 숫자 칸 ·
-- 판을 골라 차례를 바꾼다. 둘 다 **계정에 저장**한다 - 브라우저에 두면 다른 PC 에서 다시
-- 꾸며야 하고, 같은 PC 를 여럿이 쓰면 서로 덮는다 (레일 접힘 쿠키가 계정별인 것과 같은 까닭).
--
-- ── 무엇을 두는가 ─────────────────────────────────────────────────────────
--   user_ui_pref.favorites   별을 찍은 화면 주소, 찍은 차례대로 (12개까지)
--   user_ui_pref.board       현황 배치 {"stats":[...], "panels":[{"id","wide"}...]}. 비면 기본 배치
--   user_ui_pref.theme       관리 화면 테마 light · dark · system. 비면 라이트 (사용자 12-21
--                            «관리자나 대표 화면도 라이트모드 다크모드 시스템모드»)
--   user_ui_pref.theme_pad   현장 화면 테마. 비면 다크 («작업자 화면이 기본 다크 모드»)
--
-- ── 제조 기록이 아니다 ────────────────────────────────────────────────────
-- 화면을 어떻게 늘어놓는가일 뿐 무엇을 만들었는지와 상관이 없다. 감사추적을 걸면 별 하나 찍을
-- 때마다 «최근 활동» 에 줄이 서서 정작 볼 변경을 밀어낸다. 그래서 감사추적을 걸지 않고
-- 지우는 권한도 주지 않는다 (help_ask · 0214 와 같은 갈래). 계정을 지우면 같이 지운다.
--
-- ── 본인만 ────────────────────────────────────────────────────────────────
-- 행은 그 계정 것이다. 트리거가 세션 사용자와 user_id 를 견준다. 읽기 전용 세션(경영열람 ·
-- 품질책임자)도 제 화면은 꾸미므로, 쓰기는 응용이 일반 세션으로 보낸다 (내 설정과 같다).
-- =============================================================================

create table if not exists user_ui_pref (
  user_id    uuid primary key references app_user(id) on delete cascade,
  favorites  text[] not null default '{}',
  board      jsonb,
  theme      text check (theme in ('light', 'dark', 'system')),
  theme_pad  text check (theme_pad in ('light', 'dark', 'system')),
  updated_at timestamptz not null default now(),
  constraint user_ui_pref_fav_max   check (cardinality(favorites) <= 12),
  /* 낱낱이 '/' 로 시작하는 주소, 빈칸 · ? · # 없음. 줄바꿈으로 이어 붙여 한 번에 본다 */
  constraint user_ui_pref_fav_path  check (cardinality(favorites) = 0
                                           or array_to_string(favorites, E'\n') ~ '^/[^[:space:]?#]*(\n/[^[:space:]?#]*)*$'),
  constraint user_ui_pref_board_obj check (board is null or jsonb_typeof(board) = 'object'),
  constraint user_ui_pref_board_len check (board is null or length(board::text) <= 4000)
);

comment on table user_ui_pref is
  '계정별 화면 꾸밈 (0228) - 즐겨찾기 화면 · 현황 배치. 제조 기록이 아니라 감사추적을 걸지 않는다. 본인만 쓴다';
comment on column user_ui_pref.favorites is '별을 찍은 화면 주소 (찍은 차례, 12개까지)';
comment on column user_ui_pref.theme is '관리 화면 테마 (light · dark · system). 비면 라이트';
comment on column user_ui_pref.theme_pad is '현장 화면 테마 (light · dark · system). 비면 다크';
comment on column user_ui_pref.board is '현황 배치 {"stats":[숫자 칸 열쇠], "panels":[{"id","wide"}]}. 비면 기본 배치';

create or replace function trg_user_ui_pref_self()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp as $fn$
declare actor uuid;
begin
  actor := current_user_id();
  /* 이관 · 초기 구축 (소유자 권한) - 0157 과 같다 */
  if actor is null then
    new.updated_at := now();
    return new;
  end if;
  if actor <> new.user_id or (tg_op = 'UPDATE' and old.user_id <> new.user_id) then
    raise exception '화면 꾸밈(즐겨찾기 · 현황 배치 · 테마)은 본인만 바꿀 수 있습니다';
  end if;
  new.updated_at := now();
  return new;
end $fn$;

drop trigger if exists user_ui_pref_self on user_ui_pref;
create trigger user_ui_pref_self
  before insert or update on user_ui_pref
  for each row execute function trg_user_ui_pref_self();

revoke all on user_ui_pref from app_role;
grant select, insert, update on user_ui_pref to app_role;
grant select on user_ui_pref to app_readonly;
