'use client';

/* ---------------------------------------------------------------------------
   현장 패드 - 저장이 안 됐을 때 보이게 (사용자 2026-12-07 «순차적으로 전부 다 진행해줘» · 개선 2)

   기록서 칸은 적는 즉시 서버에 저장된다. 그런데 패드 Wi-Fi 가 끊기면 두 가지가 조용히 틀어졌다.
     · 서버 함수 호출이 응답 대신 **예외**를 던진다. 화면은 오류 문구({ error }) 만 받을 줄 알아서
       그 예외가 전환(transition) 밖으로 새어 오류 화면으로 넘어가거나, 적은 값과 함께 사라졌다.
     · 끊긴 줄 모르고 계속 적는다 - 적은 것이 종이에만 있고 시스템에는 없다.

   그래서 셋을 둔다.
     1. guard() - 던진 예외를 «저장하지 못했습니다» 오류 값으로 바꾼다. 화면은 늘 하던 대로 오류 줄을 띄우고
        고른 칸은 열린 채 둔다 (적은 값이 남는다).
     2. «다시 시도» - 실패한 저장 한 건을 그대로 다시 보낸다. 56px 단추 (현장 누름 크기).
     3. 연결 끊김 띠 - 브라우저가 오프라인이라고 하면 맨 위에 «다시 연결될 때까지 저장되지 않습니다».

   오프라인에서 적은 것을 모아 두었다가 나중에 보내는 대기열은 두지 않는다. 기록서 칸은 순서 · 시각 ·
   잠금 규칙을 DB 가 그 자리에서 판정한다 - 나중에 몰아 보내면 그 판정이 적은 때가 아니라 보낸 때로
   옮겨 간다 (종이 기준 시각 원칙). 끊겼으면 적지 못했다고 바로 알리는 것이 맞다.
--------------------------------------------------------------------------- */

import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';

export const NET_FAIL = '연결이 끊겨 저장하지 못했습니다. 적은 값은 그대로 있습니다.';

/** 서버 함수 호출이 던지면 { error } 로 바꾼다. 정상 응답은 그대로 */
export async function guard<T>(p: Promise<T>): Promise<T | { error: string }> {
  try {
    return await p;
  } catch {
    return { error: NET_FAIL };
  }
}

/* 연결 상태 - navigator.onLine 과 online/offline 이벤트 */
function subscribe(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => { window.removeEventListener('online', cb); window.removeEventListener('offline', cb); };
}
export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}

/** 연결이 끊기면 맨 위에 띄우는 띠. 붙어 있으면 아무것도 그리지 않는다 */
export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div role="alert" className="border-b-2 border-danger-line bg-danger-bg px-4 py-3 text-base font-semibold text-danger">
      연결이 끊겼습니다. 다시 연결될 때까지 적는 값은 저장되지 않습니다.
    </div>
  );
}

/* 실패한 저장 한 건을 다시 보내는 길 - 기록서 창이 내려 준다 */
interface RetryCtx { retry: (() => void) | null; busy: boolean }
export const RetryContext = createContext<RetryCtx>({ retry: null, busy: false });

/** 오류 줄 + (다시 보낼 저장이 있으면) «다시 시도». 편집기마다 쓰던 오류 줄 자리에 놓는다 */
export function SaveError({ error, className = 'mt-3' }: { error: string | null; className?: string }) {
  const { retry, busy } = useContext(RetryContext);
  const online = useOnline();
  if (!error) return null;
  return (
    <div role="alert" className={`${className} flex flex-wrap items-center gap-3`}>
      <p className="min-w-0 flex-1 text-sm font-semibold text-danger">{error}</p>
      {retry && (
        <button type="button" className="btn-primary min-h-14 min-w-14" disabled={busy || !online} onClick={retry}>
          다시 시도
        </button>
      )}
    </div>
  );
}

/** 저장 상태 표시 - 저장 중 · 저장됨 · 저장 안 됨 */
export type SaveState = 'idle' | 'saving' | 'saved' | 'failed';
export function SaveBadge({ state }: { state: SaveState }) {
  if (state === 'idle') return null;
  const [cls, text] =
    state === 'saving' ? ['text-muted', '저장 중…']
    : state === 'saved' ? ['text-brand', '저장됨']
    : ['text-danger font-semibold', '저장 안 됨'];
  return <span role="status" className={`shrink-0 text-sm ${cls}`}>{text}</span>;
}

/** «저장됨» 은 잠깐만 보이고 사라진다 */
export function useFadeSaved(state: SaveState, set: (s: SaveState) => void) {
  useEffect(() => {
    if (state !== 'saved') return;
    const t = setTimeout(() => set('idle'), 2500);
    return () => clearTimeout(t);
  }, [state, set]);
}
