'use server';

import { revalidatePath } from 'next/cache';
import { withActor, dbMessage } from '@/lib/db';
import { requireUser, hasRole } from '@/lib/session';
import type { FormState } from '@/lib/forms';
import { REQUEST_PURPOSES } from '@/lib/request-ledger';

/* ---------------------------------------------------------------------------
   요청 대장 (0201 · 사용자 2026-12-03 «A F705 올리기»)

   종이 F705 작업요청서를 작업 지시 없이 먼저 옮겨 적고, 그 요청에 배치를 잇고, 만든 샘플을 넘긴 것(인계)을
   남긴다. 번호 · 닫힌 요청 · 인계 수량 · 취소 사유는 DB 가 본다. 생산관리자 · 시스템관리자만 쓴다.
--------------------------------------------------------------------------- */
const PURPOSES = new Set<string>(REQUEST_PURPOSES.map((p) => p.code));   // lib 한 곳 (C-15)
const txt = (v: FormDataEntryValue | null) => String(v ?? '').trim() || null;

async function mgr() {
  const me = await requireUser();
  if (!hasRole(me, 'SYS_ADMIN', 'PROD_MGR')) throw new Error('생산관리자 또는 시스템관리자만 요청 대장을 고칠 수 있습니다');
  return me;
}

const bump = (id?: string) => {
  revalidatePath('/production/requests');
  if (id) revalidatePath(`/production/requests/${id}`);
};

/** F705 1 · 2번 칸 - 요청부서 · 요청자 · 목적 · 긴급 · 품목 다섯 줄 · 특이사항 */
function head(form: FormData) {
  const purpose = txt(form.get('purpose'));
  if (purpose && !PURPOSES.has(purpose)) throw new Error('작업목적이 올바르지 않습니다');
  const lines = [0, 1, 2, 3, 4].map((i) => ({
    product: txt(form.get(`product_${i}`)) ?? undefined,
    model: txt(form.get(`model_${i}`)) ?? undefined,
    qty: txt(form.get(`qty_${i}`)) ?? undefined,
    due: txt(form.get(`due_${i}`)) ?? undefined,
    note: txt(form.get(`note_${i}`)) ?? undefined,
  })).filter((l) => Object.values(l).some(Boolean));
  return [txt(form.get('request_dept')), txt(form.get('requester')), purpose,
          purpose === 'OTHER' ? txt(form.get('purpose_note')) : null,
          form.get('urgent') === '1', JSON.stringify(lines), txt(form.get('notes'))] as const;
}

