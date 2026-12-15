'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { withActor, dbMessage } from '@/lib/db';
import { chem } from '@/lib/fmt';
import { requireUser } from '@/lib/session';
import { isWorker, isAdmin } from '@/lib/roles';
import type { FormState } from '@/lib/forms';
import { brSheet, currentForm, type BrSheet } from '@/lib/br-sheet';
import { autoIssueWritten } from '@/lib/auto-issue';
import { brFormOfRecord } from '@/lib/br-scope';
import { fixedEquipCodes } from '@/lib/br-form';
import { resolveLotId } from '@/lib/research-lot';
import { kstStamp } from '@/lib/kst';

async function worker() {
  const user = await requireUser();
  if (!isWorker(user.roles) && !isAdmin(user.roles)) {
    throw new Error('작업자 역할이 필요합니다');
  }
  return user;
}

const bump = (wo?: string) => {
  revalidatePath('/work');
  if (wo) revalidatePath(`/work/${wo}`);
  revalidatePath('/production');
  if (wo) revalidatePath(`/production/${wo}`);
};

/* ---------------------------------------------------------------------------
   공정 기록 시작

   현장 화면에서 오는 요청이다. 자유 입력이 없다.
   일차는 화면에서 고르고, 작업일과 시작 시각은 사람이 적는다 - 화면이 지금으로
   채워 두고 바꿀 수 있다 (0139 · 사용자 2026-11-20 «일자가 자동으로 들어가면
   안 됩니다»). 둘 다 비어 오면 지금이다. 작업일 규칙(발행일 앞 · 미래)은 DB 가 본다.
--------------------------------------------------------------------------- */
export async function startRecord(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await worker();
    const wo = String(form.get('work_order_id') ?? '');
    const rotation = String(form.get('rotation_worker_id') ?? '').trim();
    const lot = String(form.get('product_lot_id') ?? '').trim();
    /* 둘째부터의 설비 (0133). 쉼표로 이어 온다. 겹침 · 대장 확인은 DB 가 한다 */
    const extra = String(form.get('extra_equipment_refs') ?? '')
      .split(',').map((s) => s.trim()).filter(Boolean);

    const opId = String(form.get('operation_id') ?? '');
    const first = String(form.get('equipment_ref') ?? '').trim();
    const wd = String(form.get('work_date') ?? '').trim();
    const tm = String(form.get('start_time') ?? '').trim();
    if (wd && !/^\d{4}-\d{2}-\d{2}$/.test(wd)) return { error: '작업일을 다시 고르십시오' };
    const started = wd && tm ? kstStamp(wd, tm) : null;
    if (wd && tm && !started) return { error: '시작 시각을 다시 적으십시오' };
    if (started && Date.parse(started) > Date.now() + 60_000) {
      return { error: '아직 오지 않은 시각입니다' };
    }
    const asked = Number(form.get('day_no') ?? 1);
    const put = await withActor(me.id, async (db) => {
      /*
       * 고른 설비가 없고 그 공정에 제조기록서가 있으면, 양식에 박혀 인쇄된 기기번호
       * (고르는 □ 가 없는 칸)의 설비를 넣는다 (기록서 중심 화면 2026-11-11). 종이에 이미
       * 박혀 있어 사람이 누를 것이 없다. 그 공정에 걸린 설비만 넣는다.
       */
      let refs = [first, ...extra].filter(Boolean);
      if (refs.length === 0) {
        const op = await db.one<{ product_code: string | null; code: string; dm: string }>(
          `select dm.product_code, o.code, dm.id as dm from dmr_operation o
             join device_master dm on dm.id = o.device_master_id where o.id = $1`, [opId]);
        const doc = op?.product_code ? await currentForm(db, op.product_code, op.code, op.dm) : null;
        const codes = doc ? fixedEquipCodes(doc.form) : [];
        if (codes.length) {
          refs = (await db.rows<{ id: string }>(
            `select e.id from operation_equipment oe join equipment e on e.id = oe.equipment_id
              where oe.operation_id = $1 and oe.is_active and e.is_active and e.code = any($2::text[])
              order by array_position($2::text[], e.code)`, [opId, codes])).map((x) => x.id);
        }
      }
      /* 고른 일차에 다른 날 기록이 있으면 DB 가 적은 작업일의 일차로 넣는다 (0212) - 넣은 자리를 돌려받는다 */
      return db.one<{ day_no: number; work_date: string; day_date: string | null }>(
        `insert into process_record (work_order_id, product_lot_id, operation_id, attempt,
           day_no, work_date, worker_id, rotation_worker_id, equipment_ref, extra_equipment_refs,
           started_at)
         values ($1,$2,$3,$4,$5,
                 coalesce($10::date, (timezone('Asia/Seoul', now()))::date),
                 $6,$7,$8::uuid, $9::uuid[],
                 coalesce($11::timestamptz, now()))
         returning day_no, work_date::text as work_date,
           (select min(o.work_date)::text from process_record o
             where o.work_order_id = process_record.work_order_id
               and o.day_no = process_record.day_no and o.id <> process_record.id) as day_date`,
        [wo, lot || null, opId,
         // 회차는 비워 보낸다. DB 가 (배치, 공정, 제품로트) 기준으로 센다 (0055).
         // 화면이 세면 "오늘 내 기록"만 보게 되어, 어제 한 공정을 오늘 다시
         // 하면 회차가 1 로 돌아간다 (2차 검수 결함 7).
         null, asked,
         me.id, rotation || null,
         // 설비 대장을 가리키는 참조. 종이에 찍힐 코드는 DB 가 그 시점의
         // 대장에서 떠 온다 (0032). 응용이 두 값을 각각 넣으면 언젠가 어긋난다
         refs[0] ?? null,
         refs.length > 1 ? refs.slice(1) : null,
         wd || null, started]);
    });

    bump(wo);
    if (put && put.day_no !== asked) {
      return {
        ok: true, day: put.day_no, message: '공정을 시작했습니다.',
        note: `작업일 ${put.work_date} 에 맞춰 ${put.day_no}일차에 넣었습니다. 고른 ${asked}일차는 다른 날입니다.`,
      };
    }
    /* 맞는 일차가 이미 마감됐거나 사이에 자리가 없어 고른 일차에 남았다 - 막지 않고 알린다 */
    if (put?.day_date && put.day_date !== put.work_date) {
      return {
        ok: true, day: put.day_no, message: '공정을 시작했습니다.',
        note: `${put.day_no}일차의 다른 기록(${put.day_date})과 작업일(${put.work_date})이 다릅니다. 맞는 일차가 이미 마감됐거나 자리가 없어 여기에 넣었습니다.`,
      };
    }
    return { ok: true, day: put?.day_no, message: '공정을 시작했습니다.' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/** 자재 투입. 로트를 고르고 수량은 패드로 넣는다 (S01). */
export async function issueMaterial(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await worker();
    const wo = String(form.get('work_order_id') ?? '');
    const picked = String(form.get('material_lot_id') ?? '');
    await withActor(me.id, async (db) => {
      /* «rs:품목» 은 그 품목의 연구용 시약 로트 - 없으면 만든다 (0198). 연구용 배치인지는 DB 가 본다 */
      const lot = await resolveLotId(db, picked);
      await db.rows(
        `insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
         values ($1,$2,$3,$4)`,
        [String(form.get('process_record_id') ?? ''), lot, Number(form.get('qty') ?? 0), me.id]);
    });
    bump(wo);
    return { ok: true, message: '자재를 기록했습니다.' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/**
 * 공정 마감 (S05).
 * 자재 구성표의 자재가 기록되지 않았으면 거부된다. 해당없음 사유를 넣으면 통과한다.
 * 종료 시각은 사람이 적은 값이다 - 비어 오면 지금 (0139 complete_process_at).
 */
export async function endRecord(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await worker();
    const wo = String(form.get('work_order_id') ?? '');
    const pr = String(form.get('process_record_id') ?? '');
    const reason = String(form.get('no_material_reason') ?? '').trim();
    const rework = String(form.get('rework_qty') ?? '').trim();
    const endRaw = String(form.get('ended_at') ?? '').trim();
    const ended = endRaw ? kstStamp(endRaw) : null;
    if (endRaw && !ended) return { error: '종료 시각을 다시 적으십시오' };

    const moved = await withActor(me.id, async (db) => {
      const [before] = await db.rows<{ day_no: number }>(
        `select day_no from process_record where id = $1`, [pr]);
      if (reason) {
        await db.rows(`update process_record set no_material_reason = $2 where id = $1`,
                      [pr, reason]);
      }
      if (rework) {
        await db.rows(`update process_record set rework_qty = $2 where id = $1`,
                      [pr, Number(rework)]);
      }
      await db.rows(`select complete_process_at($1, $2::timestamptz)`, [pr, ended]);
      /* 여러 날 공정은 마감이 끝나는 일차로 옮긴다 (0148) */
      const [after] = await db.rows<{ day_no: number }>(
        `select day_no from process_record where id = $1`, [pr]);
      return { from: before?.day_no, to: after?.day_no };
    });

    bump(wo);
    if (moved.to && moved.from && moved.to !== moved.from) {
      return { ok: true, day: moved.to, message: `공정을 마감했습니다. 끝난 날에 맞춰 ${moved.to}일차로 옮겼습니다.` };
    }
    return { ok: true, day: moved.to, message: '공정을 마감했습니다.' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/**
 * 제품 로트의 재단 이후 공정 건너뛰기 · 취소 (0149 · 사용자 2026-11-20 «멸균 선량 샘플같은건
 * 멸균을 따로 안하니까 멸균 제조기록은 스킵 가능하도록»). 판정은 DB 함수가 한다.
 */
export async function skipLot(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await worker();
    const wo = String(form.get('work_order_id') ?? '');
    const op = String(form.get('operation_id') ?? '');
    const lot = String(form.get('product_lot_id') ?? '');
    const why = String(form.get('reason') ?? '').trim();
    if (!why) return { error: '왜 건너뛰는지 고르십시오' };
    await withActor(me.id, (db) =>
      db.rows(`select skip_operation($1, $2, $3, $4)`, [wo, op, lot, why]));
    bump(wo);
    return { ok: true, message: '건너뛰었습니다.' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

export async function unskipLot(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await worker();
    const wo = String(form.get('work_order_id') ?? '');
    const skip = String(form.get('skip_id') ?? '');
    const why = String(form.get('reason') ?? '').trim();
    if (!why) return { error: '왜 취소하는지 고르십시오' };
    await withActor(me.id, (db) => db.rows(`select unskip_operation($1, $2)`, [skip, why]));
    bump(wo);
    return { ok: true, message: '건너뛰기를 취소했습니다.' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/**
 * 마감 전 기록의 일차 · 작업일 · 시작 · 종료 고치기 (0139 · 사용자 2026-11-20).
 *
 * 기록한 작업자 본인 · 생산관리자 · 시스템관리자. 판정은 DB 함수가 한다 - 누구인가,
 * 마감 전인가(옮길 일차도), 발행일 앞 · 미래 날짜인가. 비운 칸은 그대로 둔다.
 * 칸마다 정정 내역이 남고 감사추적에 사유가 남는다. 현장 화면과 배치 화면이 함께 쓴다.
 */
export async function fixRecord(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await worker();
    const pr = String(form.get('process_record_id') ?? '');
    const wo = String(form.get('work_order_id') ?? '');
    const dayRaw = String(form.get('day_no') ?? '').trim();
    const day = dayRaw ? Number(dayRaw) : null;
    if (day !== null && (!Number.isInteger(day) || day < 1)) return { error: '일차를 다시 고르십시오' };
    const wd = String(form.get('work_date') ?? '').trim() || null;
    if (wd && !/^\d{4}-\d{2}-\d{2}$/.test(wd)) return { error: '작업일을 다시 고르십시오' };
    const stRaw = String(form.get('started_at') ?? '').trim();
    const enRaw = String(form.get('ended_at') ?? '').trim();
    const st = stRaw ? kstStamp(stRaw) : null;
    const en = enRaw ? kstStamp(enRaw) : null;
    if ((stRaw && !st) || (enRaw && !en)) return { error: '시각을 다시 적으십시오' };
    const why = String(form.get('why') ?? '').trim();
    if (!why) return { error: '왜 고치는지 적으십시오' };

    const n = await withActor(me.id, (db) =>
      db.val<number>(
        `select fix_record_day($1, $2::int, $3::date, $4::timestamptz, $5::timestamptz, $6)`,
        [pr, day, wd, st, en, why]),
      { reason: `고침 · ${why}` });

    bump(wo);
    return { ok: true, message: `${n}칸을 고쳤습니다. 고친 내역은 배치 화면의 공정 기록에 남습니다.` };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/**
 * 일차 마감 (S04).
 *
 * (지시서, 일차, 작업자) 묶음이 잠기고 더 고칠 수 없다. 잠금 해제는 없다.
 * 누락은 다음 일차에 정정 기록으로 남긴다.
 *
 * ── 여기서 인쇄 기록을 만들지 않는다 ─────────────────────────────────────
 * 전에는 이 함수가 print_day_record 를 불러 대장에 1회차를 심었다. 종이는
 * 한 장도 나오지 않는데 회차만 소비되니, 실제로 프린터에서 나오는 첫 장이
 * 2회차가 되어 "재발행" 워터마크를 달고 나왔다 (2차 검수 결함 3).
 *
 * 마감과 인쇄는 다른 일이다. 마감은 "더 적을 것이 없다" 는 선언이고, 인쇄는
 * 종이가 나오는 일이다. 대장에는 실제 종이만 남아야 한다.
 *
 * 마감이 끝나면 곧바로 인쇄 화면으로 보낸다. 사람이 하는 조작은 전과 같고,
 * 그 화면이 열릴 때 1회차가 발행된다.
 */
export async function closeDay(_p: FormState, form: FormData): Promise<FormState> {
  let go = '';
  try {
    const me = await worker();
    const wo = String(form.get('work_order_id') ?? '');
    const day = Number(form.get('day_no') ?? 1);
    /*
     * 여러 날 공정 (0146 · 사용자 2026-11-20 «끝나는 일차로»). 진행 중 공정이 있으면 다음
     * 일차 · 그 작업일로 넘긴 뒤 마감한다. 한 트랜잭션이라 넘기기만 되고 마감이 안 되는 일은 없다.
     */
    const carry = String(form.get('carry_date') ?? '').trim();

    const moved = await withActor(me.id, async (db) => {
      const n = carry
        ? (await db.val<number>(`select carry_open_records($1,$2,$3,$4::date)`, [wo, day, me.id, carry])) ?? 0
        : 0;
      /* 이 일차에 넘긴 공정뿐이었으면 남은 기록이 없다 - 마감 · 발행할 것이 없으니 넘기기만 한다 */
      const left = await db.val<number>(
        `select count(*)::int from process_record
          where work_order_id = $1 and day_no = $2 and worker_id = $3`, [wo, day, me.id]);
      if (left) await db.rows(`select lock_day($1,$2,$3)`, [wo, day, me.id]);
      return { n, left };
    });

    bump(wo);
    if (!moved.left) {
      return { ok: true, message: `진행 중 공정 ${moved.n}건을 ${day + 1}일차로 넘겼습니다. ${day}일차에는 마감할 기록이 남지 않았습니다.` };
    }
    go = `/print/day-record/${wo}/${day}/${me.id}`;
  } catch (e) {
    return { error: dbMessage(e) };
  }

  /* redirect 는 예외를 던진다. try 안에 두지 않는다 */
  redirect(go);
}

/* ---------------------------------------------------------------------------
   재단 결과 기록 (현장)

   재단한 사람이 재단한 자리에서 형명별 수량을 적는다. 제조번호는 채번 규칙이
   만들고 유효기한은 이 시점 사용기간으로 고정된다 - 관리자 화면에서 부르던
   것과 같은 함수를 지나므로 결과가 갈라지지 않는다.

   "그 배치의 재단 공정을 기록하고 있는 사람인가"는 DB 가 본다
   (cut_product_lot_field). 응용 계층에서만 막은 건 검증이 아니다 (§1).
--------------------------------------------------------------------------- */
export async function cutAtField(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await worker();
    const wo = String(form.get('work_order_id') ?? '');
    const produced = Number(form.get('qty_produced') ?? 0);
    const sample = Number(form.get('qty_sample') ?? 0);

    if (!Number.isInteger(produced) || produced < 1) {
      return { error: '생산 수량을 입력하십시오' };
    }
    if (sample >= produced) {
      return { error: '샘플 수량이 생산 수량보다 적어야 합니다' };
    }

    const lot = await withActor(me.id, (db) =>
      /* 크기 메모는 «연구용 샘플 (형명 없음)» 로트만 받는다 - 필수 여부는 DB 가 본다 (0197) */
      db.val<string>(`select cut_product_lot_field($1,$2,$3,$4,$5::date,$6)`,
        [wo, String(form.get('item_id') ?? ''), produced, sample,
         String(form.get('manufactured_on') ?? '') || null,
         String(form.get('size_note') ?? '').trim() || null]));

    const lotNo = await withActor(me.id, (db) =>
      db.val<string>(`select lot_no from product_lot where id=$1`, [lot]));

    bump(wo);
    return {
      ok: true,
      message: `제조번호 ${lotNo} · 생산 ${produced}개 중 샘플 ${sample}개를 빼면 출하 가능 ${produced - sample}개입니다.`,
    };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/* ---------------------------------------------------------------------------
   자재 투입 정정 · 반납

   잘못 적은 투입을 종이에서 고치듯 고친다. 지우지 않는다 (§1). 원래 값은
   감사추적에 남고, 정정 사유는 기록지에 함께 찍힌다.

   누가 고칠 수 있는지와 언제까지 고칠 수 있는지는 DB 가 본다. 적은 사람만
   고칠 수 있고 (amend_material_issue), 인쇄해서 잠긴 뒤에는 못 고친다 (S04).
   응용 계층에서만 막은 건 검증이 아니다.
--------------------------------------------------------------------------- */
export async function amendIssue(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await worker();
    const wo = String(form.get('work_order_id') ?? '');
    const qty = Number(form.get('qty') ?? 0);
    const reason = String(form.get('reason') ?? '').trim();

    if (!Number.isFinite(qty) || qty <= 0) {
      return { error: '수량은 0보다 커야 합니다' };
    }
    if (!reason) return { error: '정정 사유를 입력해야 합니다' };

    await withActor(me.id, (db) =>
      db.rows(`select amend_material_issue($1,$2,$3)`,
        [String(form.get('id') ?? ''), qty, reason]));

    bump(wo);
    return { ok: true, message: `투입 수량을 ${qty}(으)로 정정했습니다. 원래 값은 기록에 남습니다.` };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

export async function returnIssue(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await worker();
    const wo = String(form.get('work_order_id') ?? '');
    const qty = Number(form.get('qty') ?? 0);
    const reason = String(form.get('reason') ?? '').trim();

    if (!Number.isFinite(qty) || qty <= 0) {
      return { error: '반납 수량은 0보다 커야 합니다' };
    }
    if (!reason) return { error: '반납 사유를 입력해야 합니다' };

    await withActor(me.id, (db) =>
      db.rows(`select return_material_issue($1,$2,$3)`,
        [String(form.get('id') ?? ''), qty, reason]));

    bump(wo);
    return { ok: true, message: `${qty}을(를) 원 로트로 반납했습니다. 투입 기록은 그대로 남습니다.` };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/* ---------------------------------------------------------------------------
   제조기록서 칸 (0132 · 사용자 2026-11-10 «제조기록서 상에 체크와 적어야 하는
   부분들은 모두 생산자가 체크 하거나 기록 할수 있도록»)

   읽기: 양식에 시스템 값과 적은 값을 얹은 모양. 쓰기: 칸 하나에 값 하나.
   누가 · 언제는 DB 가 정하고, 일차가 잠기면 DB 가 막는다 (S04).
--------------------------------------------------------------------------- */
/*
 * 한 공정에 양식이 둘 이상이면(본 기록서 + 별첨, 2026-11-12) docId 로 고른다. 비우면
 * 본 기록서. 그 지시의 판이 쓰는 양식이 아닌 docId 는 받지 않는다 - 아래 saveBrEntry 참고.
 */
export async function loadBrSheet(
  recordId: string, docId?: string | null,
): Promise<BrSheet | { error: string; noForm?: true }> {
  try {
    const me = await worker();
    const sheet = await withActor(me.id, (db) => brSheet(db, recordId, docId), { readOnly: false });
    /* 양식이 없는 것과 읽지 못한 것을 가른다 (전수 감사 L-02). 화면은 noForm 일 때만 «양식 없음» 으로 읽는다 */
    return sheet ?? { error: '이 공정에는 등록된 제조기록서 양식이 없습니다', noForm: true };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/*
 * why: 서명 칸(작업(검사)자 · 일자)을 고칠 때의 사유 (0140 · 사용자 2026-11-20). 기록한
 * 작업자가 아닌 계정이 고치거나 일자가 작업일과 다르면 DB 가 사유를 요구한다.
 * 그 칸이 서명 칸인지는 화면이 보낸 것을 믿지 않고 여기서 양식을 채워 가린다.
 */
export async function saveBrEntry(
  recordId: string, docId: string, field: string, value: string, why?: string,
): Promise<BrSheet | { error: string }> {
  try {
    const me = await worker();
    if (!/^p\d+t\d+r\d+c\d+$/.test(field)) return { error: '칸 자리가 올바르지 않습니다' };
    const v = String(value ?? '').slice(0, 2000);
    const reason = String(why ?? '').trim().slice(0, 500);
    let signKind: 'worker' | 'date' | null = null;
    let autoWo: string | null = null;
    const sheet = await withActor(me.id, async (db) => {
      /*
       * 그 지시의 제품표준서 판이 쓰는 양식에만 적는다 (br_form_in_scope · lib/br-scope).
       * 다른 공정 · 다른 판 양식의 칸이 이 기록에 붙으면 화면에도 종이에도 안 보이는 값이
       * 자료 식별자에만 들어간다. 트랜잭션 안이라 던지면 아무것도 남지 않는다.
       */
      if (!(await brFormOfRecord(db, recordId, docId))) throw new Error('이 공정의 제조기록서 양식이 아닙니다');
      /* 서명 칸인가 (0140). 지금 양식을 채워 그 자리의 칸을 본다. 못 채우면 판정 없이 적지 않는다 */
      const before = await brSheet(db, recordId, docId);
      if (!before || before.docId !== docId) throw new Error('이 공정의 제조기록서 양식이 아닙니다');
      for (const p of before.pages) for (const t of p.tables) for (const r of t.rows)
        /* 확인자 · 확인일자(ck)는 서명 고침이 아니다 - 확인하는 사람이 적는 칸이라 사유를 묻지 않는다 */
        for (const c of r.cells) if (c.id === field && c.sg && !c.ck) signKind = c.sg;
      /* 감사추적의 사유 칸에도 남긴다. 적기 전에 세워야 그 줄에 붙는다 */
      if (signKind && reason) {
        await db.rows(`select set_config('app.change_reason', $1, true)`, [`서명 고침 · ${reason}`]);
      }
      await db.rows(
        `insert into br_entry (process_record_id, doc_id, field, value, entered_by, sign, why)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (process_record_id, doc_id, field)
           /* 작업자가 다시 적으면 그 칸은 작업자 것이다 - 관리자 정정(forced · 0155) 표시를 걷는다 */
           do update set value = excluded.value, sign = excluded.sign, why = excluded.why, forced = false`,
        [recordId, docId, field, v, me.id, signKind, signKind ? reason || null : null]);
      /*
       * 적으면 바로 투입 (사용자 2026-12-03 «넣고 자동으로도»). 이 칸으로 원액 관리번호와 양이 다 적혔으면
       * 단추를 기다리지 않고 넣는다 - 고르는 조건은 lib/auto-issue 머리말.
       */
      const after = await brSheet(db, recordId, docId);
      const auto = await autoIssueWritten(db, me.id, recordId, after?.unissued);
      if (!auto.length) return after;
      autoWo = (await db.val<string>(`select work_order_id::text from process_record where id = $1`, [recordId])) ?? null;
      const again = await brSheet(db, recordId, docId);
      return again && { ...again, autoIssued: auto };
    }, { reason: v ? '제조기록서 칸 적음' : '제조기록서 칸 비움' });
    if (autoWo) bump(autoWo);
    return sheet ?? { error: '제조기록서를 다시 읽지 못했습니다' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/* ---------------------------------------------------------------------------
   시각 칸에 쓴 설비 (0179 · 사용자 2026-11-27 «시간을 기입할때 … 해당 공정에 사용되는 장비 리스트를
   같이 띄우고 안썼으면 안쓰고, 썼으면 장비를 같이 클릭해서 전산상에는 기록을 쌓는거지»)

   빈 묶음은 «설비 안 씀». 종이에 찍지 않고 원가 · 설비 가동시간 셈에만 쓴다 - 그래서 마감(인쇄)한 일차에도
   붙일 수 있다. 고를 수 있는 설비는 그 공정에 걸린 설비와 이 기록에 쓴 설비다 (화면이 내놓는 것과 같다).
--------------------------------------------------------------------------- */
export async function setTimeEquipment(
  recordId: string, docId: string, field: string, equipmentIds: string[],
): Promise<BrSheet | { error: string }> {
  try {
    const me = await worker();
    if (!/^p\d+t\d+r\d+c\d+$/.test(field)) return { error: '칸 자리가 올바르지 않습니다' };
    const ids = [...new Set((Array.isArray(equipmentIds) ? equipmentIds : []).map(String))].slice(0, 20);
    const sheet = await withActor(me.id, async (db) => {
      if (!(await brFormOfRecord(db, recordId, docId))) throw new Error('이 공정의 제조기록서 양식이 아닙니다');
      if (ids.length) {
        const ok = await db.val<boolean>(
          `select bool_and(x = any(
                    array(select oe.equipment_id from operation_equipment oe
                            join process_record pr on pr.operation_id = oe.operation_id where pr.id = $1)
                    || array(select v.equipment_id from v_process_equipment v where v.process_record_id = $1)))
             from unnest($2::uuid[]) x`, [recordId, ids]);
        if (!ok) throw new Error('이 공정에 걸린 설비가 아닙니다');
      }
      await db.rows(
        `insert into br_time_equipment (process_record_id, doc_id, field, equipment_ids, set_by)
         values ($1, $2, $3, $4::uuid[], $5)
         on conflict (process_record_id, doc_id, field) do update set equipment_ids = excluded.equipment_ids`,
        [recordId, docId, field, ids, me.id]);
      return brSheet(db, recordId, docId);
    }, { reason: ids.length ? '시각 줄에 쓴 설비' : '시각 줄 설비 안 씀' });
    return sheet ?? { error: '제조기록서를 다시 읽지 못했습니다' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/* ---------------------------------------------------------------------------
   기록서 중심 화면 (사용자 2026-11-11 «작업 시작하면 제조기록서가 바로 뜨고 거기에서
   장비 시약 이런게 다 입력 가능한 형태로»)

   기기번호 칸과 부여로트번호 칸은 br_entry 가 아니라 그 기록 자체를 고친다.
   종이에 찍히는 값은 늘 공정 기록과 투입 기록에서 오므로, 칸은 입구일 뿐이다.
   누가 · 언제 · 잠금(S04) · 남의 기록은 DB 가 본다.
--------------------------------------------------------------------------- */

/** 이 기록에 쓴 설비를 통째로 바꾼다. 첫 설비가 equipment_ref, 나머지가 extra (0133) */
export async function setRecordEquipment(
  recordId: string, woId: string, refs: string[], docId?: string | null,
): Promise<BrSheet | { error: string }> {
  try {
    const me = await worker();
    const list = [...new Set((refs ?? []).map((x) => String(x).trim()).filter(Boolean))];
    const sheet = await withActor(me.id, async (db) => {
      await db.rows(
        `update process_record set equipment_ref = $2::uuid, extra_equipment_refs = $3::uuid[]
          where id = $1`,
        [recordId, list[0] ?? null, list.length > 1 ? list.slice(1) : null]);
      /* 별첨의 기기번호 칸도 같은 공정 기록의 설비다. 고친 양식을 그대로 다시 보인다 */
      return brSheet(db, recordId, docId);
    }, { reason: '공정 기록 설비 고침 (제조기록서 기기번호 칸)' });
    bump(woId);
    return sheet ?? { error: '제조기록서를 다시 읽지 못했습니다' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/** 부여로트번호 칸에서 자재 투입을 적는다. issueMaterial 과 같은 길 (S01) */
export async function issueFromSheet(
  recordId: string, woId: string, lotId: string, qty: number, docId?: string | null,
): Promise<BrSheet | { error: string }> {
  try {
    const me = await worker();
    if (!lotId) return { error: '자재 로트를 고르십시오' };
    if (!Number.isFinite(qty) || qty <= 0) return { error: '투입 수량을 적으십시오' };
    const sheet = await withActor(me.id, async (db) => {
      /* 기록서 로트 고르기도 «rs:품목» 을 낸다 (0198 · 최종 검토 I-2) */
      await db.rows(
        `insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
         values ($1,$2,$3,$4)`, [recordId, await resolveLotId(db, lotId), qty, me.id]);
      return brSheet(db, recordId, docId);
    });
    bump(woId);
    return sheet ?? { error: '제조기록서를 다시 읽지 못했습니다' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/*
 * 기록서대로 투입 (사용자 2026-12-02 «0.8L PBS 쓴다고 기입하는데.. 왜 사용량 정보가 없다고 함?»).
 * 기록서 칸에 적었는데 투입이 없는 로트(0194 br_unissued_lots)를, 본 기록서 세부공정 줄에서 고른 양
 * («0.8 L, 1개» → 0.8 L · lib/br-form writtenQty)으로 넣는다. 양은 화면이 보낸 것을 믿지 않고 지금
 * 기록서에서 다시 읽는다. 넣는 길은 issueMaterial 과 같은 insert 다 - 본인 기록(trg_issue_own_record) ·
 * 잠긴 일차(S04) · 잔량 차감 · 장입한 원재료 로트(0203)를 DB 가 본다. 기한 경과는 검토가 짚는다(§2).
 */
export async function issueAsWritten(
  recordId: string, woId: string, lotId: string, docId?: string | null,
): Promise<BrSheet | { error: string }> {
  try {
    const me = await worker();
    const sheet = await withActor(me.id, async (db) => {
      const now = await brSheet(db, recordId, docId);
      const u = now?.unissued?.find((x) => x.lot_id === lotId);
      if (!u) throw new Error('이미 투입했거나 기록서에 적지 않은 로트입니다');
      if (!u.qty) throw new Error('기록서에서 양을 읽지 못했습니다. «자재 기록» 으로 투입을 남기십시오');
      /* 감사추적에 그 양이 어느 칸 글에서 왔는지 남긴다 */
      await db.rows(`select set_config('app.change_reason', $1, true)`,
        [`기록서대로 투입 · ${u.item_name} ${u.lot_no} «${u.text ?? ''}»`]);
      await db.rows(
        `insert into material_issue (process_record_id, material_lot_id, qty, issued_by)
         values ($1,$2,$3,$4)`, [recordId, lotId, u.qty, me.id]);
      return brSheet(db, recordId, docId);
    });
    bump(woId);
    return sheet ?? { error: '제조기록서를 다시 읽지 못했습니다' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/**
 * 일차 마감 전에 기록서 빈 칸을 센다 (UI/UX 검수 2026-11-11). 막지 않는다 - 알린다.
 * 조건부 칸(해당할 때만)은 세지 않는다. 한 공정에 양식이 둘 이상이면 본 기록서와
 * 적기 시작한 별첨을 합쳐 센다 (2026-11-12 · lib/br-sheet 머리말).
 */
/**
 * 일차 마감 전에 보일 빈 칸 (사용자 2026-11-20 «해당 제조기록서 어디가 작성이 안되었는지도 알려줬어야»).
 * 공정마다 · 양식마다 아직 적지 않은 꼭 적을 칸의 이름. 원액 로트를 따르는 별첨(PBS 제조기록서)도
 * 함께 - 그 별첨은 이 배치가 아니라 그 원액 로트 화면에서 적으므로 로트를 같이 알린다.
 */
export interface DayGap {
  op: string;
  forms: { label: string; missing: string[]; lot?: { id: string; no: string } }[];
}
/* 조회가 실패하면 null - 빈 칸이 없다는 뜻(빈 배열)과 가른다 (전수 감사 F-08) */
export async function dayGaps(
  woId: string, day: number,
): Promise<DayGap[] | null> {
  try {
    const me = await worker();
    return await withActor(me.id, async (db) => {
      const recs = await db.rows<{ id: string; name: string; attempt: number }>(
        `select pr.id, o.name, pr.attempt from process_record pr
           join dmr_operation o on o.id = pr.operation_id
          where pr.work_order_id = $1 and pr.day_no = $2 and pr.worker_id = $3
          order by o.seq, pr.attempt`, [woId, day, me.id]);
      const out: DayGap[] = [];
      for (const r of recs) {
        const sh = await brSheet(db, r.id);
        if (!sh) continue;
        const forms = sh.forms
          .filter((f) => (f.inUse || f.lot) && (f.missing?.length ?? 0) > 0)
          .map((f) => ({ label: f.label, missing: f.missing ?? [], lot: f.lot }));
        const name = chem(r.name);
        if (forms.length) out.push({ op: r.attempt > 1 ? `${name} ${r.attempt}회차` : name, forms });
      }
      return out;
    });
  } catch (e) {
    /* 전에는 빈 배열을 돌려 «빈 칸 없음» 처럼 보였다 (F-08). 문장은 서버 기록에 남긴다 */
    console.error('dayGaps', woId, day, e);
    return null;
  }
}

/* ---------------------------------------------------------------------------
   라벨 출력 수량 (0186 · 사용자 2026-11-30 «매번 라벨 프린트 수량을 적을수 있도록» ·
   «리본은 라벨 출력량에 따라 소비를 계측»)

   공정 기록마다 출력한 라벨 장수를 적는다. 리본은 DB 가 그 장수로 재고에서 줄인다
   (재고 증감 · 조정 · 사유 '라벨 출력'). 제조기록서에는 나가지 않는다. 잘못 적으면 지우고
   다시 적는다 - 지우면 줄인 리본이 돌아간다. 지우기는 적은 사람과 관리자만.
--------------------------------------------------------------------------- */
export async function recordLabelPrint(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await worker();
    const wo = String(form.get('work_order_id') ?? '');
    const pr = String(form.get('process_record_id') ?? '');
    const label = String(form.get('label_item_id') ?? '');
    const qty = Number(form.get('qty') ?? 0);
    if (!label) return { error: '출력한 라벨을 고르십시오' };
    if (!Number.isInteger(qty) || qty <= 0) return { error: '출력 수량은 1 이상의 정수로 적으십시오' };
    if (qty > 100_000) return { error: '출력 수량이 너무 큽니다. 장수를 확인하십시오' };

    const r = await withActor(me.id, async (db) => {
      const ok = await db.val<boolean>(
        `select exists (select 1 from process_record where id = $1 and work_order_id = $2)`, [pr, wo]);
      if (!ok) throw new Error('공정 기록을 찾을 수 없습니다');
      return db.one<{ code: string; ribbon_qty: string | null; consumes: boolean }>(
        `insert into label_print (process_record_id, label_item_id, qty, recorded_by)
         values ($1, $2, $3, $4)
         returning (select code from item where id = label_item_id) as code, ribbon_qty::text,
                   (select print_consumes from item where id = label_item_id) as consumes`,
        [pr, label, qty, me.id]);
    });
    bump(wo);
    const what = [r?.ribbon_qty ? '리본' : null, r?.consumes ? '라벨' : null].filter(Boolean).join(' · ');
    return {
      ok: true,
      message: `${r?.code ?? '라벨'} ${qty.toLocaleString('ko-KR')}장 출력을 적었습니다.`
        + (what ? ` ${what} 재고를 그만큼 줄였습니다.` : ' 리본 양을 셀 수 없어 재고는 그대로입니다.'),
    };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

export async function deleteLabelPrint(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await worker();
    const wo = String(form.get('work_order_id') ?? '');
    const id = String(form.get('id') ?? '');
    /* 왜 지우는지 사람이 적는다 (전수 감사 F-09) */
    const why = String(form.get('reason') ?? '').trim();
    if (!why) return { error: '왜 지우는지 적으십시오' };
    const n = await withActor(me.id, async (db) => {
      const row = await db.one<{ recorded_by: string }>(
        `select lp.recorded_by from label_print lp join process_record pr on pr.id = lp.process_record_id
          where lp.id = $1 and pr.work_order_id = $2`, [id, wo]);
      if (!row) throw new Error('라벨 출력 기록을 찾을 수 없습니다');
      if (row.recorded_by !== me.id && !isAdmin(me.roles)) throw new Error('적은 사람이나 관리자만 지울 수 있습니다');
      return (await db.rows(`delete from label_print where id = $1 returning id`, [id])).length;
    }, { reason: `라벨 출력 기록 지움 · ${why}` });
    bump(wo);
    return n ? { ok: true, message: '라벨 출력 기록을 지웠습니다. 줄였던 재고는 돌아갔습니다.' } : { error: '이미 지워졌습니다' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}
