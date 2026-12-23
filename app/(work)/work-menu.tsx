'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

/* ---------------------------------------------------------------------------
   현장 머리 줄의 «메뉴» (사용자 2026-12-17 «앱화면 최적화» · «제대로 작업해줄것»)

   폰 · 패드(1024px 미만)에서는 머리 줄 단추(역할 바꾸기 · 관리 화면 · 질문 · 내 설정 · 로그아웃)를
   이 단추 하나 아래로 접는다. 패드 세로에서 두 줄이던 머리 줄이 한 줄이 된다 (사용자 12-17 «패드에 최적화»).
   폰은 머리 줄 아래 한 칸, 패드는 오른쪽에 붙은 작은 판으로 연다.
   넓은 화면(lg 이상)에서는 단추가 전처럼 머리 줄에 바로 놓이고 이 단추는 숨는다.

   단추들은 서버가 그린 조각을 그대로 받는다 (app/(work)/layout.tsx). 화면을 옮기거나
   바깥을 누르거나 Esc 를 누르면 닫힌다. 질문창 · 역할 바꾸기처럼 대화상자를 여는 단추는
   대화상자가 body 에 따로 떠서 메뉴가 닫혀도 남는다.
--------------------------------------------------------------------------- */
export default function WorkMenu({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const path = usePathname();

  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc); };
  }, [open]);

  return (
    <div ref={box} className="contents">
      <button type="button" className="btn-ghost lg:hidden" aria-expanded={open} aria-controls="work-menu"
              onClick={() => setOpen((v) => !v)}>
        메뉴
      </button>
      {/* 폰에서는 열렸을 때만 머리 줄 아래 한 칸으로, 패드에서는 늘 머리 줄 안에 */}
      <div id="work-menu"
           className={`work-menu-panel ${open ? 'flex' : 'hidden'} absolute inset-x-0 top-full z-30 flex-col gap-2
                       border-b border-line-strong bg-surface px-4 py-3 shadow-[var(--sh-2)]
                       sm:inset-x-auto sm:right-5 sm:w-72 sm:border sm:p-3
                       lg:static lg:flex lg:w-auto lg:flex-row lg:items-center lg:gap-3 lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none`}
           onClick={(e) => { if ((e.target as HTMLElement).closest('a')) setOpen(false); }}>
        {children}
      </div>
    </div>
  );
}
