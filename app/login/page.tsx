import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/session';
import { withActor } from '@/lib/db';
import { BrandMark, BrandCopyright } from '@/components/brand-mark';
import { getBrand } from '@/lib/brand';
import { yearKST } from '@/lib/kst';
import { APP_VERSION } from '@/lib/version';
import LoginForm from './login-form';
import { RolePickerLogin } from '@/components/role-picker';

export const dynamic = 'force-dynamic';

/* ---------------------------------------------------------------------------
   로그인

   두 조작 모드가 여기서 갈린다. 관리자면 관리 화면, 작업자면 현장 화면으로
   넘어간다. 그래서 이 화면은 두 쓰임새를 동시에 견뎌야 한다.

     넓은 화면  왼쪽에 로고 면, 오른쪽에 입력
     패드       왼쪽 면을 접고 입력만 남긴다. 세로로 길어도 패드가 잘리지 않는다

   왼쪽 면에는 로고만 둔다. 회사 소개나 숫자를 늘어놓지 않는다. 매일 아침
   같은 사람이 같은 화면을 보고 번호를 누르는 자리이므로, 읽을 것이 있으면
   한 번 읽고 그다음부터는 거슬리기만 한다.

   장갑을 낀 손이 누르는 화면이므로 입력은 항상 화면 아래쪽 절반에 온다.
--------------------------------------------------------------------------- */