export async function createRequest(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const on = txt(form.get('received_on'));
    const r = await withActor(me.id, (db) =>
      db.one<{ id: string; request_no: string }>(
        `insert into request_ledger (received_on, request_dept, requester, purpose, purpose_note, urgent, lines, notes)
         values (coalesce($1::date, (timezone('Asia/Seoul', now()))::date), $2,$3,$4,$5,$6,$7::jsonb,$8)
         returning id, request_no`, [on, ...head(form)]));
    bump();
    return { ok: true, message: `요청 ${r!.request_no}를 등록했습니다.`, href: `/production/requests/${r!.id}` };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

export async function updateRequest(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const id = String(form.get('id') ?? '');
    /* 접수일이 번호의 날짜와 다르면 DB 가 그 날짜의 다음 차례로 번호를 바꾼다 (0227) */
    const r = await withActor(me.id, async (db) => {
      const before = await db.one<{ request_no: string }>(`select request_no from request_ledger where id = $1`, [id]);
      const dues = () => db.rows<{ wo: string; batch_no: string; by: string | null }>(
        `select wo.id::text as wo, wo.batch_no, x.complete_by::text as by
           from request_ledger_wo x join work_order wo on wo.id = x.work_order_id
          where x.request_id = $1 and x.unlinked_at is null order by wo.batch_no`, [id]);
      const was = new Map((await dues()).map((d) => [d.wo, d.by]));
      const after = await db.one<{ request_no: string }>(
        `update request_ledger
            set received_on = coalesce($2::date, received_on), request_dept = $3, requester = $4, purpose = $5,
                purpose_note = $6, urgent = $7, lines = $8::jsonb, notes = $9
          where id = $1
          returning request_no`, [id, txt(form.get('received_on')), ...head(form)]);
      /* 납기를 고치면 그 납기를 따르던 지시의 완료예정일을 DB 가 함께 옮긴다 (0229) - 무엇이 바뀌었는지 알린다 */
      const moved = (await dues()).filter((d) => d.by !== was.get(d.wo));
      return { before: before?.request_no, after: after?.request_no, moved };
    }, { reason: '요청 고치기 (F705-01)' });
    bump(id);
    revalidatePath('/');
    for (const d of r.moved) revalidatePath(`/production/${d.wo}`);
    return { ok: true, message: (r.before && r.after && r.before !== r.after
      ? `요청을 고쳤습니다. 접수일에 맞춰 번호가 ${r.before} → ${r.after} 로 바뀌었습니다.`
      : '요청을 고쳤습니다.')
      + (r.moved.length ? ` 배치 ${r.moved.map((d) => d.batch_no).join(' · ')}의 완료예정일도 ${r.moved[0].by} 로 바뀌었습니다.` : '') };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/** 이미 낸 배치를 이 요청에 잇는다. 한 지시에 요청 하나 - 다른 요청에 이어져 있으면 DB 가 거부한다 */
export async function linkWorkOrder(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const id = String(form.get('id') ?? '');
    const wo = String(form.get('work_order_id') ?? '');
    if (!wo) return { error: '이을 배치를 고르십시오' };
    const got = await withActor(me.id, async (db) => {
      await db.rows(`insert into request_ledger_wo (request_id, work_order_id) values ($1,$2)`, [id, wo]);
      /* 요청의 목적(연구개발)과 배치의 용도(연구용 샘플)가 다르면 알린다 - F705 의 «연구용» 칸과 지시서 머리 · 라벨
         요청서의 연구용 판단이 갈린다. 막지는 않는다 (연결 감사 2-7) */
      return db.one<{ batch_no: string; differs: boolean }>(
        `select wo.batch_no, ((r.purpose = 'RND') is distinct from (wo.purpose = 'RND')) as differs
           from work_order wo, request_ledger r where wo.id = $1 and r.id = $2`, [wo, id]);
    });
    bump(id);
    revalidatePath(`/production/${wo}`);
    return {
      ok: true,
      message: `배치 ${got?.batch_no ?? ''}를 이었습니다. 그 작업 지시서 첫 장에 이 요청이 나갑니다.`
        + (got?.differs ? ' 요청 목적과 배치 용도(정식 · 연구용 샘플)가 다릅니다. 지시서 첫 장의 «연구용» 표시와 라벨 요청이 서로 다르게 나갑니다 - 맞는 배치인지 확인하십시오.' : ''),
    };
  } catch (e) {
    const m = dbMessage(e);
    return { error: /request_ledger_wo_one|중복|duplicate/i.test(m) ? '그 배치는 이미 다른 요청에 이어져 있습니다' : m };
  }
}

export async function unlinkWorkOrder(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const id = String(form.get('id') ?? '');
    const link = String(form.get('link_id') ?? '');
    const why = txt(form.get('reason'));
    if (!why) return { error: '이음을 푸는 사유를 적으십시오' };
    /* 0행이면 «풀었습니다» 라고 하지 않는다 (전수 감사 F-07) */
    const done = await withActor(me.id, (db) =>
      db.rows(`update request_ledger_wo set unlinked_at = now(), unlink_reason = $2
                where id = $1 and request_id = $3 and unlinked_at is null returning id`,
        [link, why, id]), { reason: why });
    if (!done.length) return { error: '바꿀 것이 없습니다. 이미 푼 이음입니다' };
    bump(id);
    return { ok: true, message: '이음을 풀었습니다. 그 작업 지시서 첫 장에서 이 요청이 빠집니다.' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

export async function addHandover(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const id = String(form.get('id') ?? '');
    const lot = String(form.get('product_lot_id') ?? '');
    const qty = Number(form.get('qty') ?? 0);
    if (!lot) return { error: '인계할 로트를 고르십시오' };
    if (!Number.isInteger(qty) || qty < 1) return { error: '수량은 1 이상의 정수로 적으십시오' };
    const lotNo = await withActor(me.id, async (db) => {
      await db.rows(
        `insert into request_handover (request_id, product_lot_id, qty, handed_on, receiver, note)
         values ($1,$2,$3, coalesce($4::date, (timezone('Asia/Seoul', now()))::date), $5, $6)`,
        [id, lot, qty, txt(form.get('handed_on')), txt(form.get('receiver')) ?? '', txt(form.get('note'))]);
      return db.val<string>(`select lot_no from product_lot where id = $1`, [lot]);
    });
    bump(id);
    revalidatePath('/material/stock');
    return { ok: true, message: `${lotNo ?? ''} ${qty}개를 인계했습니다. 그 로트의 남은 수량이 줄었습니다.` };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

export async function cancelHandover(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const id = String(form.get('id') ?? '');
    const h = String(form.get('handover_id') ?? '');
    const why = txt(form.get('reason'));
    if (!why) return { error: '인계를 취소하는 사유를 적으십시오' };
    /* 0행이면 «취소했습니다» 라고 하지 않는다 (전수 감사 F-07) */
    const done = await withActor(me.id, (db) =>
      db.rows(`update request_handover set cancelled_at = now(), cancel_reason = $2
                where id = $1 and request_id = $3 and cancelled_at is null returning id`,
        [h, why, id]), { reason: why });
    if (!done.length) return { error: '바꿀 것이 없습니다. 이미 취소한 인계입니다' };
    bump(id);
    revalidatePath('/material/stock');
    return { ok: true, message: '인계를 취소했습니다. 그 로트의 남은 수량이 돌아왔습니다.' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/** 요청 닫기(DONE · 사유는 적어도 그만) · 취소(CANCELLED · 사유 필수). 닫힌 요청은 다시 열지 않는다 */
export async function closeRequest(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const id = String(form.get('id') ?? '');
    const status = String(form.get('status') ?? '');
    if (status !== 'DONE' && status !== 'CANCELLED') return { error: '닫는 방식이 올바르지 않습니다' };
    const why = txt(form.get('reason'));
    await withActor(me.id, (db) =>
      db.rows(`update request_ledger set status = $2, closed_reason = $3 where id = $1`, [id, status, why]),
      { reason: why ?? (status === 'DONE' ? '요청 완료' : '요청 취소') });
    bump(id);
    return { ok: true, message: status === 'DONE' ? '요청을 완료로 닫았습니다.' : '요청을 취소했습니다.' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}
