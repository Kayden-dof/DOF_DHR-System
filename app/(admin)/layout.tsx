import Link from 'next/link';
import { withActor } from '@/lib/db';
import { redirect } from 'next/navigation';
import { requireUser, hasRole, idleLockOff, ROLE_LABEL } from '@/lib/session';
import { isAdmin, isWorker, isViewerOnly, isQpOnly, homePath } from '@/lib/roles';
import { canOpen, ACCESS_ROWS } from '@/lib/access';
import { cookies, headers } from 'next/headers';
import { PATH_HEADER } from '@/lib/auth-const';
import Watermark from '@/components/watermark';
import { stamp } from '@/lib/watermark';
import BackFab from '@/components/back-fab';
import MorningBrief from '@/components/morning-brief';
import DemoBanner from '@/components/demo-banner';
import FindUnit from '@/components/find-unit';
import HelpAsk from '@/components/help-ask';
import { helpLinkPaths } from '@/lib/help/links';
import { BrandMark, BrandMonogram, BrandCopyright, SystemName } from '@/components/brand-mark';
import { yearKST } from '@/lib/kst';
import IdleLock from '@/components/idle-lock';
import { lockMinutes } from '@/lib/idle-lock';
import { logout } from './actions';
import { type NavItem, ClosedTabsProvider } from './nav';
import { SECTION_TABS } from './sections';
import Clock from '@/components/clock';
import Rail from './rail';
import { RAIL_COOKIE_PREFIX } from '@/lib/rail';
import { APP_VERSION } from '@/lib/version';
import { RoleSwitch } from '@/components/role-picker';
import { Suspense } from 'react';
import PageBar from '@/components/page-bar';
import TableTools from '@/components/table-tools';
import type { FindScreen } from '@/components/find-unit';
import { normalizeFavorites } from '@/lib/ui-pref';
import ThemeSync from '@/components/theme-sync';
import { themePref } from '@/lib/theme';
import PhoneCards from '@/components/phone-cards';

