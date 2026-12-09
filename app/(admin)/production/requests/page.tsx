import { redirect } from 'next/navigation';

/* 요청 대장은 출하로 옮겼다 (사용자 2026-12-10 · 차림표 점검). 수주(밖의 주문) 옆에 요청(안의 주문), 출고 옆에 인계. 옛 주소로 온 사람을 넘겨보낸다 */
export default async function MovedToShipping({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of [v].flat()) if (x !== undefined) q.append(k, x);
  redirect(q.size ? `/shipping/requests?${q.toString()}` : '/shipping/requests');
}
