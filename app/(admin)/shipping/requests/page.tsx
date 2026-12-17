import { redirect } from 'next/navigation';

/* 요청 대장은 생산으로 돌아왔다 (사용자 2026-12-17 «출하에 있는게 맞아?? 생산에 있어야 하는거 아냐?»). 요청은 작업 지시의 출발점이고 발행 폼에서도 바로 적는다. 옛 주소로 온 사람을 넘겨보낸다 */
export default async function MovedToProduction({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of [v].flat()) if (x !== undefined) q.append(k, x);
  redirect(q.size ? `/production/requests?${q.toString()}` : '/production/requests');
}
