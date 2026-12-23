import Link from 'next/link';
import type { SessionUser } from '@/lib/session';
import { isAdmin, isWorker, ROLE_LABEL } from '@/lib/roles';
import { withActor } from '@/lib/db';
import { canOpen } from '@/lib/access';
import { Panel } from '@/components/ui';
import { IdleLockForm, LockMinutesForm, MorningForm } from './my-settings-forms';
import { InstallApp } from './install-app';
import ThemeToggle from './theme-toggle';
import { themePref } from '@/lib/theme';

/* ---------------------------------------------------------------------------
   내 설정 본문 (사용자 2026-11-20 · 2026-11-25)

   이 계정 하나에만 걸리는 것을 둔다. 관리 화면(/me)과 현장 화면(/work/me)이 같이
   그린다 - 두 곳의 레이아웃이 각자 자동 잠금을 붙이므로, 이 화면도 잠금 아래에 있다.
   잠긴 화면에서 주소만 바꿔 잠금을 끄는 길이 없게 하려는 것이다.

   자동 잠금
     관리 화면 시간   관리 화면을 쓰는 역할이 있으면 (작업자 하나뿐인 계정은 그 화면에 못 들어간다)
     현장 화면 시간   작업자 역할이 있으면
     끄기 (0153)      관리자로 앉은 세션에만. 작업자 · 열람자 · 품질책임자는 늘 잠긴다
--------------------------------------------------------------------------- */
/** 설정 줄 - 왼쪽 이름, 오른쪽 값 · 조작 (사용자 2026-12-21 «화면 디자인 좀» · Apple 설정 목록 꼴) */
function Row({ name, children }: { name: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="dhr-set-row">
      <div className="dhr-set-name">{name}</div>
      <div className="dhr-set-ctl">{children}</div>
    </div>
  );
}

export async function MySettings({ user, pad = false }: {
  user: SessionUser;
  /** 현장 화면(/work/me) - 장갑 낀 손이라 테마 단추를 크게 */
  pad?: boolean;
}) {
  const row = await withActor(user.id, (db) =>
    db.one<{ off: boolean; desk: number | null; pad: number | null;
             theme: string | null; theme_pad: string | null; morning: boolean }>(
      `select u.idle_lock_off as off, u.idle_lock_desk_min as desk, u.idle_lock_pad_min as pad,
              p.theme, p.theme_pad, coalesce(p.morning, true) as morning
         from app_user u left join user_ui_pref p on p.user_id = u.id
        where u.id = $1`, [user.id]));

  const admin = isAdmin(user.seat);
  const worker = isWorker(user.roles);
  const desk = user.roles.some((r) => r !== 'WORKER');
  /* 관리자로 앉아 끈 동안 관리 화면 시간은 쓰이지 않는다. 현장은 작업자로 앉으면 여전히 잠근다 */
  const off = admin && row?.off === true;

  const roleLine = user.roles.length
    ? user.roles.map((r) => ROLE_LABEL[r]).join(' · ')
    : '역할 없음';

  /*
   * 판마다 같은 줄 꼴이다 (사용자 2026-12-21). 전에는 판마다 짜임이 달라 - 계정은 세 칸, 잠금은
   * 좌우 두 칸, 테마는 크기가 다른 단추 둘 - 칸 폭 · 높이가 줄마다 어긋났다. 이제 이름은 왼쪽,
   * 값과 조작은 오른쪽 같은 폭 칸에 선다. 본문은 880px 까지만 - 넓은 화면에서 이름과 칸이 멀어지지 않게.
   */
  return (
    <div className="dhr-set max-w-[880px] space-y-6">
      <Panel title="계정">
        <Row name="이름">{user.full_name}</Row>
        <Row name="사번"><span className="font-mono">{user.login_code}</span></Row>
        <Row name="역할">{roleLine}</Row>
        <Row name="비밀번호">
          <Link href="/password" className="btn-ghost">비밀번호 바꾸기</Link>
        </Row>
      </Panel>

      {(desk || worker) && (
        <Panel title="자동 잠금"
               info="자리를 비우면 화면을 덮습니다. 비밀번호를 누르면 하던 자리로 돌아갑니다.">
          {desk && <LockMinutesForm place="desk" value={row?.desk ?? null} unused={off} />}
          {worker && <LockMinutesForm place="pad" value={row?.pad ?? null} />}
          {admin && <IdleLockForm off={row?.off === true} worker={worker} />}
        </Panel>
      )}

      {/* 아침 알림 (0230 · 사용자 2026-12-23). 현황을 여는 자리에만 뜨므로 거기서만 끈다 */}
      {!pad && canOpen('/', user.seat, user.screens) && (
        <Panel title="아침 알림">
          <MorningForm on={row?.morning !== false} />
        </Panel>
      )}

      {/* 화면 테마 (사용자 2026-12-21). 관리 화면 · 현장 화면 따로 - 비면 관리 라이트, 현장 다크 */}
      {(desk || worker) && (
        <Panel title="화면 테마"
               info="시스템을 고르면 컴퓨터 · 패드의 밝기 설정을 따릅니다. 인쇄 화면은 늘 밝은 종이색입니다.">
          {desk && (
            <Row name="관리 화면">
              <ThemeToggle area="desk" pref={themePref(row?.theme, 'desk')} compact big={pad} />
            </Row>
          )}
          {worker && (
            <Row name="현장 화면">
              <ThemeToggle area="pad" pref={themePref(row?.theme_pad, 'pad')} compact big={pad} />
            </Row>
          )}
        </Panel>
      )}

      {/* 기기에 걸리는 것이라 계정과 상관없지만, 패드를 처음 맞출 때 찾는 자리가 여기다 */}
      <Panel title="앱으로 설치"
             info="홈 화면이나 시작 메뉴의 아이콘으로 바로 열고, 주소창 없이 화면을 넓게 씁니다">
        <Row name="이 기기"><InstallApp bare /></Row>
      </Panel>
    </div>
  );
}
