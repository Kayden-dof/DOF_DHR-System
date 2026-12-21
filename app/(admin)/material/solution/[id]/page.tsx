import { redirect } from 'next/navigation';

/* 원액 로트 제조기록서는 생산 › 원액으로 옮겼다 (메뉴 위치 감사 2026-12-18). 옛 주소로 온 사람을 넘겨보낸다 */
export default async function MovedToProductionSolution({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/production/solution/${encodeURIComponent(id)}`);
}
