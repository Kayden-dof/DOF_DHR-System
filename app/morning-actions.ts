'use server';

import { revalidatePath } from 'next/cache';
import { withActor, dbMessage } from '@/lib/db';
import { requireUser } from '@/lib/session';
import { canOpen } from '@/lib/access';
import { todoRows, openTodos } from '@/lib/todo-db';
import { TODO_DAYS, isUrgent, type TodoRow } from '@/lib/todo';
import { todayKST } from '@/lib/kst';
import type { FormState } from '@/lib/forms';

/* ---------------------------------------------------------------------------
   아침 알림 (0230 · 사용자 2026-12-23 카드 «화면 안에서만»)

   그날 관리 화면을 처음 열 때 급한 일을 창으로 띄운다. 본인 행만 쓴다 (0228 트리거).
   현황을 여는 사람에게만 낸다 - 경영열람은 손댈 일 목록이 자리에 맞지 않는다 (lib/access.ts).
--------------------------------------------------------------------------- */

export interface Morning { day: string; urgent: TodoRow[]; later: number }

/** 띄울 것이 있으면 그 내용을, 꺼 두었거나 오늘 이미 봤거나 급한 일이 없으면 null */
export async function readMorning(): Promise<Morning | null> {
  try {
    const me = await requireUser();
    if (!canOpen('/', me.seat, me.screens)) return null;
    const day = todayKST();
    return await withActor(me.id, async (db) => {
      const skip = await db.val<boolean>(
        `select not morning or coalesce(morning_seen >= $2::date, false) from user_ui_pref where user_id = $1`,
        [me.id, day]);
      if (skip) return null;
      const all = openTodos(await todoRows(db, TODO_DAYS, 500), me);
      const urgent = all.filter(isUrgent);
      return urgent.length ? { day, urgent, later: all.length - urgent.length } : null;
    });
  } catch (e) {
    /* 로그인으로 보내는 이동은 그대로 두고, 알림을 못 읽었다고 하던 일을 막지 않는다 */
    if (e && typeof e === 'object' && 'digest' in e) throw e;
    console.warn('[morning] 아침 알림을 읽지 못했습니다', dbMessage(e));
    return null;
  }
}

/** 오늘 것을 봤다고 적는다 */
export async function seeMorning(): Promise<FormState> {
  try {
    const me = await requireUser();
    await withActor(me.id, (db) => db.rows(
      `insert into user_ui_pref (user_id, morning_seen) values ($1, $2::date)
       on conflict (user_id) do update set morning_seen = excluded.morning_seen`, [me.id, todayKST()]));
    return { ok: true };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/** 아침 알림 켜기 · 끄기 (내 설정) */
export async function setMorning(_prev: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await requireUser();
    const on = form.get('on') === '1';
    await withActor(me.id, (db) => db.rows(
      `insert into user_ui_pref (user_id, morning) values ($1, $2)
       on conflict (user_id) do update set morning = excluded.morning`, [me.id, on]));
    revalidatePath('/me');
    return { ok: true, message: on ? '아침 알림을 켰습니다.' : '아침 알림을 껐습니다.' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}
