'use server';

import { revalidatePath } from 'next/cache';
import { withActor, dbMessage } from '@/lib/db';
import { requireUser, hasRole } from '@/lib/session';
import { MOVEMENT_TYPES, type FormState } from '@/lib/forms';
import { BOM_BASIS_SQL } from '@/lib/min-stock';
import { poEditValues, PO_EDIT_SQL, type PriceBasis } from '@/lib/po-edit';

async function mgr() {
  const user = await requireUser();
  if (!hasRole(user, 'SYS_ADMIN', 'PROD_MGR')) {
    throw new Error('생산관리자 또는 시스템관리자만 자재를 관리할 수 있습니다');
  }
  return user;
}

/*
 * 원액 제조는 현장 작업자도 한다 (사용자 2026-11-25 «현장에서 작업자도»). 작업표준서 WS-DX2401-03 의
 * 준비 «20X PBS 제조(필요 시)» 는 알칼리 처리를 하는 사람이 한다. 다른 자재 관리는 그대로 관리자만.
 */
async function solutionMaker() {
  const user = await requireUser();
  if (!hasRole(user, 'SYS_ADMIN', 'PROD_MGR', 'WORKER')) {
    throw new Error('원액은 작업자 · 생산관리자 · 시스템관리자가 만듭니다');
  }
  return user;
}

const txt = (v: FormDataEntryValue | null) => {
  const s = String(v ?? '').trim();
  return s === '' ? null : s;
};
const bump = () => {
  revalidatePath('/material');
  revalidatePath('/material/movement');
  revalidatePath('/production/solution');   // 원액 제조 (메뉴 위치 감사 2026-12-18)
  revalidatePath('/material/stock');
  revalidatePath('/material/orders');
  revalidatePath('/material/overview');
  revalidatePath('/');
};

