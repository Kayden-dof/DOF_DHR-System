import { redirect } from 'next/navigation';

/* 요청 대장은 출하로 옮겼다 (사용자 2026-12-10 · 차림표 점검). 옛 주소로 온 사람을 넘겨보낸다 */
export default async function MovedToShipping({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/shipping/requests/${encodeURIComponent(id)}`);
}
