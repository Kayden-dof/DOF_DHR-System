'use client';

/* 즐겨찾기 별 (0228 · 사용자 2026-12-21). 다른 표식과 같은 크기 · 정렬로 그린 선 별 - on 이면 속을 채운다 */
export function Star({ on = false, size = 16 }: { on?: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable="false"
         fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round"
         style={{ display: 'inline-block', flexShrink: 0, verticalAlign: '-0.18em' }}>
      <path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z" />
    </svg>
  );
}
