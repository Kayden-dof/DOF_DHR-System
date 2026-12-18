import { redirect } from 'next/navigation';

/*
 * 감사추적은 조회로 옮겼다 (메뉴 위치 감사 2026-12-18 · 사용자 «진행하자»). 누가 언제 무엇을 했는지
 * 되짚는 자리라 계보 추적 옆이 맞고, 경영열람 레일에도 조회가 있다. 옛 주소로 온 사람을 거르개째 넘겨보낸다.
 */
export default async function OldAuditPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (typeof v === 'string') q.set(k, v);
  }
  redirect(q.size ? `/trace/audit?${q.toString()}` : '/trace/audit');
}
