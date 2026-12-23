'use client';

import { useActionState as useReactActionState, useLayoutEffect, useRef } from 'react';

/* ---------------------------------------------------------------------------
   저장이 거절되면 적은 값을 남긴다 (사용자 2026-12-23 · 전체 UX 점검 1)

   React 19 는 <form action> 이 끝나면 결과와 상관없이 폼을 처음 값으로 되돌린다
   (form.reset()). 서버가 «이미 있는 번호입니다» 라고 거절해도 적은 칸이 모두 비어,
   한 칸이 틀렸을 때 전부 다시 적어야 했다.

   그래서 되돌리기(reset 사건)를 붙잡아 두고, 결과를 보고 정한다.
     · 거절(state.error)     되돌리지 않는다 - 적은 값 · 고른 값이 그대로 남는다
     · 그 밖(저장됨 · 결과 없음)  전처럼 되돌린다

   쓰는 법: 폼 화면은 useActionState 를 react 가 아니라 여기서 가져온다. 돌려주는 것은
   같다. 서버 동작을 감싸지 않으므로 화면이 뜨기 전에 누른 폼도 전처럼 간다.

   비밀번호 화면(app/login · app/password)은 react 것을 그대로 쓴다 - 틀린 비밀번호는 비우는 것이 맞다.
--------------------------------------------------------------------------- */

/** React 가 되돌리려던 폼. 같은 그리기 안에서 바로 판정하고 비운다 */
const waiting = new Set<HTMLFormElement>();
let letGo = false;
let watching = false;

function settle(keep: boolean) {
  const forms = [...waiting];
  waiting.clear();
  if (keep) return;
  letGo = true;
  try { for (const f of forms) if (f.isConnected) f.reset(); } finally { letGo = false; }
}

function watch() {
  if (watching || typeof document === 'undefined') return;
  watching = true;
  document.addEventListener('reset', (e) => {
    if (letGo || !(e.target instanceof HTMLFormElement)) return;
    e.preventDefault();
    waiting.add(e.target);
    /* 결과를 쥔 화면이 없으면(로그아웃 같은 폼) 이 그리기가 끝나는 대로 전처럼 되돌린다 */
    queueMicrotask(() => { if (waiting.size) settle(false); });
  }, true);
}

export const useActionState = ((
  action: (state: unknown, payload: unknown) => unknown, initial: unknown, permalink?: string,
) => {
  const got = useReactActionState(action, initial, permalink);
  const state = got[0];
  const last = useRef(state);
  useLayoutEffect(watch, []);
  useLayoutEffect(() => {
    if (last.current === state) return;
    last.current = state;
    settle(!!(state as { error?: string } | null)?.error);
  }, [state]);
  return got;
}) as typeof useReactActionState;