export default async function LoginPage() {
  /*
   * 들어와 있는 사람은 첫 화면으로 보낸다. 다만 역할을 아직 고르지 않았으면
   * 여기서 고르는 창을 띄운다 (사용자 요청 2026-11-20) - 로그인 직후에도,
   * 고르기 전에 다른 주소를 쳐서 돌려보내졌을 때도 같은 자리다.
   */
  const me = await currentUser();
  if (me && (!me.pick || me.must_change_pin)) redirect('/');

  const brand = await getBrand();

  // 비밀번호를 잊었을 때 누구에게 말해야 하는지. 초기화는 시스템관리자나 개발 계정이 한다 (0098).
  // 이름은 개발 계정만 보인다 - 화면 문장이 «시스템관리자나 …» 로 나머지를 말한다.
  let owners: string[] = [];
  try {
    owners = await withActor(null, (db) =>
      db.rows<{ full_name: string }>(
        `select full_name from app_user
          where is_developer and is_active and can_login order by full_name`),
    ).then((rows) => rows.map((r) => r.full_name));
  } catch {
    // DB가 아직 없거나 붙지 않는 상태에서도 로그인 화면은 떠야 한다
  }

  return (
    <main className="grid min-h-screen lg:grid-cols-[1.1fr_minmax(29rem,0.9fr)]">
      {/* 로고 면. 좁은 화면에서는 접힌다 */}
      {/*
        * justify-between 을 쓰지 않는다. 그러면 로고 자리가 아래에 무엇이
        * 있느냐에 딸려 다닌다 - 슬로건을 비웠더니 로고가 바닥으로 내려갔다
        * (사용자 지적 2026-09-01). 로고는 남는 자리 한가운데 두고, 슬로건 줄은
        * 글이 없어도 자리를 지킨다.
        */}
      <section data-face="dark" className="band-dark relative hidden flex-col overflow-hidden p-14 lg:flex">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(130% 100% at 50% 42%, transparent 36%, rgb(8 6 18 / .5) 100%)',
          }}
        />

        <span aria-hidden className="relative h-px w-16 bg-white/25" />

        {/*
          * 어두운 면에도 로고를 낸다 (사용자 요청 2026-09-01).
          *
          * 전에는 이름을 글자로 냈다. 로고 한 장으로 밝은 바탕과 어두운 바탕을
          * 둘 다 감당할 수 없다는 이유였는데, 어두운 자리에서는 로고 뒤에 밝은
          * 판을 깔기로 하면서 그 이유가 없어졌다 (components/brand-mark.tsx).
          *
          * 로고가 없는 제조소에서는 BrandMark 가 이름을 흰 글자로 낸다. 여기서
          * 갈래를 따로 쓰지 않는다 - 두 곳에서 정하면 갈라진다 (§10).
          */}
        <div className="relative flex flex-1 items-center">
          {/*
            * 여기서는 높이가 아니라 폭으로 잡는다. 로고마다 가로세로 비가
            * 달라, 높이를 맞추면 납작한 로고는 이 넓은 면에서 작아 보인다.
            *
            * 면 너비를 따라가되 위아래로 못을 박는다. 창을 좁히면 면도 좁아지는데
            * 로고가 고정 폭이면 여백을 먹고 넘친다.
            *
            * 글자로 떨어질 때는 폭이 먹지 않으므로(inline) 글자 크기가 잡는다.
            */}
          <BrandMark className="w-[clamp(18rem,30vw,26rem)] text-[3.5rem]" dark />
        </div>

        {/*
          * 회사 슬로건도 설정에서 온다 (0073). 전에는 DOF 문구가 박혀
          * 있어, 다른 제조소가 받으면 자기 로고 아래에 남의 회사 설명이 붙었다.
          * 적어 두지 않은 제조소에서는 아무것도 나오지 않는다 - 지어내지 않는다.
          */}
        {/*
          * 비어 있어도 줄을 그린다. 없애면 로고가 그만큼 내려앉는다. 높이는
          * 글자 크기와 줄 간격에서 그대로 셈한다.
          */}
        <p className="relative min-h-[calc(1.5*0.6875rem)] text-xs
                      font-medium tracking-[0.18em] text-on-dark-mute">
          {brand.companyTagline}
        </p>
      </section>

      {/* 입력 면 */}
      {/*
        * 오른쪽 면 (2026-09-11).
        *
        * 왼쪽 어두운 면에만 빛을 줬더니 두 면이 따로 놀았다. 여기에도 같은
        * 각도로 아주 옅은 빛을 넣어 한 장의 화면으로 읽히게 한다. 중립색이라
        * 브랜드 색을 흐리지 않는다.
        */}
      <section className="relative flex flex-col items-center px-5 py-9"
               style={{
                 background:
                   'radial-gradient(120% 60% at 50% 0%, #FFFFFF 0%, transparent 68%), var(--color-canvas)',
               }}>
        <div aria-hidden className="brand-rule absolute inset-x-0 top-0 lg:hidden" />

        <div className="flex w-full max-w-[25rem] flex-1 flex-col justify-center">
          {/*
            * 가운데로 모은다 (사용자 지시 2026-09-01). 제목 · 한 줄 설명 ·
            * 입력 · 단추가 한 축에 서야 눈이 한 번만 움직인다.
            */}
          {/*
            * 좁은 화면에서는 여기가 브랜드 자리다. 왼쪽 면이 접혀 로고가 여기
            * 하나뿐이므로 작게 두면 회사가 보이지 않는다.
            *
            * 여기서도 높이가 아니라 폭으로 잡는다 - 로고마다 가로세로 비가
            * 다르다. 입력 칸 너비(25rem)의 절반쯤이 눈에 맞는다.
            */}
          <div className="mb-8 flex justify-center lg:hidden">
            {/*
              * 올라온 PNG 는 둘레에 투명 여백을 두른다. 상자 폭의 절반쯤만
              * 실제 그림이라, 눈에 맞추려면 상자를 그만큼 크게 잡아야 한다.
              */}
            <BrandMark className="w-[min(15rem,72%)] text-2xl" />
          </div>

          {/*
            * 줄임말을 풀어 쓴다. 줄임말은 아는 사람에게만 이름이다. 이 화면은
            * 회사 밖 사람도 보고, 새로 온 사람도 첫날 본다.
            *
            * 이름은 설정에서 온다 (0071). 다른 제조소가 받아 자기 이름을 넣어도
            * 옆에 남의 제품 이름이 남아 있으면 안 된다.
            */}
          {brand.systemNameLong && (
            <h1 className="display display-lg text-center text-2xl leading-[1.35] text-ink">
              {brand.systemNameLong}
            </h1>
          )}

          {brand.systemTagline && (
            <p className="mt-2.5 text-center text-sm font-medium tracking-tight text-muted">
              {brand.systemTagline}
            </p>
          )}

          {/*
            * 제목과 입력 사이를 가르는 자리. 회색 선 하나이던 것을 강조색
            * 조각으로 바꾼다 - 이 화면에서 회사 색이 나타나는 자리가 왼쪽
            * 면과 단추뿐이었고, 좁은 화면에서는 왼쪽 면이 접혀 사라진다.
            */}
          <div aria-hidden className="mx-auto mt-5 h-[3px] w-12 rounded-full"
               style={{
                 background:
                   'linear-gradient(90deg, var(--color-brand), var(--color-brand-mid))',
               }} />

          {/*
            * 고르는 창이 떠 있는 동안에는 입력판을 그리지 않는다. 입력판은 창 전체의
            * 숫자 · Enter 키를 듣고 있어, 뒤에 남겨 두면 고르는 사이 로그인이 한 번 더 나간다.
            */}
          {me?.pick
            ? <RolePickerLogin name={me.full_name} roles={me.roles} />
            : <LoginForm owners={owners} />}
        </div>

        <footer className="mt-10 w-full max-w-[25rem] border-t border-line pt-4 text-center text-xs leading-relaxed text-faint">
          {/*
            * 만든 사람을 남긴다 (사용자 지시). 로그인 화면은 이 시스템에서
            * 누구나 매일 보는 유일한 화면이다.
            *
            * 판도 함께 적는다. 종이에 적힌 기록이 어느 판에서 나왔는지 되짚는
            * 첫 자리이고, §8.0 의 IQ 가 묻는 것이기도 하다.
            */}
          <p>Design &amp; Engineering &nbsp;Byunghwi Kim, Technology Advancement Team</p>
          <p className="mt-1">
            DHR v{APP_VERSION} &middot; <BrandCopyright year={yearKST()} />
          </p>
        </footer>
      </section>
    </main>
  );
}
