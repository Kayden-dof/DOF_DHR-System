import { redirect } from 'next/navigation';

/* 요청 대장은 생산으로 돌아왔다 (사용자 2026-12-17). 옛 주소로 온 사람을 넘겨보낸다 */
export default async function MovedToProduction({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/production/requests/${encodeURIComponent(id)}`);
}
