/* ---------------------------------------------------------------------------
   요청 대장 (0201) - 화면 · 서버가 같이 쓰는 값

   'use client' 파일에서 내보낸 상수는 서버 화면에서 값이 아니라 클라이언트 참조라 모듈 평가 때 죽는다
   (2026-12-03 운영 빌드 «PURPOSES.map is not a function»). 둘이 같이 쓰는 값은 여기 둔다.
--------------------------------------------------------------------------- */

/** F705 작업목적 - 0136 · 0201 의 check 와 같은 값 */
export const REQUEST_PURPOSES = [
  { code: 'SALES', label: '영업/주문' },
  { code: 'PLAN', label: '재고/생산 계획' },
  { code: 'RND', label: '연구/개발' },
  { code: 'OTHER', label: '기타' },
] as const;

export const REQUEST_PURPOSE_LABEL: Record<string, string> =
  Object.fromEntries(REQUEST_PURPOSES.map((p) => [p.code, p.label]));
