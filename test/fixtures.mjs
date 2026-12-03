// =============================================================================
// fixtures.mjs · M1~M4 시험용 기준정보
//
// DX2401 공정 구조(§3)를 그대로 세운다. 실제 제품표준서 값이 아니라 구조를
// 시험하기 위한 최소 골격이다. 크기·두께·소요량 실값은 제품표준서에서 오며
// 관리 화면으로 넣는다.
// =============================================================================

// §3 공정 순서. WS-07(재단) 자체는 false이고 WS-08부터 true다.
export const OPERATIONS = [
  { seq: 1,  code: 'WS-DX2401-01', name: 'NaCl 처리·세척', after_cutting: false },
  { seq: 2,  code: 'WS-DX2401-02', name: '초임계 가공',     after_cutting: false },
  { seq: 3,  code: 'WS-DX2401-03', name: '알칼리 처리',     after_cutting: false },
  { seq: 4,  code: 'WS-DX2401-04', name: 'H2O2 처리',       after_cutting: false },
  { seq: 5,  code: 'WS-DX2401-05', name: '세척',            after_cutting: false },
  { seq: 6,  code: 'WS-DX2401-06', name: '동결건조',        after_cutting: false },
  { seq: 7,  code: 'PI-DX2401-01', name: '1차 반제품 검사', after_cutting: false },
  { seq: 8,  code: 'WS-DX2401-07', name: '재단',            after_cutting: false },
  { seq: 9,  code: 'WS-DX2401-08', name: '포장(1·2차)',     after_cutting: true  },
  { seq: 10, code: 'PI-DX2401-02', name: '2차 반제품 검사', after_cutting: true  },
  { seq: 11, code: 'WS-DX2401-09', name: '멸균(외부 위탁)', after_cutting: true  },
  { seq: 12, code: 'FI-DX2401-01', name: '완제품 검사',     after_cutting: true  },
];

// §4.3 시약은 10장 단위 3구간, 타이백은 5장 단위 6구간.
export const REAGENT_TIERS = [
  { min_sheets: 1,  max_sheets: 10, qty: 1 },
  { min_sheets: 11, max_sheets: 20, qty: 2 },
  { min_sheets: 21, max_sheets: 30, qty: 3 },
];

export const TYVEK_TIERS = [
  { min_sheets: 1,  max_sheets: 5,  qty: 1 },
  { min_sheets: 6,  max_sheets: 10, qty: 2 },
  { min_sheets: 11, max_sheets: 15, qty: 3 },
  { min_sheets: 16, max_sheets: 20, qty: 4 },
  { min_sheets: 21, max_sheets: 25, qty: 5 },
  { min_sheets: 26, max_sheets: 30, qty: 6 },
];

// 시드는 실행당 한 번이다. 시험 파일이 여럿이라 모듈 수준에서 프라미스를
// 캐시한다. 결과가 아니라 프라미스를 캐시해야 중간 실패가 중복 삽입으로
// 번지지 않는다.
let SEED = null;

/** 기준정보 한 벌. 여러 시험 파일이 같은 것을 나눠 쓴다. */
export function masterData(t) {
  return (SEED ??= seedMasterData(t));
}

