import Link from 'next/link';
import { withActor } from '@/lib/db';
import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { OUTSIDE_HEADER } from '@/lib/auth-const';
import { requireUser, idleLockOff } from '@/lib/session';
import { homePath, isAdmin, isWorker } from '@/lib/roles';
import { BrandMark } from '@/components/brand-mark';
import { BrandCopyright, SystemName } from '@/components/brand-mark';
import { yearKST } from '@/lib/kst';
import Watermark from '@/components/watermark';
import { stamp } from '@/lib/watermark';
import BackFab from '@/components/back-fab';
import HelpAsk from '@/components/help-ask';
import { helpLinkPaths } from '@/lib/help/links';
import { ACCESS_ROWS, canOpen } from '@/lib/access';
import DemoBanner from '@/components/demo-banner';
import { logout } from './actions';
import IdleLock from '@/components/idle-lock';
import { lockMinutes } from '@/lib/idle-lock';
import Clock from '@/components/clock';
import { RoleSwitch } from '@/components/role-picker';
import ThemeSync from '@/components/theme-sync';
import { themePref } from '@/lib/theme';
import PhoneCards from '@/components/phone-cards';
import WorkMenu from './work-menu';

/* ---------------------------------------------------------------------------
   현장 화면

   장갑 낀 손으로 패드를 쓴다. 전제가 관리 화면과 다르다.

     · 키보드를 쓰지 않는다. 숫자는 패드, 선택은 큰 타일, 사유는 미리 정한 문구
     · 최소 조작 크기 56px (.touch가 --tap을 올린다)
     · 한 화면에 한 가지 일만 둔다. 목록과 입력을 겹치지 않는다
     · 되돌릴 수 없는 조작(마감·인쇄) 앞에는 확인 단계를 둔다

   자유 입력이 꼭 필요한 곳은 관리 화면으로 넘긴다.

   상단에 오늘 날짜와 이름을 크게 둔다. 현장 패드는 여러 사람이 번갈아 쓰므로
   지금 누구로 들어와 있는지가 한눈에 보여야 한다. 남의 계정으로 기록이 남으면
   되돌릴 방법이 없다.
--------------------------------------------------------------------------- */

