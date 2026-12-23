'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { FormState } from '@/lib/forms';
import { Dialog } from '@/components/dialog';
import Toasts from '@/components/toast';

/* ---------------------------------------------------------------------------
   등록 창 (사용자 2026-12-23 · 전체 UX 점검 10)

   수주 · 증감 · 일정은 등록 칸이 늘 펼쳐져 있어, 정작 보러 온 목록이 그 아래로 밀렸다.
   발주 · 입고처럼 단추를 누르면 창으로 뜬다. 안에 드는 폼은 서버 화면이 그대로 넘긴다 -
   폼은 useFormWindow(state) 한 줄로 «저장됐다» 를 알리고, 창이 닫힌 뒤 알림은 여기서 띄운다.
   창 밖에서 쓰이는 같은 폼은 전과 같다.
--------------------------------------------------------------------------- */

const Done = createContext<((s: FormState) => void) | null>(null);

/** 저장되면 폼이 든 창을 닫는다. 창 안이 아니면 아무것도 하지 않는다 */
export function useFormWindow(state: FormState) {
  const done = useContext(Done);
  const seen = useRef(state);
  useEffect(() => {
    if (seen.current === state) return;
    seen.current = state;
    if (state.ok) done?.(state);
  }, [state, done]);
}

export function FormWindow({ label, title, note, kind = 'primary', wide = true, children }: {
  label: string; title?: string; note?: React.ReactNode;
  /** 화면의 주 동작이면 primary, 판 머리의 딸린 동작이면 ghost */
  kind?: 'primary' | 'ghost';
  wide?: true | 'xl';
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [last, setLast] = useState<FormState | undefined>(undefined);
  const [done] = useState(() => (s: FormState) => { setOpen(false); setLast(s); });
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog"
              className={kind === 'primary' ? 'btn-primary' : 'btn-ghost'}>{label}</button>
      <Dialog open={open} onClose={() => setOpen(false)} wide={wide} title={title ?? label} note={note}>
        <Done.Provider value={done}>{children}</Done.Provider>
      </Dialog>
      <Toasts states={[last]} />
    </>
  );
}