/* ---------------------------------------------------------------------------
   자재 입고 (수입검사 등록)

   S01  로트번호는 채번 규칙으로 만든다. 응용에서 조합하지 않는다
   S02  성적서 번호는 필수다. 공란도 공백 문자열도 저장되지 않는다

   구매 단위로 받은 수량을 환산 계수로 사용 단위에 맞춰 넣는다 (§4.2).
   재고 · 불출 · 단가는 전부 사용 단위 기준이다.
--------------------------------------------------------------------------- */
/* ---------------------------------------------------------------------------
   숫자로 읽되, 숫자가 아니면 숫자가 아니라고 한다 (4차 감사 G3)

   Number('') 은 0 이고 Number('abc') 는 NaN 이다. 그 NaN 이 pg 로 가면
   'NaN' 문자열이 되고, **PostgreSQL numeric 은 NaN 을 받는다.**
   qty > 0 같은 검사는 NaN 에서 참이 아니므로 대개 걸리지만, 검사가 없는
   칸(단가 등)에는 그대로 들어간다. 그 뒤 합계가 전부 NaN 이 된다.

   여기서 막는다. 빈 값과 잘못된 값을 가려 말한다.
--------------------------------------------------------------------------- */
function num(v: FormDataEntryValue | null, label: string): number {
  const raw = String(v ?? '').trim().replace(/,/g, '');
  if (raw === '') throw new Error(`${label}을(를) 입력하십시오`);
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${label}은(는) 숫자로 적으십시오`);
  return n;
}

/** 비워도 되는 숫자. 비면 null */
function numOrNull(v: FormDataEntryValue | null, label: string): number | null {
  const raw = String(v ?? '').trim();
  if (raw === '') return null;
  return num(v, label);
}

/* ---------------------------------------------------------------------------
   자재 로트의 오기를 고친다 (5차 감사 A1 · 사용자 결정 2026-09-02)

   입고 등록이 유일한 입구였고 출구가 없었다. `material_lot_coa_once` 가 여덟
   열을 잠그고 화면에도 고치는 자리가 없어, 한 글자를 틀리면 영구히 되돌릴 수
   없었다. 현장의 유일한 대처는 같은 자재를 다른 로트번호로 다시 등록하는
   것이었고, 그러면 재고가 둘로 갈라진다.

   여기서 손대지 않는 것 - 사내 로트번호 · 품목 · 공급자 · 입고 수량.
   DB 도 같은 넷을 막는다 (0090). 응용에서만 막은 건 검증이 아니다 (§1-2).

   판정하지 않는다. 무엇이 옳은 값인지 정하지 않고 고쳐 쓸 자리를 낼 뿐이며,
   왜 고쳤는지와 이전 값은 감사추적에 남는다 (§5 · audit_log.reason).
--------------------------------------------------------------------------- */
export async function amendMaterialLot(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const id = String(form.get('id') ?? '');
    const coa = String(form.get('coa_no') ?? '').trim();
    const coaDate = String(form.get('coa_date') ?? '').trim();
    const supplierLot = String(form.get('supplier_lot_no') ?? '').trim();
    const reason = String(form.get('reason') ?? '').trim();

    if (!id) return { error: '어느 로트인지 알 수 없습니다' };
    if (!coa) return { error: '성적서 번호는 비울 수 없습니다' };
    if (!coaDate) return { error: '성적서 일자를 입력하십시오' };
    if (!supplierLot) return { error: '공급자 로트번호를 입력하십시오' };
    if (!reason) return { error: '왜 고치는지 적으십시오' };

    const lotNo = await withActor(me.id, async (db) => {
      await db.rows(
        /*
         * 합격판정일자도 고칠 수 있게 둔다. 로트번호는 이미 굳어 있어
         * (material_lot_coa_once) 고쳐도 번호는 그대로다 - 그래도 **적힌
         * 날짜는 참이어야 한다.** 틀린 채로 두면 종이와 시스템이 갈라진다.
         * 바뀐 사실과 이전 값은 감사추적에 남는다 (§1).
         */
        `update material_lot
            set coa_no = $2, coa_date = $3::date, supplier_lot_no = $4,
                thickness_band = $5, expiry_date = $6::date,
                location = $7, unit_price = $8, qc_passed_on = $9::date
          where id = $1`,
        [id, coa, coaDate, supplierLot,
         txt(form.get('thickness_band')),
         txt(form.get('expiry_date')),
         txt(form.get('location')),
         numOrNull(form.get('unit_price'), '단가'),
         txt(form.get('qc_passed_on'))]);
      return db.val<string>(`select lot_no from material_lot where id = $1`, [id]);
    }, { reason: `자재 로트 정정 · ${reason}` });

    bump();
    return {
      ok: true,
      message: `${lotNo} 을(를) 고쳤습니다. 이미 인쇄된 자재 라벨은 바뀌지 않습니다.`,
    };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/**
 * 자재 로트 지우기 (0124 · 사용자 지시 2026-11-09 «삭제 막힌 것 다 풀고 Log 는 남게»).
 *
 * 로트번호는 고쳐 쓸 수 없으므로(0052) 잘못 매겨진 번호는 지우고 다시 입고하는 수밖에
 * 없다. 지운 행은 지우기 전 값 그대로 감사추적에 남는다. 배치에 투입됐거나 라벨을
 * 인쇄한 로트는 그 기록이 가리키고 있어 외래키가 막는다 - 화면도 투입된 로트에는
 * 단추를 내지 않는다.
 */
export async function deleteMaterialLot(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const id = String(form.get('id') ?? '');
    /* 왜 지우는지 사람이 적는다 - 감사추적에 남는다 (전수 감사 F-09) */
    const why = String(form.get('reason') ?? '').trim();
    if (!why) return { error: '왜 지우는지 적으십시오' };
    const lotNo = await withActor(me.id, (db) =>
      db.val<string>(`delete from material_lot where id = $1 returning lot_no`, [id]),
      { reason: `자재 로트 지우기 · ${why}` });
    if (!lotNo) return { error: '로트를 찾을 수 없습니다' };
    bump();
    return { ok: true, message: `${lotNo} 을(를) 지웠습니다. 지운 내용은 감사추적에 남았습니다.` };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

export async function receiveMaterial(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const itemId = String(form.get('item_id') ?? '');
    const purchaseQty = num(form.get('purchase_qty'), '구매 수량');

    const result = await withActor(me.id, async (db) => {
      const item = await db.one<{ code: string; name: string; conversion: string; usage_uom: string }>(
        `select code, name, conversion, usage_uom from item where id = $1`, [itemId]);
      if (!item) throw new Error('품목을 찾을 수 없습니다');

      const usageQty = purchaseQty * Number(item.conversion);

      /*
       * 로트번호는 **합격판정일자**로 만든다 (0097 · 사용자 결정 2026-09-07).
       * 사내 번호 체계가 `R{YYMMDD}-{일련}` 이고 그 날짜가 서면 합격 판정의
       * 날짜다. 등록하는 날이 아니다 - 판정 서류가 며칠 늦게 와도 번호는
       * 판정일로 서야 한다.
       *
       * 시스템이 판정하지 않는다 (§1). 품질팀이 서면으로 받은 결과의 날짜를
       * 옮겨 적을 뿐이고, 그 값이 번호에 쓰인다.
       */
      const qcOn = String(form.get('qc_passed_on') ?? '').trim();
      if (!qcOn) throw new Error('합격판정일자를 입력하십시오. 로트번호가 이 날짜로 만들어집니다');

      /*
       * 라벨에 이미 붙인 사내 번호가 있으면 그 번호를 쓴다 (사용자 지시 2026-11-09
       * «라벨에 맞춰»). 종이 기록서와 실물이 그 번호로 움직이고 있으므로 DHR 이
       * 따라간다. 겹치면 lot_no 의 unique 가 막는다. 비우면 채번 규칙이 만든다.
       */
      const manual = String(form.get('lot_no') ?? '').trim();
      if (manual && await db.val<boolean>(
        `select exists (select 1 from material_lot where lot_no = $1)`, [manual])) {
        throw new Error(`${manual} 은(는) 이미 있는 로트번호입니다`);
      }
      const lotNo = manual || await db.val<string>(
        `select next_number('MATERIAL_LOT', $1, $2::date)`, [itemId, qcOn]);

      /* 라벨 인쇄로 이어 가려면 새 로트의 id 가 있어야 한다 (UI/UX 검수 2026-11-11) */
      const id = await db.val<string>(
        `insert into material_lot (item_id, lot_no, supplier_id, supplier_lot_no,
           purchase_order_id, coa_no, coa_date, received_at, registered_by,
           qty_received, qty_available, unit_price, expiry_date, location, thickness_band,
           qc_passed_on, order_qty)
         values ($1,$2,$3,$4,$5,$6,$7::date,$8::timestamptz,$9,$10,$10,$11,$12::date,$13,$14,
                 $15::date, $16)
         returning id`,
        /*
         * 성적서 · 공급자 로트는 비면 비운 채로 보낸다 (0144). 로트를 기록하는 품목이면
         * DB 가 S02 로 막고, 로트 없이 쓰는 소모품이면 그대로 들어간다.
         */
        [itemId, lotNo,
         String(form.get('supplier_id') ?? ''),
         txt(form.get('supplier_lot_no')),
         txt(form.get('purchase_order_id')),
         txt(form.get('coa_no')),
         txt(form.get('coa_date')),
         String(form.get('received_at') ?? '') + 'T00:00:00+09:00',
         me.id, usageQty,
         numOrNull(form.get('unit_price'), '단가'),
         txt(form.get('expiry_date')),
         txt(form.get('location')),
         txt(form.get('thickness_band')),
         qcOn,
         /*
          * 받은 양 (발주 단위 · 0226). kg 으로 낸 발주에 붙인 입고만 칸이 있다. 그 값으로 발주가 마감되고,
          * 단가를 비우면 DB 가 발주 금액 ÷ 발주 kg x 받은 kg ÷ 장 수로 채운다 (trg_ml_order_price)
          */
         numOrNull(form.get('order_qty'), '받은 양')]);

      /*
       * 발주 상태는 여기서 안 건드린다 (0102).
       *
       * 전에는 수량과 상관없이 RECEIVED 로 넘겼다. 300개 발주에 100개만
       * 들어와도 발주가 통째로 닫혀, 두 번째 입고를 그 발주에 못 붙이고
       * 최소 재고선 알림도 남은 미입고분을 못 셌다.
       *
       * 이제 `material_lot` 트리거가 입고 누계로 정한다. 같은 것을 두 곳에서
       * 정하면 갈라진다 (§10).
       */
      return { id, lotNo, usageQty, uom: item.usage_uom, code: item.code };
    });

    bump();
    return {
      ok: true,
      message: `${result.code} 로트 ${result.lotNo} 등록. ` +
               `재고에 ${result.usageQty} ${result.uom} 들어갔습니다.`,
      /*
       * 입고 뒤 라벨로 가는 길 (UI/UX 검수 2026-11-11). 라벨은 입고 시점에 붙이는데
       * (§7), 전에는 목록에서 그 로트를 다시 찾아 «인쇄» 를 눌러야 했다. 원액 제조와
       * 같은 꼴이다.
       */
      href: result.id ? `/print/label/${result.id}` : undefined,
    };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

export async function createOrder(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const orderedAt = String(form.get('ordered_at') ?? '');
    /*
     * 발주번호는 채번 규칙이 발주일 기준으로 매긴다 (0163 · 사용자 2026-11-25 «채번 규칙으로»).
     * 적어 넣었으면 그 번호를 쓴다 - 공급자가 정한 번호를 따라야 할 때.
     */
    const typed = String(form.get('po_no') ?? '').trim();
    /*
     * 발주 단위 · 총액 (0170 · 사용자 2026-11-26). 수량은 고른 단위로 받고, 사용 단위가 아니면
     * «1 발주 단위 = 몇 사용 단위» 를 함께 받아 qty(사용 단위)를 셈한다. 입고 누계 · 미입고는
     * qty 로 센다.
     */
    const orderQty = num(form.get('qty'), '수량');
    const usageUom = String(form.get('usage_uom') ?? '').trim();
    const orderUom = String(form.get('order_uom') ?? '').trim();
    const foreign = orderUom !== '' && orderUom !== usageUom;
    const factor = foreign ? num(form.get('factor'), `1 ${orderUom} 의 ${usageUom || '사용 단위'} 수`) : 1;
    if (!(factor > 0)) throw new Error(`1 ${orderUom} 이 ${usageUom} 로 얼마인지 0 보다 크게 넣으십시오`);
    const usageQty = Number((orderQty * factor).toFixed(6));
    const total = numOrNull(form.get('total_amount'), '총액');
    /*
     * 단가는 발주 단위(예: 원 / kg)로도 적는다 (사용자 2026-12-18 «단가가 1g 당 단가로 들어가는거 같은데»).
     * DB 에는 지금처럼 사용 단위 당 값으로 넣는다 - 원가 · 입고 창이 그 값을 읽는다.
     * 단가를 비우고 총액만 적으면 총액 ÷ 사용 단위 수량을 단가로 적는다 (원가 셈이 단가를 읽는다)
     */
    const typedPrice = numOrNull(form.get('unit_price'), '단가');
    const price = typedPrice != null
      ? (foreign && form.get('price_basis') === 'order' ? Number((typedPrice / factor).toFixed(6)) : typedPrice)
      : (total != null && usageQty > 0 ? Number((total / usageQty).toFixed(4)) : null);
    const poNo = await withActor(me.id, async (db) => {
      const no = typed || (await db.val<string>(
        `select next_number('PURCHASE_ORDER', null, $1::date)`, [orderedAt]));
      await db.rows(
        `insert into purchase_order (po_no, item_id, supplier_id, qty, unit_price,
           ordered_at, expected_at, ordered_by, total_amount, order_qty, order_uom)
         values ($1,$2,$3,$4,$5,$6::date,$7::date,$8,$9,$10,$11)`,
        [no, String(form.get('item_id') ?? ''), String(form.get('supplier_id') ?? ''),
         usageQty, price,
         orderedAt, txt(form.get('expected_at')), me.id,
         total, foreign ? orderQty : null, foreign ? orderUom : null]);
      return no;
    });
    bump();
    return { ok: true, message: `발주 ${poNo}를 등록했습니다.` };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/*
 * 발주 고치기 (사용자 2026-12-18 «단가 수정기능이 필요한데 발주 에 대해서»). 셈은 lib/po-edit.ts.
 * 이은 입고 로트 단가 · 발주 상태는 DB 트리거가 따라 맞춘다 (0205 · 0226). 사유는 감사추적에 남는다.
 */
export async function updateOrder(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const id = String(form.get('id') ?? '');
    const why = String(form.get('reason') ?? '').trim();
    if (!why) return { error: '왜 고치는지 적으십시오' };
    const basis: PriceBasis = form.get('price_basis') === 'order' ? 'order' : 'usage';
    const input = {
      qty: num(form.get('qty'), '수량'),
      price: numOrNull(form.get('unit_price'), '단가'),
      basis,
      total: numOrNull(form.get('total_amount'), '총액'),
    };
    const docAmount = numOrNull(form.get('doc_amount'), '발주서 금액');
    const done = await withActor(me.id, async (db) => {
      const now = await db.rows<{ qty: string; order_qty: string | null; status: string }>(
        `select qty, order_qty, status from purchase_order where id = $1 for update`, [id]);
      if (!now.length) throw new Error('그 발주를 찾지 못했습니다');
      if (now[0].status === 'CANCELLED') throw new Error('취소한 발주입니다. 취소를 되돌린 뒤 고치십시오');
      const v = poEditValues(
        { qty: Number(now[0].qty), order_qty: now[0].order_qty == null ? null : Number(now[0].order_qty) }, input);
      return db.rows<{ po_no: string; status: string }>(PO_EDIT_SQL,
        [id, v.qty, v.order_qty, v.unit_price, v.total_amount, txt(form.get('expected_at')),
         txt(form.get('doc_no')), txt(form.get('doc_on')), docAmount, txt(form.get('doc_note'))]);
    }, { reason: `발주 고침 · ${why}` });
    if (!done.length) return { error: '바꿀 것이 없습니다. 적은 값이 지금과 같습니다' };
    bump();
    revalidatePath('/board');
    return { ok: true, message: `${done[0].po_no}를 고쳤습니다. 이 발주로 들어온 로트의 단가도 따라 맞췄습니다 (로트에서 따로 고친 단가는 그대로).` };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

export async function cancelOrder(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    /* 왜 취소하는지 사람이 적는다 (전수 감사 F-09). 0행이면 «했습니다» 라고 하지 않는다 (F-07) */
    const why = String(form.get('reason') ?? '').trim();
    if (!why) return { error: '왜 취소하는지 적으십시오' };
    const done = await withActor(me.id, (db) =>
      db.rows(`update purchase_order set status='CANCELLED' where id=$1 and status <> 'CANCELLED' returning id`,
              [String(form.get('id') ?? '')]), { reason: `발주 취소 · ${why}` });
    if (!done.length) return { error: '바꿀 것이 없습니다. 이미 취소한 발주입니다' };
    bump();
    return { ok: true, message: '발주를 취소했습니다. 기록은 남습니다.' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/*
 * 취소한 발주 되돌리기 (0189 · 사용자 2026-11-30 «내가 잘못해서 차트라벨 발주 취소했는데.. 이거 취소한걸 되돌리는
 * 기능도 있으면 좋겠는데?»). 발주중으로 돌리고 받은 양으로 상태를 다시 센다 - 셈은 DB 함수 restore_po 가 한다.
 */
export async function restoreOrder(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const st = await withActor(me.id, (db) =>
      db.val<string>(`select restore_po($1)`, [String(form.get('id') ?? '')]));
    bump();
    return {
      ok: true,
      message: st === 'RECEIVED' ? '취소를 되돌렸습니다. 다 받은 발주라 입고 완료로 돌아갑니다.' : '취소를 되돌렸습니다. 다시 발주중입니다.',
    };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/* 재고 증감. 반납 · 폐기 · 조정 (§4.7) */
export async function moveStock(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const type = String(form.get('type') ?? '');
    /* 화면이 내는 넷만 받는다 - 원액 원료(SOLUTION) · 장입(BATCH_LOAD) 같은 시스템 줄은 그 자리의 함수만 쓴다 (연결 감사 1-17) */
    if (!MOVEMENT_TYPES.some((m) => m.code === type)) return { error: '증감 종류를 고르십시오' };
    const raw = num(form.get('qty'), '수량');
    const qty = type === 'RETURN' ? Math.abs(raw)
              : type === 'ADJUSTMENT' ? raw
              : -Math.abs(raw);

    await withActor(me.id, (db) =>
      db.rows(
        `insert into stock_movement (material_lot_id, type, qty, work_order_id,
           reason_code, reason_detail, registered_by)
         values ($1,$2::movement_type,$3,$4,$5,$6,$7)`,
        [String(form.get('material_lot_id') ?? ''), type, qty,
         txt(form.get('work_order_id')),
         String(form.get('reason_code') ?? '기타'),
         txt(form.get('reason_detail')), me.id]));
    bump();
    return { ok: true, message: '재고 증감을 기록했습니다.' };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/* ---------------------------------------------------------------------------
   원액 제조 (§4.7 · 0119)

   원료 로트 여러 개에서 꺼내 원액 로트 하나를 세운다. 로트번호는 채번 규칙이
   제조일로 만들고(0097), 유효기간과 단가는 함수가 정한다 - 응용에서 조합하지
   않는다.

   판정하지 않는다 (§1). 처방이 맞는지 묻지 않고, 적힌 원료와 수량을 이어 둘 뿐이다.

   로트도 수량도 비어 있는 원료 줄은 건너뛴다(쓰지 않은 줄). 한쪽만 차 있으면
   어느 줄인지 말하고 거부한다 - 적었다고 믿은 원료가 말없이 기록에서 빠지기
   때문이다.

     로트를 골랐는데 수량이 0 이하   그 줄의 수량을 고치라고 한다
     수량을 적었는데 로트가 없음     그 줄의 로트를 고르라고 한다
--------------------------------------------------------------------------- */
export async function makeSolutionLot(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await solutionMaker();
    const itemId = String(form.get('item_id') ?? '').trim();
    if (!itemId) return { error: '제조할 원액 품목을 고르십시오' };
    const madeOn = String(form.get('made_on') ?? '').trim();
    if (!madeOn) return { error: '제조일을 입력하십시오' };
    const qty = num(form.get('qty'), '제조량');
    if (qty <= 0) return { error: '제조량은 0보다 커야 합니다' };

    /*
     * 줄 번호는 로트 칸과 수량 칸 양쪽에서 모은다. 로트 칸만 훑으면 로트 칸이
     * 없이 수량만 온 줄은 보지도 못하고 지나간다.
     */
    const rows = [...new Set(
      [...form.keys()]
        .map((k) => k.match(/^(?:lot|qty)_(\d+)$/)?.[1])
        .filter((n): n is string => n !== undefined),
    )].sort((a, b) => Number(a) - Number(b));

    const lots: string[] = [];
    const qtys: number[] = [];
    for (const n of rows) {
      const row = `원료 ${Number(n) + 1}번째 줄`;
      const lot = String(form.get(`lot_${n}`) ?? '').trim();
      const rawQty = String(form.get(`qty_${n}`) ?? '').trim();
      if (!lot && !rawQty) continue;
      if (!lot) return { error: `${row}에 수량이 있는데 원료 로트를 고르지 않았습니다` };
      const q = num(form.get(`qty_${n}`), `${row}의 수량`);
      if (q <= 0) return { error: `${row}의 수량은 0보다 커야 합니다` };
      lots.push(lot);
      qtys.push(q);
    }
    if (lots.length === 0) return { error: '차감할 원료와 수량을 한 줄 이상 입력하십시오' };

    const made = await withActor(me.id, async (db) => {
      const id = await db.val<string>(
        `select make_solution_lot($1::uuid, $2::date, $3::numeric, $4::uuid[], $5::numeric[], $6::text)`,
        [itemId, madeOn, qty, lots, qtys, txt(form.get('note'))]);
      /* 날짜는 글자로 받는다. Date 로 건너가면 한국 자정이 하루 밀린다 (lib/kst) */
      const lot = await db.one<{
        lot_no: string; expiry_date: string | null; unit_price: string | null; usage_uom: string;
      }>(
        `select ml.lot_no, ml.expiry_date::text as expiry_date, ml.unit_price, i.usage_uom
           from material_lot ml join item i on i.id = ml.item_id
          where ml.id = $1`, [id]);
      return { id, lot };
    });
    bump();
    /* 현장 투입 화면이 새 원액 로트를 재고로 바로 보이게 (사용자 2026-11-25) */
    revalidatePath('/work', 'layout');

    const lot = made.lot;
    /* 비어 있는 것은 비었다고 적는다. 지어내지 않는다 (§8.5) */
    const expiry = lot?.expiry_date
      ? `유효기간 ${lot.expiry_date}.`
      : '사용기간이 설정되지 않아 유효기간이 비었습니다.';
    const price = lot?.unit_price !== null && lot?.unit_price !== undefined
      ? `단가 ${Number(lot.unit_price)} / ${lot.usage_uom}.`
      : '단가 없는 원료가 있어 단가가 비었습니다.';
    return {
      ok: true,
      message: `원액 로트 ${lot?.lot_no ?? ''} 등록. 제조량 ${qty} ${lot?.usage_uom ?? ''}, ` +
               `원료 ${lots.length}종이 차감되었습니다. ${expiry} ${price}`,
      href: `/print/label/${made.id}`,
      id: made.id,
    };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/* ---------------------------------------------------------------------------
   원액의 원료 줄을 바로잡는다 (§2.1 · 0121)

   원료 줄은 고쳐 쓰지 않는다 (0119). 틀리게 적었으면 같은 원액을 가리키는 줄을
   더한다 - 되돌리기는 반납 줄, 더하기는 원료 줄. 원래 줄과 정정 줄이 다 남고
   원액 추적 화면의 원료 표는 그 합을 보여 준다.

   재고 증감 화면의 반납은 원액을 가리키지 않는다. 그 길로 되돌리면 원료 재고는
   돌아오는데 원액은 그 로트로 만들어졌다고 계속 말한다. 그래서 이 길이 따로 있다.

   한도는 DB 가 지킨다 - 들어간 원료를 꺼낸 만큼까지만 되돌리고, 원액이 아닌
   로트는 가리키지 못하고, 잔여를 넘어 차감하지 못한다. 응용에서만 막은 건 검증이
   아니다 (§1-2). 사유는 그 줄에 남고, 원료 로트의 재고 변경에는 감사추적의 사유로
   남는다.

   원액 단가는 다시 셈하지 않는다. 만들 때 정한 값 그대로다.
--------------------------------------------------------------------------- */
async function correctSolutionInput(
  form: FormData,
  mode: 'return' | 'add',
): Promise<FormState> {
  try {
    const me = await mgr();
    const verb = mode === 'return' ? '되돌릴' : '더할';
    const solId = String(form.get('solution_lot_id') ?? '').trim();
    const rawId = String(form.get(mode === 'return' ? 'return_lot_id' : 'add_lot_id') ?? '').trim();
    const reason = String(form.get('reason') ?? '').trim();

    if (!solId) return { error: '어느 원액인지 알 수 없습니다' };
    if (!rawId) return { error: `${verb} 원료 로트를 고르십시오` };
    const qty = num(form.get('qty'), `${verb} 수량`);
    if (qty <= 0) return { error: `${verb} 수량은 0보다 커야 합니다` };
    if (!reason) {
      return { error: mode === 'return' ? '왜 되돌리는지 적으십시오' : '왜 더하는지 적으십시오' };
    }

    const raw = await withActor(me.id, async (db) => {
      await db.val(
        mode === 'return'
          ? `select return_solution_input($1::uuid, $2::uuid, $3::numeric, $4::text)`
          : `select add_solution_input($1::uuid, $2::uuid, $3::numeric, $4::text)`,
        [solId, rawId, qty, reason]);
      return db.one<{ lot_no: string; usage_uom: string }>(
        `select ml.lot_no, i.usage_uom
           from material_lot ml join item i on i.id = ml.item_id
          where ml.id = $1`, [rawId]);
    }, {
      reason: `${mode === 'return' ? '원액 원료 되돌리기' : '원액 원료 더하기'} · ${reason}`,
    });

    bump();
    revalidatePath(`/trace/material/${solId}`);
    revalidatePath(`/trace/material/${rawId}`);

    const what = `원료 로트 ${raw?.lot_no ?? ''} ${qty} ${raw?.usage_uom ?? ''}`;
    return {
      ok: true,
      message: mode === 'return'
        ? `${what} 을(를) 되돌렸습니다. 원래 원료 줄은 그대로 남고 되돌린 줄이 더해졌습니다.`
        : `${what} 을(를) 이 원액의 원료로 더했습니다. 원액 단가는 그대로입니다.`,
    };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/** 원료 줄 되돌리기. 잘못 고른 원료나 많이 적은 수량 */
export async function returnSolutionInput(_p: FormState, form: FormData): Promise<FormState> {
  return correctSolutionInput(form, 'return');
}

/** 원료 줄 더하기. 실제로 썼는데 빠뜨린 원료 */
export async function addSolutionInput(_p: FormState, form: FormData): Promise<FormState> {
  return correctSolutionInput(form, 'add');
}

/*
 * 원료 투입량을 맞는 수량으로 고치기 (사용자 2026-12-15 «원액 제조할 때 수치 잘못 넣은 거 수정»).
 *
 * 사람은 실제로 넣은 양만 적는다. 지금 순량(v_solution_input)과의 차이를 여기서 셈해 되돌리기
 * (return_solution_input) 또는 더하기(add_solution_input) 한 줄을 적는다. 원래 줄은 고치지 않고
 * 정정 줄이 더해진다 (0121) - 새 DB 함수는 없다. 순량을 읽고 줄을 적는 것이 한 트랜잭션이라 그
 * 사이에 다른 정정이 끼어 차이가 어긋나지 않게 원액마다 트랜잭션 잠금을 건다. 0 으로 고치면 그 원료를
 * 모두 되돌린다.
 */
export async function setSolutionInput(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const solId = String(form.get('solution_lot_id') ?? '').trim();
    const rawId = String(form.get('set_lot_id') ?? '').trim();
    const reason = String(form.get('reason') ?? '').trim();

    if (!solId) return { error: '어느 원액인지 알 수 없습니다' };
    if (!rawId) return { error: '고칠 원료 로트를 고르십시오' };
    const target = num(form.get('qty'), '실제 투입량');
    if (target < 0) return { error: '실제 투입량은 0 이상으로 적으십시오' };
    if (!reason) return { error: '왜 고치는지 적으십시오' };

    const r = await withActor(me.id, async (db) => {
      await db.val(`select pg_advisory_xact_lock(hashtext('solution-input:' || $1))`, [solId]);
      const cur = Number(await db.val<string>(
        `select coalesce((select qty from v_solution_input
                           where solution_lot_id = $1 and material_lot_id = $2), 0)::text`,
        [solId, rawId]) ?? 0);
      const diff = Math.round((target - cur) * 1e6) / 1e6;
      if (diff === 0) {
        throw new Error(`지금 투입량이 이미 ${cur} 입니다. 고칠 것이 없습니다`);
      }
      const why = `투입량 ${cur} → ${target} / ${reason}`;
      await db.val(
        diff < 0
          ? `select return_solution_input($1::uuid, $2::uuid, $3::numeric, $4::text)`
          : `select add_solution_input($1::uuid, $2::uuid, $3::numeric, $4::text)`,
        [solId, rawId, Math.abs(diff), why]);
      const lot = await db.one<{ lot_no: string; usage_uom: string }>(
        `select ml.lot_no, i.usage_uom
           from material_lot ml join item i on i.id = ml.item_id
          where ml.id = $1`, [rawId]);
      return { cur, diff, lot_no: lot?.lot_no ?? '', uom: lot?.usage_uom ?? '' };
    }, { reason: `원액 원료 투입량 정정 · ${reason}` });

    bump();
    revalidatePath(`/trace/material/${solId}`);
    revalidatePath(`/trace/material/${rawId}`);

    return {
      ok: true,
      message: `원료 로트 ${r.lot_no} 투입량을 ${r.cur} → ${target} ${r.uom} 로 고쳤습니다 `
        + (r.diff < 0
          ? `(${Math.abs(r.diff)} ${r.uom} 되돌림, 원료 재고로 돌아감).`
          : `(${r.diff} ${r.uom} 더함, 원료 재고에서 빠짐).`)
        + ' 원래 줄은 그대로 남고 정정 줄이 더해졌습니다.',
    };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

export async function suggestMinStock(): Promise<FormState> {
  try {
    const me = await mgr();
    const n = await withActor(me.id, (db) => db.val<number>(`select suggest_min_stock(90)`));
    revalidatePath('/material/stock');
    revalidatePath('/settings/items');
    /*
     * 자재 구성표에 든 품목은 한 배치(장입 상한) 소요량 x 4 를 최소 재고선으로 잡는다
     * (0169 · 사용자 2026-11-26 «항상 4배치 생산량 기준»). 구성표 밖 품목은 제안값만 셈한다.
     */
    return {
      ok: true,
      message: `${n}개 품목을 다시 셈했습니다. 자재 구성표에 든 품목은 한 배치 소요량 x 4 로 최소 재고선을 잡았습니다.`,
    };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/*
 * 최소 재고선 직접 정정 · 자동값으로 되돌리기 (0175 · 사용자 2026-11-27 «재고에서 최소 재고선을
 * 바로 고칠 수 있도록, 자동으로 다시 세는 위치에서 정정»).
 *
 * 직접 정한 선은 min_stock_manual 로 남아 다시 셈이 덮지 않는다. 되돌리기는 다시 셈이 선을 정하는
 * 품목(구성표 4배치 · 포장재 고정)에만 있다 - 그 밖은 원래 사람이 정하는 선이라 돌아갈 자동값이 없다.
 */
export async function setMinStock(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const raw = String(form.get('min_stock') ?? '').trim();
    const value = raw === '' ? null : Number(raw);
    if (value !== null && (!Number.isFinite(value) || value < 0)) {
      throw new Error('최소 재고선은 0 이상의 숫자로 적으십시오');
    }
    const why = String(form.get('reason') ?? '').trim();
    const row = await withActor(me.id, (db) =>
      db.one<{ code: string; usage_uom: string }>(
        `update item set min_stock = $2, min_stock_manual = true
          where id = $1 and type not in ('SOLUTION', 'FIN')
          returning code, usage_uom`,
        [String(form.get('id') ?? ''), value]),
      { reason: '최소 재고선 직접 정정' + (why ? ` · ${why}` : '') });
    if (!row) throw new Error('최소 재고선을 둘 수 있는 자재가 아닙니다');
    bump();
    revalidatePath('/settings/items');
    revalidatePath('/material/items');
    return {
      ok: true,
      message: value === null
        ? `${row.code} 최소 재고선을 비웠습니다.`
        : `${row.code} 최소 재고선을 ${value.toLocaleString('ko-KR')} ${row.usage_uom} 로 정했습니다.`,
    };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

export async function resetMinStock(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const row = await withActor(me.id, (db) =>
      db.one<{ code: string; usage_uom: string; min_stock: string }>(
        `update item set min_stock = min_stock_auto, min_stock_manual = false
          where id = $1 and min_stock_auto is not null and min_stock_basis ~ $2
          returning code, usage_uom, min_stock::text`,
        [String(form.get('id') ?? ''), BOM_BASIS_SQL]),
      { reason: '최소 재고선 자동값으로 되돌림' });
    if (!row) throw new Error('자재 구성표로 셈하는 품목만 자동값으로 되돌릴 수 있습니다');
    bump();
    revalidatePath('/settings/items');
    revalidatePath('/material/items');
    return {
      ok: true,
      message: `${row.code} 최소 재고선을 자동값 ${Number(row.min_stock).toLocaleString('ko-KR')} ${row.usage_uom} 로 되돌렸습니다.`,
    };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

export async function runExpiry(): Promise<FormState> {
  try {
    const me = await mgr();
    const n = await withActor(me.id, (db) => db.val<number>(`select expire_material_lots()`));
    bump();
    return { ok: true, message: `유효기한이 지난 자재 ${n}건을 기한 경과로 넘겼습니다. 수량은 그대로입니다.` };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}

/**
 * 연구용 시약 로트의 단가 (0198 · 사용자 2026-12-02 값은 «최근 입고 단가»). 비우면 투입한 날 기준 같은 품목의 최근
 * 입고 단가로 셈한다. 적으면 그 로트의 표준값이라 그 로트를 쓴 연구용 배치 원가가 다시 셈된다. 정식 로트는 고치지 않는다.
 */
export async function setResearchLotPrice(_p: FormState, form: FormData): Promise<FormState> {
  try {
    const me = await mgr();
    const id = String(form.get('id') ?? '');
    const price = numOrNull(form.get('unit_price'), '단가');
    if (price !== null && price < 0) return { error: '단가는 0 이상으로 적거나 비워 둡니다' };
    const lot = await withActor(me.id, (db) =>
      db.val<string>(`update material_lot set unit_price = $2 where id = $1 and is_research returning lot_no`, [id, price]),
      { reason: '연구용 로트 단가' });
    if (!lot) return { error: '연구용 로트를 찾을 수 없습니다' };
    bump();
    revalidatePath('/board/cost');
    return {
      ok: true,
      message: price === null
        ? `${lot} 단가를 비웠습니다. 투입한 날 기준 같은 품목의 최근 입고 단가로 셈합니다.`
        : `${lot} 단가를 ${price.toLocaleString('ko-KR')}원으로 적었습니다. 이 로트를 쓴 연구용 배치가 다시 셈됩니다.`,
    };
  } catch (e) {
    return { error: dbMessage(e) };
  }
}
