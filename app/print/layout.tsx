import { requireUser } from '@/lib/session';
import BackFab from '@/components/back-fab';
import ThemeSync from '@/components/theme-sync';

/* ---------------------------------------------------------------------------
   인쇄 화면

   종이가 정본이다 (§1). 화면은 종이의 미리보기일 뿐이고, 인쇄하면 화면 장식이
   전부 사라지고 자료만 남는다.

   모든 인쇄물에 공통으로 들어가는 것 (§7)
     인쇄 일시 · 인쇄자 · 인쇄 회차 · 자료 식별자(data_hash) · 쪽 번호
--------------------------------------------------------------------------- */

export default async function PrintLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();

  /* ---------------------------------------------------------------------
     문은 양식 화면마다 선다 (2026-09-08)

     전에는 여기서 읽기 전용 세션을 통째로 막았다. 이 시스템에서 인쇄는 보기가
     아니라 쓰기라, 화면을 여는 것만으로 record_print 행이 생기고 제조기록서면
     그 묶음이 잠기기 때문이다 (S04 · 4차 감사 B3). 그것은 지금도 맞다.

     막을 것과 열 것이 갈라졌다 - **발행은 여전히 막고, 이미 나간 회차를 다시
     보는 열람은 연다.** 그런데 이 자리는 주소의 물음표 뒤를 못 본다. Next 의
     레이아웃에는 searchParams 가 오지 않으므로 여기서는 둘을 가릴 수 없다.

     그래서 문을 양식 화면으로 내렸다 (lib/print.ts 의 printGate). 여기는
     로그인만 확인하고 틀만 세운다.

     **진짜 문은 DB 다.** 읽기 전용 세션은 app_readonly 로 돌아 record_print 에
     쓰지 못한다 (0043). 화면의 문은 그 거절을 사람이 읽을 수 있는 말로 바꾸는
     자리일 뿐이고, 응용에만 두면 검증이 아니다 (§1-2).
  --------------------------------------------------------------------- */
  void user;
  return (
    <div className="print-scale min-h-screen bg-canvas py-6 print:bg-white print:py-0">
      {/* 종이는 늘 라이트 - 다크 화면에서 건너와도 (lib/theme.ts) */}
      <ThemeSync area={null} pref="light" />
      {children}
      {/*
        * 인쇄 화면에도 같은 자리에 둔다. 여기서 돌아갈 곳이 가장 많고 (배치 ·
        * 설비 · 출하) 머리글의 "돌아가기" 는 위로 스크롤해야 닿는다.
        * 인쇄물에는 나오지 않는다 (.back-fab 은 @media print 에서 숨는다).
        */}
      <BackFab />
    </div>
  );
}
