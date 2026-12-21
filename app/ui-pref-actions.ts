'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { withActor, dbMessage } from '@/lib/db';
import { requireUser } from '@/lib/session';
import { canOpen, ACCESS_ROWS } from '@/lib/access';
import { FAVORITE_MAX, normalizeBoard, normalizeFavorites } from '@/lib/ui-pref';
import { THEME_COOKIE, THEME_PREFS, type ThemeArea, type ThemePref } from '@/lib/theme';

/* ---------------------------------------------------------------------------
   화면 꾸밈 저장 - 즐겨찾기 · 현황 배치 · 테마 (0228 · 사용자 2026-12-21)

   본인 행만 쓴다 - DB 트리거가 한 번 더 본다 (trg_user_ui_pref_self). 읽기 전용 세션
   (경영열람 · 품질책임자)도 제 화면은 꾸미므로 내 설정(app/me-actions.ts)처럼 일반 세션으로 쓴다.
   감사추적은 걸지 않는다 - 제조 기록이 아니다 (0228 머리말).
--------------------------------------------------------------------------- */

export interface PrefResult { ok: boolean; error?: string; favorites?: string[] }

/** 화면 하나를 즐겨찾기에 넣거나 뺀다. 못 여는 화면은 넣지 않는다 */
export async function toggleFavorite(path: string): Promise<PrefResult> {
  try {
    const me = await requireUser();
    const p = String(path ?? '').split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
    if (!/^\/[^\s?#]*$/.test(p)) return { ok: false, error: '화면 주소가 아닙니다' };

    const favorites = await withActor(me.id, async (db) => {
      const cur = normalizeFavorites(await db.val<string[]>(
        `select favorites from user_ui_pref where user_id = $1`, [me.id]));
      let next: string[];
      if (cur.includes(p)) next = cur.filter((x) => x !== p);
      else {
        /* 차림표에 있는 화면만 - 상세 화면(배치 하나 · 요청 하나)은 끝나면 닫히는 일이다 */
        if (!ACCESS_ROWS.some((r) => r.path === p && r.path !== '/work')) throw new Error('메뉴에 있는 화면만 즐겨찾기에 넣습니다');
        if (!canOpen(p, me.seat, me.screens)) throw new Error('이 역할로 열 수 없는 화면은 즐겨찾기에 넣지 않습니다');
        if (cur.length >= FAVORITE_MAX) throw new Error(`즐겨찾기는 ${FAVORITE_MAX}개까지입니다. 하나를 빼고 넣으십시오`);
        next = [...cur, p];
      }
      await db.rows(
        `insert into user_ui_pref (user_id, favorites) values ($1, $2)
         on conflict (user_id) do update set favorites = excluded.favorites`, [me.id, next]);
      return next;
    });

    revalidatePath('/', 'layout');
    return { ok: true, favorites };
  } catch (e) {
    return { ok: false, error: dbMessage(e) };
  }
}

/** 현황 배치 저장. reset 이면 기본 배치로 (저장한 값을 비운다) */
export async function saveBoard(layout: unknown, reset = false): Promise<PrefResult> {
  try {
    const me = await requireUser();
    const board = reset ? null : normalizeBoard(layout);
    await withActor(me.id, (db) => db.rows(
      `insert into user_ui_pref (user_id, board) values ($1, $2)
       on conflict (user_id) do update set board = excluded.board`,
      [me.id, board === null ? null : JSON.stringify(board)]));
    revalidatePath('/');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: dbMessage(e) };
  }
}

/**
 * 화면 테마를 고른다 (라이트 · 다크 · 시스템). 관리 화면(desk)과 현장 화면(pad)을 따로 둔다.
 * 계정에 적고, 첫 그림이 맞는 색으로 나오게 쿠키에도 적는다 (lib/theme.ts).
 */
export async function saveTheme(area: ThemeArea, pref: ThemePref): Promise<PrefResult> {
  try {
    const me = await requireUser();
    if (area !== 'desk' && area !== 'pad') return { ok: false, error: '테마 자리가 아닙니다' };
    if (!THEME_PREFS.some((t) => t.value === pref)) return { ok: false, error: '테마 값이 아닙니다' };
    const col = area === 'pad' ? 'theme_pad' : 'theme';
    await withActor(me.id, (db) => db.rows(
      `insert into user_ui_pref (user_id, ${col}) values ($1, $2)
       on conflict (user_id) do update set ${col} = excluded.${col}`, [me.id, pref]));
    (await cookies()).set(THEME_COOKIE[area], pref, {
      path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', httpOnly: false,
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: dbMessage(e) };
  }
}