/* ---------------------------------------------------------------------------
   관리 화면

   키보드와 마우스를 쓰는 사무 환경을 전제한다. 밀도를 높이고 표를 많이 쓴다.
   현장 패드용 화면은 /work 쪽이며 조작 크기가 다르다.

   셸은 DOF Design 시스템의 레일이다 (오너 결정 2026-11-07 «A»). 왼쪽 레일이
   척추이고 본문 위에는 띠를 두지 않는다 - 머리줄이 없으니 표가 밀려 내려가지
   않는다. 1024px 미만은 레일이 서랍이 된다 (./rail.tsx).
--------------------------------------------------------------------------- */

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();

  /* 시연 자료가 들어 있으면 모든 화면 맨 위에 알린다 (0049) */
  /*
   * 표식과 함께 "지금 비울 수 있는가" 도 묻는다. only_demo_data() 는 표식 이후
   * 감사추적이 조용할 때만 참이라, 이관을 한 번이라도 돌리면 닫힌다. 닫힌 문
   * 앞에 단추를 걸어 두면 누르는 사람만 헛수고한다 (2026-08-31 확인).
   */
  const watches = user.is_developer || hasRole(user, 'SYS_ADMIN');
  /*
   * 시연 표식 · 비울 수 있는가 · 밖에서 두드린 수를 한 질의로 묻는다 (최적화
   * 2026-11-25). 전에는 트랜잭션 둘에 질의 셋이었고, 머리줄은 화면마다 그린다.
   * 두드린 수는 지켜보는 사람일 때만 센다 - 아래 주석 그대로다.
   */
  /* 즐겨찾기도 같은 한 질의에 싣는다 (0228 · 사용자 2026-12-21) - 머리줄은 화면마다 그린다 */
  const head = await withActor(user.id, (db) => db.one<{
    seeded_at: string | null; gate_open: boolean | null; outside: number | null; favorites: string[] | null;
    theme: string | null;
  }>(watches
    ? `select (select seeded_at::text from demo_marker limit 1) as seeded_at,
              only_demo_data() as gate_open, access_block_alert() as outside,
              (select favorites from user_ui_pref where user_id = $1) as favorites,
              (select theme from user_ui_pref where user_id = $1) as theme`
    : `select (select seeded_at::text from demo_marker limit 1) as seeded_at,
              only_demo_data() as gate_open, null::int as outside,
              (select favorites from user_ui_pref where user_id = $1) as favorites,
              (select theme from user_ui_pref where user_id = $1) as theme`, [user.id]));
  const demo = { seededAt: head?.seeded_at ?? undefined, gateOpen: head?.gate_open ?? undefined };

  /* ---------------------------------------------------------------------------
     지정 자리 밖에서 두드린 것 (0110 · 사용자 지시 2026-09-11)

     설정 > 개요에 목록을 두었더니 **그 화면을 열어야 보였다.** 알림은 찾아가서
     보는 것이 아니라 눈에 들어오는 것이라야 한다. 그래서 머리줄에 따로 건다.

     세는 것은 **계정을 들고 두드린 것뿐이다** (0110). 익명 두드림까지 세면
     표시가 늘 켜져 있고, 늘 켜져 있는 표시는 알림이 아니라 가구다.

     묻는 사람을 좁힌다. 이 표시는 개발계정과 시스템관리자의 것이고, 다른
     사람에게는 할 일이 아니다. 질의도 그때만 돈다 - 머리줄은 화면마다
     다시 그려지므로 아무에게나 한 번씩 더 묻게 두지 않는다. 묻는 자리는 위의
     한 질의다 (watches).
  --------------------------------------------------------------------------- */
  const outside = watches ? head?.outside ?? 0 : 0;


  /*
   * 작업자 전용 계정은 현장 화면으로 보낸다. 열람자는 여기 남는다 - 볼 것이
   * 이 화면들에 있고, 쓰는 단추는 화면마다 감춘다.
   *
   * 문과 차림표는 고른 역할(seat)로 가린다 (사용자 요청 2026-11-20). 역할이 둘
   * 이상인 계정이 작업자로 들어왔으면 작업자 전용 계정과 똑같이 현장으로 간다.
   */
  const seat = user.seat;
  const viewer = isViewerOnly(seat);
  /*
   * 품질책임자도 들인다 (사용자 결정 2026-09-01). 판정하려면 지금 무엇을
   * 기준으로 돌고 있는지를 봐야 한다. 세션은 읽기 전용이다 (lib/roles.ts).
   */
  const qp = isQpOnly(seat);

  /*
   * 관리 화면 그룹 전체의 문이다.
   *
   * 여기까지 오는 역할이 아니어도 **관리자가 이 화면을 열어 주었으면 들인다**
   * (0116). 그러지 않으면 계정별 배정으로 열어 준 자리가 이 한 줄에 막혀
   * 아무 뜻이 없다.
   *
   * 경로는 미들웨어가 실어 준다 (proxy.ts).
   */
  const here = (await headers()).get(PATH_HEADER);
  const opened = here ? user.screens.get(here) === true : false;
  if (!isAdmin(seat) && !viewer && !qp && !opened) {
    /* 내 설정은 현장 쪽에도 있다 - 작업자로 앉았으면 그리로 (사용자 2026-11-25) */
    redirect(isWorker(seat) ? (here === '/me' ? '/work/me' : '/work') : '/no-role');
  }

  /*
   * 열람자 메뉴는 셋뿐이다 (사용자 지시).
   *
   * 오늘 · 이번 달 숫자와 개체 번호 찾기는 경영 현황 한 장에 다 있다. 배치를
   * 눌러 들어가는 일이 있으므로 생산을 남기고, 누가 무엇을 고쳤는지는 경영진이
   * 보는 것이 자연스러워 감사추적을 남긴다.
   *
   * 자재 · 설비 · 출하 · 조회는 운영하는 사람의 화면이다. 볼 것이 없어서가
   * 아니라, 볼 것을 넷으로 줄여야 그 넷이 눈에 들어오기 때문이다.
   */
  /*
   * 품질책임자 메뉴는 열람자와 다르다. 열람자(대표)는 숫자를 보고, 품질책임자는
   * 기준을 본다 - 어느 제품표준서 개정이 발효 중인지, 자재 구성표에 무엇이
   * 걸려 있는지, 설비 밸리데이션이 언제까지인지.
   */
  const items: NavItem[] = qp
    ? [
        { href: '/production', label: '생산' },
        /*
         * 제품표준서는 머리줄에 남긴다. 품질책임자가 매일 여는 자리라 한 칸
         * 안으로 들이면 그만큼 매번 멀어진다.
         */
        { href: '/settings/dmr', label: '제품표준서' },
        { href: '/equipment', label: '설비' },
        { href: '/material', label: '자재' },
        { href: '/trace', label: '조회' },
        /*
         * 감사추적이 있던 자리에 설정을 둔다 (사용자 지시 2026-09-01).
         *
         * 채번 규칙과 사용자가 새로 열리면서 머리줄에 자리가 없는 화면이
         * 둘 생겼다. 낱낱이 올리면 일곱 칸이 되고, 그 일곱이 서로를 가린다.
         * 감사추적 · 공급자 · 채번 규칙 · 사용자는 전부 설정 아래에 있으므로
         * 문 하나로 모은다. 하위 차림표는 이 사람이 여는 것만 낸다.
         */
        { href: '/settings', label: '설정' },
      ]
    : viewer
    ? [
        /*
         * 경영열람은 대표이사 · 본부장급이 보는 자리다 (사용자 설명 2026-09-01).
         * 결론이 모인 경영 현황과, 불만이 들어왔을 때 되짚는 조회 두 갈래면 된다.
         * 조작 화면은 넣지 않는다 - 볼 일이 없고 쓰지도 못한다.
         */
        { href: '/board', label: '경영 현황' },
        { href: '/production', label: '생산' },
        /*
         * 자재 · 출하는 재고 · 수주 탭만 연다 (사용자 결정 2026-11-27 · 경영 화면 점검). 첫 수주가
         * 어디까지 왔는지, 무엇이 남았는지를 경영이 묻는다. 칸은 여는 첫 탭으로 바로 간다.
         */
        { href: '/material', label: '자재' },
        { href: '/shipping', label: '수주 · 출하' },
        { href: '/trace', label: '조회' },
      ]
    : [
        { href: '/', label: '현황' },
        { href: '/board', label: '경영' },
        { href: '/production', label: '생산' },
        { href: '/material', label: '자재' },
        { href: '/equipment', label: '설비' },
        { href: '/shipping', label: '수주 · 출하' },
        { href: '/trace', label: '조회' },
        /*
         * 설정은 생산관리자에게도 연다 (사용자 지시 2026-09-01). 품목 · 공급자 ·
         * 제품표준서 · 감사추적이 이미 열려 있었는데 머리줄에 자리가 없어 주소를
         * 아는 사람만 갔다. 열지 못하는 항목은 하위 차림표에서 빠진다
         * (settingsNav).
         */
        { href: '/settings', label: '설정' },
      ];

  /*
   * 관리자가 닫아 둔 자리는 머리줄에서도 뺀다 (0116).
   *
   * 위 목록은 역할이 정하는 **기본 차림**이다. 계정마다 배정이 다르면 그대로
   * 걸러 낸다 - 못 여는 자리를 내놓고 눌렀을 때 막는 것보다 아예 보이지
   * 않는 편이 낫다. 문은 requireUser 가 한 번 더 지킨다 (lib/session.ts).
   */
  /*
   * 하위 탭이 있는 구역은 여는 탭이 하나라도 있으면 내고, 여는 첫 탭으로 바로 간다
   * (./sections.ts SECTION_TABS). 생산 · 자재 · 출하는 맨 앞 탭이 «개요» 라 개요가 먼저 뜬다 (2026-11-30) - 개요를 못 여는
   * 사람은 그다음 여는 탭으로 간다.
   */
  const menu = items.flatMap((n): NavItem[] => {
    const tabs = SECTION_TABS[n.href];
    if (!tabs) return canOpen(n.href, seat, user.screens) ? [n] : [];
    const first = tabs.find((t) => canOpen(t.href, seat, user.screens));
    if (!first) return [];
    return [first.href === n.href ? n : { ...n, go: first.href }];
  });

  /* 질문창 답 속 화면 링크 - 이 사람이 여는 주소만 누르게 한다 (lib/help/links.ts · 2026-12-10) */
  const helpLinks = helpLinkPaths(ACCESS_ROWS.map((r) => r.path), (p) => canOpen(p, seat, user.screens));

  /* 하위 차림표에서 뺄 탭. 권한 매트릭스의 주소 가운데 이 사람이 못 여는 것 (./nav.tsx) */
  const closedTabs = ACCESS_ROWS.map((r) => r.path).filter((p) => !canOpen(p, seat, user.screens));

  /* 로고가 데려갈 첫 화면. 경영열람은 현황(/)을 열지 않는다 (사용자 결정 2026-11-27) */
  const home = canOpen('/', seat, user.screens)
    ? { href: '/', label: '현황' }
    : { href: homePath(seat), label: items[0]?.label ?? '현황' };

  /*
   * 메뉴 화면 목록 - 통합 찾기 · 레일 메뉴 찾기 · 즐겨찾기 · 경로가 같이 쓴다 (사용자 2026-12-21).
   * 권한 표가 곧 메뉴 표다. 이 사람이 못 여는 화면은 싣지 않는다. 현장(/work)은 관리 메뉴가 아니다.
   */
  const RENAME: Record<string, { group: string; label: string }> = {
    '/': { group: '현황', label: '현황' },
    '/board': { group: '경영', label: '경영 현황' },
    '/board/cost': { group: '경영', label: '원가' },
  };
  const screens: FindScreen[] = ACCESS_ROWS
    .filter((r) => r.path !== '/work' && canOpen(r.path, seat, user.screens))
    .map((r) => ({ path: r.path, ...(RENAME[r.path] ?? { group: r.group, label: r.label }) }));
  const theme = themePref(head?.theme, 'desk');
  const favorites = normalizeFavorites(head?.favorites ?? [])
    .filter((f) => screens.some((x) => x.path === f));

  const initial = user.full_name.slice(0, 1);

  /* 레일을 접어 두었는가. 계정별로 기억한다 (./rail.tsx) */
  const railCollapsed = (await cookies()).get(RAIL_COOKIE_PREFIX + user.id)?.value === '1';
  /* 이름 아래에는 지금 앉은 역할을 적는다. 고르지 않는 계정이면 가진 역할 전부다 */
  const roleLine = seat.length
    ? seat.map((r) => ROLE_LABEL[r]).join(' · ')
    : '역할 없음';

  /*
   * 역할 바꾸기 (사용자 요청 2026-11-20). 역할이 둘 이상인 계정에만 낸다.
   * 전에 겸직 계정이 쓰던 «현장 화면» 은 이것이 대신한다 - 현장으로 가는 것이
   * 곧 작업자로 앉는 것이다.
   */
  const many = user.roles.length > 1;
  const chosen = many && seat.length === 1 ? seat[0] : undefined;
  const toField = isWorker(seat) && <Link href="/work" className="qd-text-action">현장 화면</Link>;
  const switchRole = (cls: string, mini = false) =>
    many && <RoleSwitch roles={user.roles} current={chosen} className={cls} mini={mini} />;

  /*
   * 지정 자리 밖에서 두드렸다 (사용자 지시 2026-09-11).
   *
   * 이름 동그라미에 붙이지 않고 **따로** 둔다. 계정 상태가 아니라 시스템에 지금
   * 일어난 일이다. 붉은색이 뜻을 지고 있으므로 회사 색을 따르지 않는다. 숫자를
   * 함께 적는다 - 색만으로 말하지 않는다.
   */
  const alert = outside > 0 && (
    <Link
      href="/settings"
      className="qd-tag qd-tag--sm qd-tag--red qd-tag--primary shrink-0"
      data-hangul=""
      title="로그인된 기기가 지정 자리 밖에서 열었습니다. 눌러서 확인하십시오"
    >
      <span aria-hidden className="qd-tag-dot" />
      밖에서 접속 <span className="tnum">{outside}</span>
    </Link>
  );

  return (
    <div className="flex min-h-screen flex-col bg-canvas lg:flex-row">
      {/* 키보드로 차림표를 건너 본문으로 (전수 감사 U-21). Tab 을 처음 누를 때만 보인다 */}
      <a href="#main" className="qd-skip">본문으로 건너뛰기</a>
      <ThemeSync area="desk" pref={theme} />
      <Rail
        items={menu}
        home={home}
        version={APP_VERSION}
        brand={
          <>
            <span className="qd-rail-mark"><BrandMark className="h-auto w-full text-2xl" /></span>
            <SystemName className="qd-rail-org" />
          </>
        }
        brandMini={<span className="dof-rail-monogram"><BrandMonogram className="h-auto w-full text-2xl" /></span>}
        collapsed={railCollapsed}
        who={user.id}
        screens={screens}
        favorites={favorites}
        theme={theme}
        foot={
          <>
            {/* 이름을 누르면 내 설정 (사용자 2026-11-20 · 자동 잠금 끄기) */}
            <Link href="/me" className="qd-rail-user" title="내 설정">
              {/* 개발 계정은 동그라미 자체를 물들인다. 꼬리표보다 덜 시끄럽고 더 눈에 띈다 */}
              <span aria-hidden className={`qd-avatar${user.is_developer ? ' !bg-warn-bg !text-warn' : ''}`}>
                {initial}
              </span>
              <span className="qd-rail-user-text">
                <span className="qd-rail-user-name">{user.full_name}</span>
                <span className="qd-rail-user-meta" data-hangul="">
                  {user.is_developer && <span className="text-warn">개발 · </span>}
                  {roleLine}
                </span>
              </span>
            </Link>
            <div className="flex flex-wrap items-center gap-x-3 in-[.qd-rail--collapsed]:flex-col">
              {switchRole('qd-rail-logout', true)}
              <Link href="/me" className="qd-rail-logout" aria-label="내 설정" title="내 설정">
                <span className="dof-rail-full">내 설정</span>
                <span className="dof-rail-mini" aria-hidden>⚙</span>
              </Link>
              <form action={logout}>
                {/* 접힌 레일에서는 글귀 대신 표식 하나 (원본 접힘의 로그아웃과 같다) */}
                <button type="submit" className="qd-rail-logout" aria-label="로그아웃" title="로그아웃">
                  <span className="dof-rail-full">로그아웃</span>
                  <span className="dof-rail-mini" aria-hidden>⎋</span>
                </button>
              </form>
            </div>
          </>
        }
        /*
         * 좁은 화면(1023px 이하 · 현장 패드)에서도 현장 화면으로 넘어갈 자리 (사용자 2026-11-12
         * «생산관리자겸 작업자라 작업자 화면 접근도 필요»). 넓은 화면의 본문 띠에만 있어
         * 패드에서는 겸직 계정이 현장으로 갈 길이 없었다.
         *
         * 겸직 계정은 이제 역할 바꾸기로 간다 (사용자 요청 2026-11-20). 좁은 화면에서는
         * 이름이 서랍 안에 있으므로 머리 줄에도 같은 단추를 둔다.
         */
        bar={<>
          <FindUnit screens={screens} />
          {/* 사용안내 질문창 (사용자 2026-12-10). 열람자 · 품질책임자도 쓴다 */}
          <HelpAsk links={helpLinks} />
          {toField}
          {switchRole('qd-text-action')}
          {alert}
        </>}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <DemoBanner seededAt={demo.seededAt ?? null}
                    canPurge={hasRole(user, 'SYS_ADMIN') && demo.gateOpen === true} />

        {/*
          * 머리 띠 한 줄 - 뒤로 · 경로 · 별 · 도움말 | 시각 · 찾기 · 질문 · 현장 화면 · 알림 (components/page-bar.tsx).
          * 시각 줄과 경로 줄이 따로라 표가 화면 43% 아래에서 시작했다. 한 줄로 합치고 내려도 위에 붙여 둔다
          * (사용자 2026-12-23 · 전체 UX 점검 3 · 9). 넓은 화면에만 - 좁은 화면은 레일 자리의 머리 줄이 대신 든다.
          */}
        <Suspense fallback={<>
          <div className="dhr-topbar hidden lg:block"><div className="dhr-topbar-row" /></div>
          <div className="qd-pagebar hidden lg:block"><div className="dhr-tabs" /></div>
        </>}>
          <PageBar screens={screens} favorites={favorites} who={user.id} sid={String(user.issued_at)} tools={
            <>
              <Clock withDate className="hidden text-xs text-faint xl:inline" />
              <FindUnit screens={screens} />
              <HelpAsk links={helpLinks} />
              {toField}
              {alert}
            </>
          } />
        </Suspense>
        <TableTools />

        {/* 본문 여백은 정본 3단 반응 구간 (Q-Design 4장): 데스크톱 40 · 태블릿 28 · 폰 16 */}
        <main id="main" tabIndex={-1} className="qd-main mx-auto w-full max-w-[1320px] flex-1 outline-none
                         max-lg:[--qd-main-pad-x:28px] max-md:[--qd-main-pad-x:16px]"><ClosedTabsProvider closed={closedTabs}>{children}</ClosedTabsProvider></main>

        {/* 바닥 여백은 떠 있는 뒤로가기(44px)가 바닥글을 덮지 않을 만큼. 정본 .qd-main 이 본문에 주는
            «여백 + 4.5rem» 과 같은 셈이다. 폰에서는 그 단추가 숨으므로(정본) 보통 여백 */}
        <footer className="mx-auto w-full max-w-[1320px] px-4 pb-10 pt-2 sm:pb-[calc(var(--qd-main-pad-y)+4.5rem)] md:px-7 lg:px-10 lg:pb-8">
          <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
            <span className="opacity-35"><BrandMark className="h-3.5 w-auto text-sm" /></span>
            <p className="text-xs text-faint"><BrandCopyright year={yearKST()} /></p>
          </div>
        </footer>
      </div>

      {/*
        * 자리 비움 잠금 (감사 지적 12). 여기서는 한 화면을 오래 읽는 일이 흔해
        * 현장보다 길게 준다. 워터마크(감사 04)는 캡처를 막지 못하지만 찍히면
        * 누가 언제 봤는지가 함께 남는다. 뒤로가기는 홈 화면 앱에서 브라우저
        * 뒤로가기가 없는 자리를 메운다.
        *
        * 관리자는 내 설정에서 자동 잠금을 끌 수 있다 (0153 · 사용자 2026-11-20).
        * 관리 역할을 거두면 다음 화면부터 다시 걸린다 (idleLockOff).
        * 시간은 본인이 내 설정에서 고른다. 고르지 않았으면 30분 (0157 · 사용자 2026-11-25).
        */}
      {!idleLockOff(user) && (
        <IdleLock minutes={lockMinutes('desk', user.idle_lock_desk_min)}
                  sid={String(user.issued_at)} name={user.full_name} initial={initial} />
      )}
      <Watermark text={stamp(user.full_name, user.login_code)} name={user.full_name} loginCode={user.login_code} />
      <BackFab narrow />
      {/* 그날 처음 열 때 급한 일 (0230) */}
      {canOpen('/', seat, user.screens) && <MorningBrief />}
      {/* 폰에서 표를 카드 목록으로 (components/phone-cards.tsx · 사용자 2026-12-17) */}
      <PhoneCards />
    </div>
  );
}