export default async function WorkLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();

  /* 시연 자료가 들어 있으면 모든 화면 맨 위에 알린다 (0049) */
  /* 현장 화면 테마도 같은 왕복에 (0228 · 비면 다크) */
  const headRow = await withActor(user.id, (db) => db.one<{ seeded_at: string | null; theme_pad: string | null }>(
    `select (select seeded_at::text from demo_marker limit 1) as seeded_at,
            (select theme_pad from user_ui_pref where user_id = $1) as theme_pad`, [user.id]));
  const demo = headRow?.seeded_at ?? null;
  const theme = themePref(headRow?.theme_pad, 'pad');


  /*
   * 문은 고른 역할(seat)로 가린다 (사용자 요청 2026-11-20). 역할이 하나인
   * 계정은 seat 가 곧 가진 역할이라 전과 같다.
   */
  const seat = user.seat;
  /* 품질책임자 · 경영열람은 현장 화면이 없다. «역할 없음» 이 아니라 그 역할의 첫 화면으로 보낸다
     (경영열람 → 경영 현황, 품질책임자 → 생산). 역할이 정말 없을 때만 «역할 없음» (12-10) */
  if (!isWorker(seat) && !isAdmin(seat)) redirect(homePath(seat));
  /*
   * 앱을 켜서 들어온 관리자는 제 첫 화면으로 (사용자 2026-12-22 · lib/app-start.ts). 이미 깔린 앱은
   * /work 를 시작 주소로 들고 있다. 화면 안에서 «현장 화면» 을 눌러 온 것과 새로 고침은 그대로 둔다.
   */
  if (isAdmin(seat) && (await headers()).get(OUTSIDE_HEADER) === '1') redirect(homePath(seat));

  /* 질문창 답 속 화면 링크 - 이 사람이 여는 주소만 누르게 한다 (lib/help/links.ts · 2026-12-10) */
  const helpLinks = helpLinkPaths(ACCESS_ROWS.map((r) => r.path), (p) => canOpen(p, seat, user.screens));

  /* 역할이 둘 이상이면 이름 옆에 역할 바꾸기를 둔다. 관리 화면으로 가는 길도 이것이다 */
  const many = user.roles.length > 1;
  const chosen = many && seat.length === 1 ? seat[0] : undefined;

  return (
    <div className="touch flex min-h-screen flex-col bg-canvas">
      <a href="#main" className="qd-skip">본문으로 건너뛰기</a>
      <ThemeSync area="pad" pref={theme} />
      {/*
        * 현장 화면에서는 알리기만 한다. 비우는 일은 사무 화면에서 한다 -
        * 장갑 낀 손이 오가는 자리에 되돌릴 수 없는 단추를 두지 않는다.
        */}
      <DemoBanner seededAt={demo ?? null} canPurge={false} />

      <header className="band-solid sticky top-0 z-20">
        <div className="relative mx-auto flex max-w-[1240px] items-center gap-x-3 px-4 py-2 sm:gap-x-4 sm:px-5 sm:py-3 lg:flex-wrap lg:gap-y-3">
          <Link href="/work" className="flex h-12 shrink-0 items-center gap-2.5 sm:h-14 sm:gap-3" aria-label="배치 목록으로">
            {/* 어두운 바탕용 그림은 여백이 더 넓어 상자를 더 크게 잡는다 */}
            <BrandMark className="h-7 w-auto text-base sm:h-9 sm:text-lg" />
            <span className="hidden h-5 w-px bg-line-strong sm:block" aria-hidden />
            <SystemName className="display hidden text-lg leading-none text-ink sm:inline" />
            <span className="chip bg-surface text-ink">현장</span>
          </Link>

          {/*
            * 날짜와 시각. 공정을 시작하고 끝낼 때 이 값을 종이에 적으므로
            * 화면이 말하는 시각과 기록에 남는 시각이 같아야 한다
            * (components/clock.tsx).
            */}
          <Clock withDate className="hidden text-sm text-muted sm:inline" />

          {/*
            * 폰(앱)에서는 머리 줄이 화면 밖으로 넘쳤다 (사용자 2026-12-17 «앱화면 최적화»).
            * 폰은 로고 · 이름 · «메뉴» 한 줄이고, 단추들은 메뉴 아래로 접힌다 (./work-menu.tsx).
            * 패드(1024px 미만)도 메뉴로 접는다 - 세로로 쥐면 단추가 넘쳐 머리 줄이 두 줄이었다.
            * 넓은 화면(lg 이상)만 전처럼 한 줄에 단추가 다 놓인다.
            */}
          <div className="ml-auto flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden
              className="hidden h-11 w-11 place-items-center rounded-full border border-line-strong bg-surface text-base font-semibold text-ink sm:grid"
            >
              {user.full_name.slice(0, 1)}
            </span>
            <div className="min-w-0 text-right leading-tight sm:text-left">
              <div className="truncate text-base font-semibold text-ink">{user.full_name}</div>
              <div className="text-xs text-muted">
                {isAdmin(seat) ? '관리자' : '작업자'}
              </div>
            </div>
          </div>

          <WorkMenu>
            {many && <RoleSwitch roles={user.roles} current={chosen} className="btn-ghost" />}
            {isAdmin(seat) && (
              <Link href="/"
                    className="btn-ghost">
                관리 화면
              </Link>
            )}
            {/* 비밀번호 · 잠금 시간 (사용자 2026-11-25 «내 계정 설정은 어디있어..?») */}
            {/* 사용안내 질문창 (사용자 2026-12-10 «현장 작업자랑 관리자 둘 다») */}
            <HelpAsk links={helpLinks} />
            <Link href="/work/me" className="btn-ghost">
              내 설정
            </Link>
            <form action={logout} className="contents">
              <button type="submit"
                      className="btn-ghost">
                로그아웃
              </button>
            </form>
          </WorkMenu>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1240px] flex-1 px-4 py-5 outline-none sm:px-5 sm:py-6">{children}</main>

      {/*
        * 자리 비움 잠금. 로그아웃이 아니라 화면만 덮는다. 세션은 8시간 그대로다.
        * 시간은 공정 대기 시간을 보고 정해야 한다. 초임계 가공처럼 오래 도는
        * 공정이 있으면 더 길어야 한다.
        *
        * 관리자로 앉아 자동 잠금을 끈 계정만 빠진다 (0153). 작업자로 앉은 세션은
        * 늘 잠근다 (idleLockOff).
        *
        * 시간은 본인이 내 설정에서 고른다 (0157). 고르지 않았으면 20분, 길어도 30분 -
        * 여러 사람이 번갈아 쓰는 패드다 (lib/idle-lock.ts).
        */}
      {!idleLockOff(user) && (
        <IdleLock minutes={lockMinutes('pad', user.idle_lock_pad_min)}
                  sid={String(user.issued_at)} name={user.full_name} initial={user.full_name.slice(0, 1)} />
      )}

      <footer className="mx-auto w-full max-w-[1240px] px-5 pb-8 pt-4">
        <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
          <span className="opacity-30">
            <BrandMark className="h-3.5 w-auto text-sm" />
          </span>
          <p className="text-xs text-faint">
            <BrandCopyright year={yearKST()} />
          </p>
        </div>
      </footer>

      {/* 감사 04. 현장 패드는 여러 사람이 번갈아 쓴다. 바탕이 어두우니 밝게 깐다 */}
      <Watermark text={stamp(user.full_name, user.login_code)} name={user.full_name} loginCode={user.login_code} />

      {/*
        * 홈 화면에서 전체 화면으로 띄우면 브라우저 뒤로가기가 없다.
        * 첫 화면에서는 스스로 숨는다 (components/back-fab.tsx).
        */}
      <BackFab />
      <PhoneCards />
    </div>
  );
}