/** 기준정보 한 벌을 세우고 식별자를 돌려준다. */
async function seedMasterData(t) {
  const admin = t.fx.admin;

  const qa = await t.newUser({ full_name: '품질담당' });
  const worker = await t.newUser({ full_name: '작업자갑' });
  const worker2 = await t.newUser({ full_name: '작업자을' });

  const supplier = await t.val(
    `insert into supplier (code, name, status, approved_until)
     values ('SUP-001', '승인공급자', 'APPROVED', current_date + 365) returning id`);
  const supplierPending = await t.val(
    `insert into supplier (code, name, status)
     values ('SUP-002', '미승인공급자', 'PENDING') returning id`);

  const mkItem = (code, name, type, uom = 'EA', pu = 'EA', conv = 1) =>
    t.val(
      `insert into item (code, name, type, purchase_uom, usage_uom, conversion)
       values ($1,$2,$3::item_type,$4,$5,$6) returning id`,
      [code, name, type, pu, uom, conv]);

  const raw = await mkItem('RM-006', '돈피 원재료', 'RAW', '장', '장');
  const reagent = await mkItem('RG-001', '알칼리 시약', 'REAGENT', '통', '통');
  const reagent2 = await mkItem('RG-002', 'H2O2 시약', 'REAGENT', '통', '통');
  const tyvek = await mkItem('PM-001', '타이백', 'PACK', 'EA', 'EA');
  const pouch = await mkItem('PM-002', '파우치', 'PACK', 'EA', 'EA');
  const label = await mkItem('PM-003', '라벨', 'PACK', 'EA', 'EA');

  /*
   * 형명 체계 (0075). 빈 설치에는 이관이 심어 주지 않는다 - 처음 받는
   * 제조소에 DOF 의 규칙을 깔면 안 되기 때문이다. 그래서 시험도 스스로 넣는다.
   *
   * 값은 DX2401 의 규칙 그대로다. 12_model_scheme.mjs 가 이 값과 무관하게
   * 사양의 규칙을 JS 로 다시 셈해 견주므로, 여기를 잘못 적으면 그쪽이 잡는다.
   */
  const scheme = await t.val(
    `insert into model_scheme (name, prefix, spec_pattern, name_pattern)
     values ('이종 진피 완제품', 'PD',
             '{1}x{2}cm · 두께 {3}~{4}mm', '{P} {1}x{2}cm {3}~{4}mm')
     returning id`);
  await t.rows(
    `insert into model_segment (scheme_id, seq, digits, divisor, decimals, label, role)
     values ($1,1,2,1,0,'가로 (cm)','WIDTH'),
            ($1,2,2,1,0,'세로 (cm)','HEIGHT'),
            ($1,3,2,10,1,'두께 하한 (mm)','BAND'),
            ($1,4,2,10,1,'두께 상한 (mm)','BAND')`, [scheme]);

  // 완제품 형명. 규칙으로 생성한다 (§4.2 "62개를 손으로 등록하지 말 것").
  const generated = await t.rows(
    `select * from generate_finished_items(
       array['0505','1015','1018','1215'],
       array['0510','1015','1520','2025','2530'],
       array['10152530','10182530','12152530'],
       'DX2401')`);
  const fin = await t.val(`select id from item where code = 'PD05050510'`);

  // 제품표준서
  const dm = await t.val(
    `insert into device_master (item_id, revision, status, effective_from, verified_by, verified_at)
     values ($1, 'Rev.02', 'ACTIVE', current_date, $2, now()) returning id`,
    [fin, admin]);

  const ops = {};
  for (const o of OPERATIONS) {
    ops[o.code] = await t.val(
      `insert into dmr_operation (device_master_id, seq, code, name, after_cutting)
       values ($1,$2,$3,$4,$5) returning id`,
      [dm, o.seq, o.code, o.name, o.after_cutting]);
  }

  // 자재 구성표. 원재료는 넣지 않는다 (§5 S05 주석).
  const mkTierBom = async (opId, itemId, tiers) => {
    const bom = await t.val(
      `insert into dmr_bom (operation_id, component_item_id, basis)
       values ($1,$2,'SHEET_TIER') returning id`, [opId, itemId]);
    for (const x of tiers) {
      await t.rows(
        `insert into dmr_bom_tier (dmr_bom_id, min_sheets, max_sheets, qty)
         values ($1,$2,$3,$4)`, [bom, x.min_sheets, x.max_sheets, x.qty]);
    }
    return bom;
  };
  const mkUnitBom = (opId, itemId, per) =>
    t.val(
      `insert into dmr_bom (operation_id, component_item_id, basis, qty_per_unit)
       values ($1,$2,'PER_UNIT',$3) returning id`, [opId, itemId, per]);

  await mkTierBom(ops['WS-DX2401-03'], reagent, REAGENT_TIERS);
  await mkTierBom(ops['WS-DX2401-04'], reagent2, REAGENT_TIERS);
  await mkTierBom(ops['WS-DX2401-08'], tyvek, TYVEK_TIERS);
  await mkUnitBom(ops['WS-DX2401-08'], pouch, 1);
  await mkUnitBom(ops['WS-DX2401-08'], label, 2);

  /*
   * 다 세운 뒤에 대조 확인을 다시 적는다 (0134). 공정 · 자재를 넣는 순간 대조가
   * 풀리므로, 처음에 적어 둔 확인은 여기까지 오면 거둬져 있다. 화면에서도
   * 순서가 같다 - 다 세우고 나서 서면과 견준다.
   */
  await reverify(t, dm, admin);

  // 채번 규칙
  const rule = (target, pattern, width = 4) =>
    t.rows(
      `insert into numbering_rule (target, pattern, reset, seq_width, effective_from, registered_by)
       values ($1::numbering_target, $2, 'YEARLY', $3, current_date, $4)
       on conflict do nothing`,
      [target, pattern, width, admin]);
  await rule('MATERIAL_LOT', 'ML-{YY}{MM}-{SEQ:4}');
  await rule('WORK_ORDER',   'WO-{YY}{MM}-{SEQ:4}');
  await rule('BATCH',        'B{YY}{MM}-{SEQ:4}');
  await rule('PRODUCT_LOT',  'P{YY}{MM}-{SEQ:4}');
  await rule('STERIL_BATCH', 'ST-{YY}{MM}-{SEQ:3}', 3);
  await rule('DEVIATION',    'DV-{YY}-{SEQ:3}', 3);

  /*
   * 출고는 주문 줄로만 한다 (0159 · 사용자 2026-11-25). 출고가 주제가 아닌 시험이 출고를 적을 때
   * 그 로트 형명의 주문 줄을 바로 낸다 - insert 의 값 자리에서 t_order_line($1) 로 부른다.
   * 시험 DB 에만 있는 함수다 (이관에 넣지 않는다). 부를 때마다 주문서를 새로 낸다.
   */
  await t.exec(`
    create or replace function t_order_line(p_lot uuid) returns uuid
    language plpgsql as $fn$
    declare v_c uuid; v_o uuid; v_l uuid;
    begin
      select id into v_c from customer where name = '시험 거래처' and biz_no is null limit 1;
      if v_c is null then
        insert into customer (name, created_by) values ('시험 거래처', '${admin}') returning id into v_c;
      end if;
      insert into sales_order (customer_id, customer_po_no, ordered_on, created_by)
      values (v_c, 'T-' || substr(md5(random()::text), 1, 10), current_date, '${admin}') returning id into v_o;
      insert into sales_order_line (sales_order_id, item_id, qty)
      select v_o, item_id, 100000 from product_lot where id = p_lot returning id into v_l;
      return v_l;
    end $fn$`);

  return {
    admin, qa, worker, worker2,
    supplier, supplierPending,
    raw, reagent, reagent2, tyvek, pouch, label, fin,
    dm, ops, generatedCount: generated.length,
  };
}

