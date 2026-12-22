'use server';

import { revalidatePath } from 'next/cache';
import { withActor, dbMessage } from '@/lib/db';
import { requireUser, hasRole } from '@/lib/session';
import type { FormState } from '@/lib/forms';
import { REQUEST_PURPOSES } from '@/lib/request-ledger';

/* ---------------------------------------------------------------------------
   작업요청 옮겨 적기 (F705-01 · 0136 · 사용자 2026-11-11)

   종이 작업요청 및 지시서에 요청자가 적은 것을 그대로 옮긴다. 작업 지시서 인쇄
   첫 장이 이 값으로 채워진다. 고칠 수 있고, 고친 사실은 감사추적에 이전 값과
   함께 남는다. 판정하지 않는다 - 요청 수량과 실제 생산을 견주지 않는다.
--------------------------------------------------------------------------- */
const PURPOSES = new Set<string>(REQUEST_PURPOSES.map((p) => p.code));   // lib 한 곳 (C-15)
const txt = (v: FormDataEntryValue | null) => String(v ?? '').trim() || null;

export async function saveWorkRequest(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await requireUser();
    if (!hasRole(me, 'SYS_ADMIN', 'PROD_MGR')) {
      return { error: '생산관리자 또는 시스템관리자만 작업요청을 옮겨 적을 수 있습니다' };
    }
    const id = String(form.get('work_order_id') ?? '');
    const purpose = txt(form.get('purpose'));
    if (purpose && !PURPOSES.has(purpose)) return { error: '작업목적이 올바르지 않습니다' };

    /* 양식의 품목 다섯 줄. 다 빈 줄은 싣지 않는다 */
    const lines = [0, 1, 2, 3, 4].map((i) => ({
      product: txt(form.get(`product_${i}`)) ?? undefined,
      model: txt(form.get(`model_${i}`)) ?? undefined,
      qty: txt(form.get(`qty_${i}`)) ?? undefined,
      due: txt(form.get(`due_${i}`)) ?? undefined,
      note: txt(form.get(`note_${i}`)) ?? undefined,
    })).filter((l) => Object.values(l).some(Boolean));

    /*
     * 요청 대장 (0201). 1 · 2번 칸은 요청에, 3번 칸(완료예정일 · 지시사항)은 이 지시의 이음에 둔다.
     * 이어진 요청이 없으면 새 요청을 만들어 잇는다. 있으면 바뀐 칸만 고친다 - 3번 칸만 고칠 때 닫힌 요청을 건드리지 않게.
     */
    const head = [txt(form.get('request_dept')), txt(form.get('requester')), purpose,
                  purpose === 'OTHER' ? txt(form.get('purpose_note')) : null,
                  form.get('urgent') === '1', JSON.stringify(lines), txt(form.get('notes'))];
    const third = [txt(form.get('complete_by')), txt(form.get('instruction'))];
    const no = await withActor(me.id, async (db) => {
      const cur = await db.one<{ link_id: string; request_id: string; request_no: string; complete_by: string | null }>(
        `select x.id as link_id, x.request_id, r.request_no, x.complete_by::text as complete_by
           from request_ledger_wo x join request_ledger r on r.id = x.request_id
          where x.work_order_id = $1 and x.unlinked_at is null`, [id]);
      if (!cur) {
        const req = await db.one<{ id: string; request_no: string }>(
          `insert into request_ledger (request_dept, requester, purpose, purpose_note, urgent, lines, notes)
           values ($1,$2,$3,$4,$5,$6::jsonb,$7) returning id, request_no`, head);
        await db.rows(
          `insert into request_ledger_wo (request_id, work_order_id, complete_by, instruction)
           values ($1,$2,$3::date,$4)`, [req!.id, id, ...third]);
        return req!.request_no;
      }
      await db.rows(
        `update request_ledger
            set request_dept = $2, requester = $3, purpose = $4, purpose_note = $5, urgent = $6, lines = $7::jsonb, notes = $8
          where id = $1
            and (request_dept, requester, purpose, purpose_note, urgent, lines, notes)
                is distinct from ($2::text, $3::text, $4::text, $5::text, $6::boolean, $7::jsonb, $8::text)`,
        [cur.request_id, ...head]);
      /*
       * 완료예정일은 사람이 이 창에서 바꾼 때만 적는다 (0229). 위에서 품목 납기를 고치면 DB 가 완료예정일을 새 납기로
       * 옮기는데, 창에 남은 옛 날짜를 그대로 적으면 되돌아간다.
       */
      const touched = third[0] !== cur.complete_by;
      await db.rows(
        `update request_ledger_wo set complete_by = case when $4::boolean then $2::date else complete_by end, instruction = $3
          where id = $1 and (($4::boolean and complete_by is distinct from $2::date) or instruction is distinct from $3::text)`,
        [cur.link_id, ...third, touched]);
      return cur.request_no;
    }, { reason: '작업요청 옮겨 적기 (F705-01)' });

    revalidatePath(`/production/${id}`);
    revalidatePath('/production/requests');
    revalidatePath('/');
    return { ok: true, message: `작업요청 ${no}에 적었습니다. 작업 지시서 인쇄 첫 장에 나갑니다.` };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}
