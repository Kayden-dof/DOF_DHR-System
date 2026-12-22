import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { homePath } from '@/lib/roles';

export const dynamic = 'force-dynamic';

/**
 * 앱 시작 주소 (app/manifest.ts start_url · 사용자 2026-12-22).
 * 로그인 직후와 같은 규칙으로 고른 역할의 첫 화면에 보낸다. 로그인이 풀렸거나
 * 역할을 아직 고르지 않았으면 requireUser 가 로그인 화면으로 보낸다.
 */
export async function GET() {
  const user = await requireUser();
  redirect(homePath(user.seat));
}