/** 그 지시의 제품 로트에 서면 출하 승인을 옮겨 적는다 (0134). 이미 적힌 것은 둔다 */
export async function approveLots(t, woId) {
  await t.rows(
    `update product_lot set release_approved_by = '시험 품질책임자', release_approved_on = current_date
      where work_order_id = $1 and release_approved_by is null`, [woId]);
}

/**
 * 그 지시의 제품 로트를 멸균 위탁에 넣고 회수 · 멸균 보고서 번호까지 적는다 (0160 · 사용자 2026-11-25
 * «멸균 입고가 되면 멸균보고서를 넣어야지만 출하가 가능»). 이미 보고서가 있는 로트는 둔다.
 */
export async function sterilReport(t, m, woId) {
  const lots = await t.rows(
    `select pl.id, pl.status::text as status from product_lot pl
      where pl.work_order_id = $1 and lot_steril_report(pl.id) is null`, [woId]);
  if (lots.length === 0) return;
  /*
   * 멸균 위탁은 포장 완료부터, 보낼 수 있는 수량까지 (0202). 화면에서는 배치 종료가 재단 완료를 포장 완료로
   * 올리고, 위탁 목록이 lot_steril_room 을 기본 수량으로 낸다 - 같은 차례로 적는다.
   */
  for (const l of lots) {
    if (l.status === 'CUT') await t.rows(`update product_lot set status = 'PACKED' where id = $1`, [l.id]);
    l.qty = Number(await t.val(`select lot_steril_room($1)`, [l.id]));
  }
  const sb = await t.val(
    `insert into steril_batch (batch_no, vendor_name, registered_by, shipped_at, received_at, cert_no)
     values ('ST-T-' || substr(md5(random()::text), 1, 10), '시험 멸균처', $1,
             current_date, current_date, 'SR-시험-' || substr(md5(random()::text), 1, 6))
     returning id`, [m.admin]);
  for (const l of lots) {
    if (l.qty <= 0) continue;
    await t.rows(`insert into steril_batch_lot (steril_batch_id, product_lot_id, qty) values ($1,$2,$3)`,
      [sb, l.id, l.qty]);
  }
}

