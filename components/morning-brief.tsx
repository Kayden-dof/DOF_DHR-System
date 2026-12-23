'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Dialog } from './dialog';
import { TodoLine } from './todo-line';
import { readMorning, seeMorning, type Morning } from '@/app/morning-actions';
import { todayKST } from '@/lib/kst';

/* ---------------------------------------------------------------------------
   아침 알림 (0230 · 사용자 2026-12-23)

   그날 처음 열 때 한 번. 화면을 먼저 그리고 그 뒤에 묻는다 - 첫 화면이 늦어지지 않게.
   창을 닫지 않고 퇴근한 PC 도 다음 날 다시 들여다보거나 화면을 옮길 때 뜬다.
   잠긴 채 밤을 넘긴 화면은 잠금을 풀어도 아무 신호가 없으므로 1분마다 날짜만 본다 (서버에는 하루 한 번만 묻는다).
   다른 창이 열려 있거나 칸에 적고 있으면 끼어들지 않고 다음 차례에 묻는다.
--------------------------------------------------------------------------- */
const SHOW = 8;

const busy = () => document.visibilityState !== 'visible'
  || !!document.querySelector('[role="dialog"]')
  || !!document.activeElement?.matches('input, select, textarea, [contenteditable="true"]');

export default function MorningBrief() {
  const path = usePathname();
  const asked = useRef('');
  const [m, setM] = useState<Morning | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const ask = () => {
      const day = todayKST();
      if (asked.current === day || busy()) return;
      asked.current = day;
      readMorning().then((r) => {
        if (!r) return;
        if (busy()) { asked.current = ''; return; }
        setM(r);
        setOpen(true);
        void seeMorning().catch(() => {});
      }).catch(() => { asked.current = ''; });
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    const tick = setInterval(ask, 60_000);
    return () => { clearInterval(tick); document.removeEventListener('visibilitychange', ask); };
  }, [path]);

  if (!m) return null;
  const close = () => setOpen(false);
  const more = m.urgent.length - SHOW;
  const past = m.urgent.filter((t) => t.days_left === null || t.days_left < 0).length;
  const soon = m.urgent.length - past;
  return (
    <Dialog open={open} onClose={close} title="오늘 조치할 일" wide
            note={[past > 0 && `지났거나 기록이 없는 일 ${past}건`, soon > 0 && `사흘 안에 닿는 일 ${soon}건`]
              .filter(Boolean).join(' · ')}>
      <ul className="border-t border-line-soft">
        {m.urgent.slice(0, SHOW).map((t) => (
          <TodoLine key={`${t.kind}-${t.title}-${t.href}`} row={t} onOpen={close} />
        ))}
      </ul>
      {(more > 0 || m.later > 0) && (
        <p className="mt-2 px-3 text-xs text-muted">
          {[more > 0 && `급한 일 ${more}건 더`, m.later > 0 && `14일 안에 닿는 일 ${m.later}건`]
            .filter(Boolean).join(' · ')}은 현황에 있습니다.
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Link href="/" onClick={close} className="btn-primary">현황에서 보기</Link>
        <button type="button" onClick={close} className="btn-ghost">닫기</button>
        <Link href="/me" onClick={close} className="qd-text-action ml-auto">알림 끄기</Link>
      </div>
    </Dialog>
  );
}
