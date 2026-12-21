'use server';

import { requireUser } from '@/lib/session';
import { dbMessage } from '@/lib/db';
import { guideOf } from '@/lib/help/guide';

/* ---------------------------------------------------------------------------
   화면별 도움말 서랍 (사용자 2026-12-21 · Maison 의 화면 (?) 도움말)

   질문창(components/help-ask.tsx)과 같은 지식(lib/help/guide-data.ts)의 «지금 화면» 칸을 그대로
   보인다. 묻지 않아도 이 화면에서 무엇을 하는지 · 어떤 차례로 하는지 · 막히면 어떻게 하는지를
   옆에서 읽는다. 지식 전부(10만 자)를 화면에 싣지 않으려고 칸 하나만 서버에서 꺼내 준다.
--------------------------------------------------------------------------- */

export async function screenGuide(path: string): Promise<{ menu: string; body: string } | null> {
  try {
    await requireUser();
    const e = guideOf(String(path ?? ''));
    return e ? { menu: e.menu, body: e.body.trim() } : null;
  } catch (e) {
    /* 로그인이 풀렸으면 requireUser 가 넘긴다 (redirect 는 다시 던진다). 그 밖은 문장으로 */
    if (e && typeof e === 'object' && 'digest' in e) throw e;
    return { menu: '도움말', body: dbMessage(e) };
  }
}
