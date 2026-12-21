/* ---------------------------------------------------------------------------
   대화 창을 열 때 이미 있던 폼 결과 (전수 감사 U-08)

   대화 창은 닫혀도 폼의 결과(useActionState 의 state)는 남는다. 다시 열면 지난 «저장했습니다» 가
   새 일처럼 떴다. useDialog 가 창을 여는 순간의 결과들을 여기 적어 두고, Msg 는 적힌 결과를 그리지 않는다.
   그 뒤에 낸 결과는 새 객체라 그대로 보인다.

   'use client' 를 붙이지 않는다 - components/ui 의 Msg 는 서버 화면에서도 가져간다. 서버에서는 아무것도
   적히지 않아 늘 그린다.
--------------------------------------------------------------------------- */

const opened = new WeakSet<object>();

/** 창을 여는 순간 그 폼의 결과들을 «지난 것» 으로 적는다 */
export function markOpened(states: object[]) {
  for (const s of states) opened.add(s);
}

/** 창을 열 때 이미 있던 결과인가 */
export function openedBefore(state: object) {
  return opened.has(state);
}