/**
 * 제품표준서 대조 확인을 다시 적는다 (0134).
 * 공정 · 자재 · 구간 · 설비를 고치면 대조가 풀리므로, 시험이 그런 것을 고친 뒤
 * 작업 지시를 내려면 화면에서처럼 다시 대조해야 한다.
 */
export async function reverify(t, dm, admin) {
  await t.rows(
    `update device_master set verified_by = $2, verified_at = now(), status = 'ACTIVE'
      where id = $1`, [dm, admin]);
}

/** 자재 로트 하나. 기본은 승인 공급자·충분한 수량. */
export async function newMaterialLot(t, m, itemId, opts = {}) {
  const lotNo = opts.lot_no ?? (await t.val(`select next_number('MATERIAL_LOT')`));
  return t.val(
    `insert into material_lot (item_id, lot_no, supplier_id, supplier_lot_no, coa_no,
       coa_date, received_at, registered_by, qty_received, qty_available, unit_price,
       expiry_date, thickness_band, purchase_order_id)
     values ($1,$2,$3,$4,$5, current_date, now(), $6, $7, $7, $8, $9, $10, $11)
     returning id`,
    [itemId, lotNo, opts.supplier ?? m.supplier, opts.supplier_lot_no ?? 'SL-001',
     opts.coa_no ?? 'COA-001', m.admin, opts.qty ?? 100, opts.unit_price ?? 1000,
     opts.expiry ?? null, opts.thickness_band ?? null, opts.po ?? null]);
}

/** 작업지시 하나. 원재료 로트 1건에 대응한다. */
export async function newWorkOrder(t, m, opts = {}) {
  /*
   * 앞 시험이 공용 표준서에 자재 · 구간을 덧붙였으면 대조가 풀려 있다 (0134).
   * 이 지시가 보려는 것은 그 규칙이 아니므로 다시 대조하고 낸다.
   */
  await reverify(t, m.dm, m.admin);
  const rawLot = opts.rawLot ?? (await newMaterialLot(t, m, m.raw, { thickness_band: '0510' }));
  const woNo = await t.val(`select next_number('WORK_ORDER')`);
  const batchNo = await t.val(`select next_number('BATCH')`);
  const id = await t.val(
    `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision,
       material_lot_id, sheet_count, issued_by_prod, issued_by_qa)
     values ($1,$2,$3,'Rev.02',$4,$5,$6,$7) returning id`,
    [woNo, batchNo, m.dm, rawLot, opts.sheets ?? 20, m.admin, m.qa]);
  return { id, woNo, batchNo, rawLot };
}


/**
 * 출하 승인 요청서를 한 장 발행하고 그 종이에 찍힌 번호를 돌려준다 (0111).
 *
 * 번호를 지어내지 않는다 - 출고는 실재하는 요청서를 가리켜야 적히므로
 * (trg_shipment_request_no), 지어낸 값으로 시험하면 시험이 자기 픽스처에
 * 막힌다. 화면이 부르는 것과 같은 함수를 부른다.
 *
 * 부르는 쪽이 세워 둔 배우를 건드리지 않는다. 안 세워져 있으면 잠깐 세웠다
 * 눕힌다 - 이 함수는 security definer 라 세션 사용자가 있어야 돈다.
 */
export async function releaseRequestNo(t, m, woId, tag = 'rr') {
  const had = await t.val(`select current_user_id()`);
  if (!had) await t.setActor(m.admin);
  /*
   * 요청서에 품질책임자가 서명한 것을 옮겨 적는다 (0134 - 승인 기록 없는 로트는
   * 출고하지 않는다). 화면에서도 요청서 → 서면 승인 → 승인 기록 → 출고 차례다.
   */
  await approveLots(t, woId);
  /* 출고는 멸균 보고서가 있어야 적힌다 (0160). 화면에서도 멸균 회수 → 보고서 → 출고 차례다 */
  await sterilReport(t, m, woId);
  const no = await t.val(
    `select doc_no from record_print_log('RELEASE_REQUEST', md5($2) || md5($2),
                                         $1, null, null, null, null, 1, null)`,
    [woId, tag]);
  if (!had) await t.setActor(null);
  return no;
}
