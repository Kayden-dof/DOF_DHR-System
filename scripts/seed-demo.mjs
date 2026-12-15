// =============================================================================
// seed-demo.mjs · 시연·시험용 기준정보
//
//   npm run seed:demo
//
// DX2401 공정 구조(§3)를 그대로 세운다. 크기·두께·소요량은 구조를 보여 주기
// 위한 값이지 제품표준서의 실값이 아니다. 실값은 관리 화면으로 넣는다.
//
// 이미 있는 코드는 건드리지 않으므로 여러 번 돌려도 안전하다.
// 운영 DB에 돌리지 말 것.
// =============================================================================

import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { randomInt } from 'node:crypto';
import { hashPin } from './pin.mjs';
import { pgSsl } from './pgssl.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const f of ['.env.local', '.env.deploy']) {
  const p = path.join(ROOT, f);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

const URL_ = process.env.DATABASE_URL;
if (!URL_) { console.error('DATABASE_URL이 없다.'); process.exit(2); }
if (!/@(localhost|127\.0\.0\.1)/.test(URL_) && process.env.SEED_DEMO_FORCE !== '1') {
  console.error(
    '원격 DB로 보인다. 시연 자료는 로컬에만 넣는다.\n' +
    '정말 필요하면 SEED_DEMO_FORCE=1 을 세우고 다시 실행할 것.');
  process.exit(2);
}

const c = new pg.Client({ connectionString: URL_, ssl: pgSsl(URL_, ROOT) });
await c.connect();

const one = async (sql, p = []) => (await c.query(sql, p)).rows[0];
const val = async (sql, p = []) => {
  const r = await c.query(sql, p);
  return r.rows[0] ? Object.values(r.rows[0])[0] : undefined;
};

const admin = await val(`select id from app_user order by login_code limit 1`);
if (!admin) { console.error('계정이 없다. npm run dev 로 초기 관리자를 먼저 만들 것.'); process.exit(1); }
await c.query(`select set_config('app.user_id', $1, false)`, [admin]);

/*
 * 시연 계정의 비밀번호.
 *
 * 전에는 여기에 상수로 박아 두었다. 시연 자료는 언제든 다시 만드는 것이라
 * 값을 가릴 이유가 없다고 보았는데, 그 판단이 틀렸다. 이 파일은 공개
 * 저장소에 있고, 같은 스크립트가 운영 DB 에도 한 번 돌았다. 사번 목록과
 * 비밀번호가 인터넷에 그대로 놓여 있었다 (감사 지적 1).
 *
 * 이제는 실행할 때마다 만든다. 저장소에는 값이 남지 않는다. 화면을 옮겨
 * 다니며 확인해야 하니 콘솔에는 한 번 찍고, 다시 보려면 다시 시드한다.
 *
 * 같은 값으로 고정해 두고 싶으면 DEMO_PIN 을 세워 실행한다. 그 값도
 * 저장소가 아니라 각자의 환경에 둔다.
 */
const DEMO_PIN = process.env.DEMO_PIN || String(randomInt(100000, 1000000));

// --- 사용자 -------------------------------------------------------------------
const user = async (code, name, roles, pin) => {
  const hash = pin ? await hashPin(pin) : null;
  let id = await val(`select id from app_user where login_code = $1`, [code]);
  if (id) {
    /*
     * 이미 있으면 비밀번호를 이번 값으로 맞춘다. 맞추지 않으면 콘솔에 찍힌
     * 값과 실제 값이 갈라져, 적어 둔 번호로 들어가지 못한다.
     */
    if (hash) await c.query(`update app_user set pin_hash = $2 where id = $1`, [id, hash]);
  } else {
    id = await val(
      `insert into app_user (login_code, full_name, pin_hash, can_login)
       values ($1,$2,$3,$4) returning id`,
      [code, name, hash, !!pin]);
  }
  for (const r of roles) {
    await c.query(
      `insert into user_role (user_id, role) values ($1,$2::role_code)
       on conflict do nothing`, [id, r]);
  }
  return id;
};

// 개발 계정의 비밀번호는 deploy-db 가 무작위로 만든다. 시연 자료는 매번 같은
// 상태에서 시작해야 하므로 여기서 알려진 값으로 덮는다. 위의 localhost 검사를
// 통과한 경우에만 여기까지 온다.
await c.query(
  `update app_user set login_code = '000000', full_name = '개발 계정',
          is_developer = true, pin_hash = $2
    where id = $1`,
  [admin, await hashPin(DEMO_PIN)]);
await c.query(
  `insert into user_role (user_id, role) values ($1,'SYS_ADMIN')
   on conflict do nothing`, [admin]);

// 사번 6자리. 실제 사번 체계로 바꿔 넣으면 된다.
await user('100200', '박생산관리', ['PROD_MGR'], DEMO_PIN);
await user('200100', '김작업', ['WORKER'], DEMO_PIN);
await user('200200', '이작업', ['WORKER'], DEMO_PIN);
/*
 * 품질책임자도 로그인한다 (사용자 결정 2026-09-11).
 *
 * 전에는 비밀번호를 주지 않았다 - "시스템 미사용, 인쇄물에 이름만" 이었다.
 * 그런데 종이에 이름이 오르는 사람이 그 종이를 시스템에서 못 봤다. 0103 이
 * 열람 경로를 열면서 이미 같은 자리를 짚었다 (§7.1).
 *
 * 여는 것은 **보는 것**뿐이다. 전자서명은 여전히 받지 않고 (§1), 판정은
 * 종이 위에서 일어난다.
 */
await user('900100', '정품질책임', ['QP'], DEMO_PIN);
/*
 * 열람 계정. 진행 상황을 보기만 한다.
 *
 * 이 계정으로는 아무것도 쓰지 못한다. 화면에서 단추를 감추는 것과 별개로
 * DB 세션이 읽기 전용 역할로 돈다 (app_readonly · 0043). 인쇄도 막힌다 -
 * 인쇄는 기록을 남기고 제조기록서는 그 묶음을 잠근다.
 */
await user('800100', '대표 열람', ['VIEWER'], DEMO_PIN);
console.log('사용자 4명');

// --- 공급자 -------------------------------------------------------------------
const supplier = async (code, name, status, until) =>
  val(`insert into supplier (code, name, status, approved_until)
       values ($1,$2,$3,$4::date)
       on conflict (code) do update set name = excluded.name
       returning id`, [code, name, status, until]);

const supA = await supplier('SUP-001', '한국바이오소재', 'APPROVED', '2027-12-31');
const supB = await supplier('SUP-002', '대한시약', 'APPROVED', '2027-06-30');
const supC = await supplier('SUP-003', '신규포장', 'PENDING', null);
console.log('공급자 3곳');

// --- 품목 ---------------------------------------------------------------------
const item = async (code, name, type, pu, uu, conv = 1, min = null, lead = null,
                    shelf = null) =>
  val(`insert into item (code, name, type, purchase_uom, usage_uom, conversion,
                         min_stock, lead_days, shelf_life_months)
       values ($1,$2,$3::item_type,$4,$5,$6,$7,$8,$9)
       on conflict (code) do update set name = excluded.name
       returning id`, [code, name, type, pu, uu, conv, min, lead, shelf]);

const raw     = await item('RM-006', '돈피 원재료', 'RAW', '장', '장', 1, 20, 30);
const rgAlk   = await item('RG-001', '알칼리 시약', 'REAGENT', '통', '통', 1, 6, 14);
const rgH2O2  = await item('RG-002', 'H₂O₂ 시약', 'REAGENT', '통', '통', 1, 6, 14);
const rgNaCl  = await item('RG-003', 'NaCl', 'REAGENT', '포', 'kg', 25, 50, 10);
const rgEtOH  = await item('RG-004', '에탄올', 'REAGENT', '통', 'L', 20, 40, 10);
/*
 * 20X PBS 원액은 사들이지 않고 사내에서 만든다 (원액 로트). 그래서 품목 유형이
 * 원액이고, 구매 단위가 따로 없이 L 로 만들어 L 로 쓴다. 입고하지도 발주하지도
 * 않으므로 최소 재고선과 납기도 두지 않는다 - 넣을지는 설정이다.
 *
 * 사용기간 6개월은 WS-03 작업표준서 준비 1.8 이 말하는 값이다. 만든 원액의
 * 유효기간은 제조일에 이 값을 더해 로트를 세울 때 고정된다.
 *
 * 원료 네 종 가운데 NaCl 은 위에 이미 있다. 나머지 셋은 시연용으로 더한다 -
 * 이름과 코드가 시연 자료일 뿐 실제 품목 대장의 것이 아니다. 원액은 이 넷으로
 * 만들고, 로트는 seed-flow 가 make_solution_lot 으로 세운다.
 */
const pbs     = await item('RG-005', '20× PBS 원액', 'SOLUTION', 'L', 'L', 1, null, null, 6);
const rgKCl   = await item('RG-006', '염화칼륨', 'REAGENT', 'kg', 'kg', 1, null, null);
const rgNa2P  = await item('RG-007', '제이인산나트륨', 'REAGENT', 'kg', 'kg', 1, null, null);
const rgKH2P  = await item('RG-008', '제일인산칼륨', 'REAGENT', 'kg', 'kg', 1, null, null);
const tyvek   = await item('PM-001', '타이백 파우치', 'PACK', 'EA', 'EA', 1, 100, 21);
const pouch   = await item('PM-002', '내포장 파우치', 'PACK', 'EA', 'EA', 1, 300, 21);
const label   = await item('PM-003', '제품 라벨', 'PACK', 'EA', 'EA', 1, 500, 14);
const box     = await item('PM-004', '멸균 박스', 'PACK', 'EA', 'EA', 1, 30, 21);

/*
 * 제조소 표시 (5차 감사 D1).
 *
 * 이관은 이름과 색만 심는다 - 처음 받는 제조소의 주소를 우리가 알 수 없다.
 * 시연 자료는 "이미 셋업한 제조소" 를 흉내내는 것이므로 여기서 채운다.
 *
 * 채우지 않으면 인쇄 대조가 그 칸을 **건너뛴다** - 값이 비면 종이도 비는 것이
 * 맞으므로 어긋남이 아니다. 그러면 제조소 표시를 종이에 내는 길이 시험에서
 * 잠들어 있게 된다 (2026-09-02 · 빈 DB 로 흘려 보다 드러났다).
 */
await c.query(
  `update org_brand
      set address       = coalesce(address,       '서울특별시 (시연 자료 · 본사)'),
          plant_address = coalesce(plant_address, '경기도 (시연 자료 · 제조소)'),
          biz_no        = coalesce(biz_no,        '000-00-00000'),
          ceo_name      = coalesce(ceo_name,      '(시연)')
    where address is null or plant_address is null
       or biz_no is null or ceo_name is null`);

/*
 * 형명 체계 (0075). 이관은 PD 형명이 이미 있는 DB 에만 이것을 심는다 - 처음
 * 받는 제조소에 DOF 의 규칙을 깔지 않기 위해서다. 시연 자료는 "DX2401 을 이미
 * 셋업한 제조소" 를 흉내내는 것이므로 여기서 스스로 넣는다.
 *
 * 이것이 없으면 generate_finished_items 가 거부한다. 실제로 M5-4 뒤에 이 심기가
 * 빈 DB 에서 멈췄고, npm run fresh 는 자료를 심지 않아 그것을 못 봤다
 * (2026-09-01). 그래서 fresh 가 심은 뒤에도 한 번 더 훑는다.
 */
const scheme = await val(
  `insert into model_scheme (name, prefix, spec_pattern, name_pattern)
   select '이종 진피 완제품', 'PD', '{1}x{2}cm · 두께 {3}~{4}mm', '{P} {1}x{2}cm {3}~{4}mm'
    where not exists (select 1 from model_scheme)
   returning id`);
if (scheme) {
  await c.query(
    `insert into model_segment (scheme_id, seq, digits, divisor, decimals, label, role)
     values ($1,1,2,1,0,'가로 (cm)','WIDTH'),
            ($1,2,2,1,0,'세로 (cm)','HEIGHT'),
            ($1,3,2,10,1,'두께 하한 (mm)','BAND'),
            ($1,4,2,10,1,'두께 상한 (mm)','BAND')`, [scheme]);
  console.log('형명 체계 1 · 자리 4');
}

const gen = await c.query(
  `select * from generate_finished_items(
     array['0505','0510','1010','1015','1018','1215','1520','2020'],
     array['0510','1015','1520','2025','2530'],
     array['10152530','10182530','12152530'],
     'DX2401')`);
console.log(`품목 ${13 + gen.rows.length}종 (완제품 ${gen.rows.length}종 생성)`);

// --- 단가 ---------------------------------------------------------------------
const price = async (it, sup, p) => {
  await c.query(
    `insert into price_history (item_id, supplier_id, price, effective_from, registered_by)
     values ($1,$2,$3,current_date,$4)`, [it, sup, p, admin]);
  await c.query(
    `insert into item_supplier (item_id, supplier_id, current_price) values ($1,$2,$3)
     on conflict (item_id, supplier_id) do update set current_price = excluded.current_price`,
    [it, sup, p]);
};
await price(raw, supA, 22000);
await price(rgAlk, supB, 48000);
await price(rgH2O2, supB, 52000);
await price(tyvek, supC, 320);
await price(pouch, supC, 140);
await price(label, supC, 60);
console.log('단가 6건');

// --- 채번 규칙 ----------------------------------------------------------------
/*
 * 사내에서 정한 번호 체계다 (사용자 결정 2026-09-07).
 *
 *   자재 로트   R/P/L/M{YYMMDD}-{일련 2}   접두어가 품목 종류를 따른다 (원액은 L)
 *   작업지시    WO-{YYMMDD}-{일련 2}
 *   배치        B{YYMMDD}-{일련 2}       날짜는 배치생산시작일 (= 작업지시일)
 *   제조번호    GM-{YYMMDD}{일련 2}      날짜는 제조일
 *
 * 시연 자료가 실제 체계를 쓰게 둔다. 그래야 `npm run fresh` 와 인쇄 대조가
 * 종류별 규칙과 날짜 인자(0097)를 **실제로 지나간다.** 시연만 옛 형식으로
 * 두면 새 길이 시험에서 잠들어 있게 된다.
 *
 * 멸균 배치와 일탈은 아직 사내 형식이 정해지지 않았다. 정해지면 바꾼다.
 */
const rule = (target, pattern, width, reset = 'DAILY', type = null) =>
  c.query(
    `insert into numbering_rule (target, item_type, pattern, reset, seq_width,
                                 effective_from, registered_by)
     values ($1::numbering_target,$6::item_type,$2,$3::reset_cycle,$4,current_date,$5)
     on conflict do nothing`, [target, pattern, reset, width, admin, type]);
await rule('MATERIAL_LOT', 'R{YY}{MM}{DD}-{SEQ:2}', 2, 'DAILY', 'RAW');
await rule('MATERIAL_LOT', 'P{YY}{MM}{DD}-{SEQ:2}', 2, 'DAILY', 'PACK');
/*
 * 사내에서 만든 원액은 L 로 시작한다 (WS-03 작업표준서 준비 1.8 의 관리번호
 * 'L-날짜-일련' 꼴). 번호의 날짜는 제조일이다 (0097). 공통 규칙(M)과 접두어가
 * 같으면 같은 날 lot_no 고유 제약에서 부딪히므로 접두어를 달리 둔다.
 */
await rule('MATERIAL_LOT', 'L{YY}{MM}{DD}-{SEQ:2}', 2, 'DAILY', 'SOLUTION');
/*
 * 시약과 소모품은 둘 다 M 이다. 그렇다고 규칙을 둘로 나누면 **카운터도 둘**이라
 * 같은 날 둘 다 01 이 나오고 lot_no 고유 제약에서 막힌다 (N-33).
 * 예외인 종류만 종류별로 두고 나머지는 공통 규칙 하나가 받는다.
 */
await rule('MATERIAL_LOT', 'M{YY}{MM}{DD}-{SEQ:2}', 2, 'DAILY');
await rule('WORK_ORDER',   'WO-{YY}{MM}{DD}-{SEQ:2}', 2);
await rule('BATCH',        'B{YY}{MM}{DD}-{SEQ:2}', 2);
await rule('PRODUCT_LOT',  'GM-{YY}{MM}{DD}{SEQ:2}', 2);
/* 멸균 배치번호는 생산 배치번호와 같다 - 한 발송이 한 배치다 (0099) */
await rule('STERIL_BATCH', '{BATCH}', 2, 'NEVER');
await rule('DEVIATION',    'DV-{YY}-{SEQ:3}', 3, 'YEARLY');
console.log('채번 규칙 9종 (자재 로트는 원자재 R · 포장재 P · 원액 L · 나머지 M)');

// --- 제품표준서 ---------------------------------------------------------------
const fin = await val(`select id from item where code = 'PD05050510'`);
let dm = await val(`select id from device_master where item_id = $1 and revision = 'Rev.02'`, [fin]);
if (!dm) {
  dm = await val(
    /*
     * 허가 번호도 심는다 (0095). 심지 않으면 라벨요청서의 그 칸이 비고,
     * 인쇄 대조가 값이 비었다는 이유로 건너뛴다 - 그러면 그 확인이
     * 잠들어 있게 된다 (2026-09-02 에 제조소 표시에서 같은 일이 있었다).
     *
     * 지시가 나간 뒤에는 못 바꾸므로 (0095) 여기서 함께 넣어야 한다.
     */
    `insert into device_master (item_id, revision, status, effective_from,
                                verified_by, verified_at, license_no)
     values ($1,'Rev.02','ACTIVE',current_date,$2,now(),$3) returning id`,
    [fin, admin, '제허 26-1234호 (시연 자료)']);

  /*
   * 마지막 칸은 보통 몇 일차에 하는 공정인가다. 참고값이라 실제 기록 일차를
   * 제약하지 않는다. 아래 배분은 흐름을 보이기 위한 예시이며, 실제 값은
   * 생산관리자가 제품 등록 화면에서 넣는다.
   */
  const OPS = [
    [1,  'WS-DX2401-01', 'NaCl 처리·세척', false, 1],
    [2,  'WS-DX2401-02', '초임계 가공',     false, 1],
    [3,  'WS-DX2401-03', '알칼리 처리',     false, 2],
    [4,  'WS-DX2401-04', 'H₂O₂ 처리',       false, 2],
    [5,  'WS-DX2401-05', '세척',            false, 2],
    [6,  'WS-DX2401-06', '동결건조',        false, 3],
    [7,  'PI-DX2401-01', '1차 반제품 검사', false, 4],
    [8,  'WS-DX2401-07', '재단',            false, 4],
    [9,  'WS-DX2401-08', '포장(1·2차)',     true , 5],
    [10, 'PI-DX2401-02', '2차 반제품 검사', true , 5],
    [11, 'WS-DX2401-09', '멸균(외부 위탁)', true , 6],
    [12, 'FI-DX2401-01', '완제품 검사',     true , 7],
  ];
  const ops = {};
  for (const [seq, code, name, ac, day] of OPS) {
    ops[code] = await val(
      `insert into dmr_operation
         (device_master_id, seq, code, name, after_cutting, typical_day)
       values ($1,$2,$3,$4,$5,$6) returning id`, [dm, seq, code, name, ac, day]);
  }

  const TIER3 = [[1,10,1],[11,20,2],[21,30,3]];                       // 시약 10장 단위
  const TIER6 = [[1,5,1],[6,10,2],[11,15,3],[16,20,4],[21,25,5],[26,30,6]]; // 타이백 5장 단위
  /*
   * 20X PBS 원액 (L). 10장 이하 0.8 L, 10장 초과 1.6 L 로 두 구간이다 - WS-03 작업표준서
   * 작업 표 No.2 의 값이다. 21~30장 구간은 제품표준서가 따로 정하는 값이라 여기서는
   * 11장 이상을 한 구간으로 둔다. 시연 자료이고 실값은 제품표준서에서 옮겨 적는다.
   */
  const TIER_PBS = [[1,10,0.8],[11,30,1.6]];

  const tierBom = async (op, it, tiers) => {
    const b = await val(
      `insert into dmr_bom (operation_id, component_item_id, basis)
       values ($1,$2,'SHEET_TIER') returning id`, [op, it]);
    for (const [lo, hi, q] of tiers) {
      await c.query(
        `insert into dmr_bom_tier (dmr_bom_id, min_sheets, max_sheets, qty)
         values ($1,$2,$3,$4)`, [b, lo, hi, q]);
    }
  };
  const unitBom = (op, it, per) =>
    c.query(`insert into dmr_bom (operation_id, component_item_id, basis, qty_per_unit)
             values ($1,$2,'PER_UNIT',$3)`, [op, it, per]);

  await tierBom(ops['WS-DX2401-01'], rgNaCl, TIER3);
  await tierBom(ops['WS-DX2401-03'], rgAlk,  TIER3);
  /*
   * 알칼리 처리와 세척에 20X PBS 원액이 든다. 원액도 자재 로트라서 S01 이 투입 로트를
   * 묻고 S05 가 "원액 로트를 기록하거나 해당없음 사유를 적기 전에는 다음 공정으로
   * 못 간다" 를 건다. 세척(WS-05)에는 근거 없이 걸어 두었던 에탄올 대신 원액을 둔다.
   */
  await tierBom(ops['WS-DX2401-03'], pbs,    TIER_PBS);
  await tierBom(ops['WS-DX2401-04'], rgH2O2, TIER3);
  await tierBom(ops['WS-DX2401-05'], pbs,    TIER_PBS);
  await tierBom(ops['WS-DX2401-08'], tyvek,  TIER6);
  await unitBom(ops['WS-DX2401-08'], pouch, 1);
  await unitBom(ops['WS-DX2401-08'], label, 2);
  await unitBom(ops['WS-DX2401-09'], box, 0.02);   // 50개 박스 하나
  // 배치당 예상 생산수량 (계획 참고값). 시연 재단 실적 120+60+24 와 같게
  // 제품 최상위 관리 코드. 형명(PD…)은 그 아래의 규격이다
  await c.query(
    `update device_master
        set expected_units = 204, load_unit = '장',
            product_code = 'DX2401', product_name = '돈피 진피',
            sample_basis = '예시 값 · 실제 검사기준서의 표로 바꾸십시오'
      where id = $1`, [dm]);

  /*
   * 완제품검사 시료 채취 기준. 생산 수량 구간별 시료 수다.
   *
   * 아래 숫자는 구조를 보이기 위한 예시다. 실제 값은 검사기준서의 표를 그대로
   * 옮겨야 하며, 근거 문구도 그 문서 번호로 바꿔야 한다. 시스템이 정하지 않는다.
   */
  for (const [lo, hi, n] of [[1, 50, 3], [51, 150, 5], [151, null, 8]]) {
    await c.query(
      `insert into sample_plan (device_master_id, min_qty, max_qty, sample_qty, registered_by)
       values ($1,$2,$3,$4,$5)
       on conflict (device_master_id, min_qty)
         do update set max_qty = excluded.max_qty, sample_qty = excluded.sample_qty`,
      [dm, lo, hi, n, admin]);
  }
  console.log('제품표준서 Rev.02 · 공정 12 · 자재 구성표 9 · 예상 204개 · 시료 구간 3');

  /*
   * 설비.
   *
   * 공정에 걸어 두면 현장 화면이 그 공정에 걸린 것만 타일로 보여 준다.
   * 고르는 것을 강제하지 않는다 - 차단은 S01~S05 뿐이다.
   */
  /*
   * 구입 정보와 감가상각도 함께 심는다 (0076). 이것이 없으면 원가 화면의 설비
   * 몫이 0원이고, 그 화면이 무엇을 하는지 보이지 않는다.
   *
   * ── 기준 월 가동시간을 160 으로 두지 않는다 ─────────────────────────────
   * 사무직 근무시간을 그대로 쓰면 안 된다. 3인 현장에서 배치는 이따금 돌고,
   * 초임계 장비는 한 배치에 몇 시간만 쓴다. 160 으로 나누면 시간당 상각비가
   * 실제보다 훨씬 작게 나와 원가가 얇아진다. 설비마다 실제로 도는 시간에
   * 가깝게 둔다.
   *
   * ── 판 곳은 지어낸 이름이다 ─────────────────────────────────────────────
   * 다른 시연 자료(한국바이오소재 · 대한시약 · 신규포장)와 같은 결이다.
   * 전화는 자리만 채운 번호이고 주소는 example 도메인이라 실재하지 않는다.
   * 실무 착수 때 DB 를 새로 올리므로 이 값은 남지 않는다.
   */
  const eq = {};
  for (const [code, name, note, at, buy] of [
    ['SC-01', '초임계 가공 장비',   'CO₂ 초임계', ['WS-DX2401-02'],
      { on: '2024-03-14', price: 180000000, life: 120, hours: 30,
        v: ['대성정밀', '이정훈', '02-1234-0101', 'sales@daesung.example',
            'https://daesung.example', '경기도 화성시 동탄산단로 12'] }],
    ['MX-01', '교반기 1호',         null,         ['WS-DX2401-01', 'WS-DX2401-03'],
      { on: '2024-05-02', price: 4200000, life: 60, hours: 50,
        v: ['태산기계', '최민재', '051-1234-0404', 'info@taesan.example', null,
            '부산광역시 강서구 녹산산단로 88'] }],
    ['MX-02', '교반기 2호',         null,         ['WS-DX2401-04', 'WS-DX2401-05'],
      { on: '2024-05-02', price: 4200000, life: 60, hours: 50,
        v: ['태산기계', '최민재', '051-1234-0404', 'info@taesan.example', null,
            '부산광역시 강서구 녹산산단로 88'] }],
    ['FD-01', '동결건조기',         null,         ['WS-DX2401-06'],
      { on: '2024-03-14', price: 85000000, life: 120, hours: 40,
        v: ['한빛열기계', '박서연', '031-1234-0202', 'hanbit@hanbit.example',
            'https://hanbit.example', '경기도 안성시 공단로 45'] }],
    ['CT-01', '재단기',             null,         ['WS-DX2401-07'],
      { on: '2025-01-20', price: 12000000, life: 60, hours: 40,
        v: ['우진기공', '김도윤', '032-1234-0303', 'woojin@woojin.example', null,
            '인천광역시 남동구 남동대로 210'] }],
    ['SL-01', '실링기',             '1·2차 포장', ['WS-DX2401-08'],
      { on: '2025-01-20', price: 6500000, life: 60, hours: 40,
        v: ['우진기공', '김도윤', '032-1234-0303', 'woojin@woojin.example', null,
            '인천광역시 남동구 남동대로 210'] }],
  ]) {
    eq[code] = await val(
      `insert into equipment
         (code, name, note,
          purchased_on, purchase_price, useful_life_months, salvage_value, monthly_hours,
          vendor_name, vendor_contact_name, vendor_phone, vendor_email,
          vendor_site, vendor_address)
       values ($1,$2,$3,$4::date,$5,$6,0,$7,$8,$9,$10,$11,$12,$13) returning id`,
      [code, name, note, buy.on, buy.price, buy.life, buy.hours, ...buy.v]);
    for (const opCode of at) {
      await c.query(
        `insert into operation_equipment (operation_id, equipment_id) values ($1,$2)`,
        [ops[opCode], eq[code]]);
    }
  }
  console.log('설비 6 · 공정 연결 7 · 구입 정보 6');

  /*
   * 공수 단가. 역할별 시간당이다 (0076).
   *
   * 적용일을 시연 배치의 작업일보다 앞에 둔다 - 뒤에 두면 그 기록들은 단가가
   * 없어 공수가 0원으로 잡히고, 원가 화면이 "단가가 없는 기록 N건" 이라고
   * 적는다. 그건 맞는 표시이지만 시연 자료로는 소음이다.
   *
   * 품질책임자는 넣지 않는다. 로그인이 없어 공정 기록을 남기지 않으므로
   * 단가를 넣어도 쓰이는 자리가 없다.
   */
  for (const [role, rate] of [['WORKER', 25000], ['PROD_MGR', 38000]]) {
    await c.query(
      `insert into labour_rate (role, hourly_rate, effective_from, note, registered_by)
       select $1::role_code, $2, date '2026-01-01', '시연용 예시 단가', $3
        where not exists (select 1 from labour_rate where role = $1::role_code)`,
      [role, rate, admin]);
  }
  console.log('공수 단가 2');

  /*
   * 밸리데이션 이력. 서면 보고서 번호가 근거다.
   * 전부 유효하게 둔다 - 시연 자료가 처음부터 검토 지원에 걸리면 그 표시가
   * 소음이 된다. 기한 경과 화면은 지난 날짜로 하나 등록해 보이면 된다.
   */
  let vi = 0;
  for (const code of Object.keys(eq)) {
    vi += 1;
    await c.query(
      `insert into equipment_validation
         (equipment_id, performed_on, valid_until, report_no, registered_by)
       select $1, date '2026-07-01', date '2027-06-30', $2, $3
        where not exists (select 1 from equipment_validation
                           where equipment_id = $1 and report_no = $2)`,
      [eq[code], `VAL-2026-${String(vi).padStart(3, '0')}`, admin]);
  }
  console.log('밸리데이션 이력 6');
}

// --- 자재 입고 ----------------------------------------------------------------
/*
 * 로트번호는 합격판정일자로 만든다 (0097). 화면이 그렇게 하므로 시연도 같은
 * 자리에서 같은 값을 준다 - 여기만 오늘로 채우면 시연 번호와 실제 번호의
 * 모양이 갈린다.
 */
const receive = async (it, sup, qty, price, opts = {}) => {
  const qcOn = opts.qc ?? (await val(`select (timezone('Asia/Seoul', now()))::date`));
  const lot = await val(`select next_number('MATERIAL_LOT', $1, $2::date)`, [it, qcOn]);
  return val(
    `insert into material_lot (item_id, lot_no, supplier_id, supplier_lot_no, coa_no,
       coa_date, received_at, registered_by, qty_received, qty_available, unit_price,
       expiry_date, location, thickness_band, qc_passed_on, purchase_order_id)
     values ($1,$2,$3,$4,$5,current_date,now(),$6,$7,$7,$8,$9::date,$10,$11,$12::date,$13)
     returning id`,
    [it, lot, sup, opts.slot ?? 'SL-' + lot.slice(-4), opts.coa ?? 'COA-' + lot.slice(-4),
     admin, qty, price, opts.expiry ?? null, opts.loc ?? null, opts.band ?? null, qcOn,
     opts.po ?? null]);
};

/* ---------------------------------------------------------------------------
   지어낸 자재는 기준정보가 아니다 (4차 감사 C2)

   실무 착수 절차 ② 가 `reset-db --prod --erase --base` 를 지시했다(그 도구는 bb31062 에서 지웠다). 그
   `--base` 가 이 파일을 불렀는데, 이 파일은 기준정보만 넣지 않는다. 자재
   로트 11건과 **지어낸 성적서 번호**('COA-' + 로트 뒤 네 자리), 지어낸
   공급자 로트번호, 발주 한 건이 함께 들어간다.

   그 로트는 AVAILABLE 이라 발행 화면 고르개에 뜬다. 첫 배치에 고르면
   **존재하지 않는 성적서 번호가 작업지시서와 제조기록서와 계보에 박힌다.**
   material_lot 은 삭제가 걷혀 있어 되돌릴 길이 없고, demo_marker 도 서지
   않으므로 착수 문서가 "표식 0개" 를 ② 가 제대로 됐다는 증거로 읽는다.

   기준정보(품목 · 공급자 · 제품표준서 · 설비 · 채번 규칙 · 형명 체계)와
   **지어낸 자료**를 가른다. SEED_BASE_ONLY=1 이면 앞의 것만 넣는다.
--------------------------------------------------------------------------- */
const BASE_ONLY = process.env.SEED_BASE_ONLY === '1';

const have = await val(`select count(*)::int from material_lot`);
if (BASE_ONLY) {
  console.log('자재 로트 · 발주  건너뜀 (기준정보만 넣습니다)');
} else if (Number(have) === 0) {
  await receive(raw, supA, 30, 22000, { band: '0510', loc: '냉장-1', expiry: '2027-02-28' });
  await receive(raw, supA, 28, 22500, { band: '1015', loc: '냉장-2', expiry: '2027-03-31' });
  await receive(rgAlk, supB, 8, 48000, { loc: '시약장-A', expiry: '2027-01-31' });
  await receive(rgH2O2, supB, 8, 52000, { loc: '시약장-A', expiry: '2026-10-31' });
  await receive(rgNaCl, supB, 100, 3200, { loc: '시약장-B' });
  await receive(rgEtOH, supB, 60, 4800, { loc: '시약장-B' });
  /*
   * 원액은 입고하지 않는다 - 사내에서 만든다. 대신 그 원료 시약 셋을 받아 둔다
   * (넷째인 NaCl 은 위에 있다). 원액 로트는 seed-flow 가 make_solution_lot 으로
   * 이 로트들에서 세운다. 단가가 있어야 원액 단가가 계산된다.
   */
  await receive(rgKCl, supB, 5, 9000, { loc: '시약장-B' });
  await receive(rgNa2P, supB, 5, 12000, { loc: '시약장-B' });
  await receive(rgKH2P, supB, 5, 15000, { loc: '시약장-B' });
  await receive(tyvek, supC, 200, 320, { loc: '포장-1' });
  await receive(pouch, supC, 600, 140, { loc: '포장-1' });
  await receive(label, supC, 1000, 60, { loc: '포장-2' });
  await receive(box, supC, 60, 2400, { loc: '포장-2' });
  console.log('자재 로트 13건');
}

/* ---------------------------------------------------------------------------
   사용기간 연장 이력

   이것이 없으면 출하 승인 요청서의 **유효기한 근거** 칸이 늘 "품목 기본값
   (안정성 보고서 미등록)" 으로만 나온다. 품질책임자가 그 종이 위에 서명하는데
   근거가 한 종류뿐이면 그 칸이 무엇을 하는 자리인지 시연에서 안 보인다 (§7).

   시스템이 판정하지 않는다 (§1). 서면 안정성 시험 보고서의 결론과 번호를
   옮겨 적을 뿐이고, 여기 값도 지어낸 것이다.
--------------------------------------------------------------------------- */
if (!BASE_ONLY) {
  const finLots = await c.query(
    `select id from item where type = 'FIN' order by code limit 3`);
  for (const [i, f] of finLots.rows.entries()) {
    await c.query(
      `insert into shelf_life_history (item_id, months, effective_from,
         study_report_no, study_date, approved_by)
       values ($1, 24, current_date - 200, $2, current_date - 210, $3)
       on conflict do nothing`,
      [f.id, `STB-2026-${String(i + 1).padStart(3, '0')} (시연 자료)`, admin]);
  }
  console.log(`사용기간 연장 이력 ${finLots.rows.length}건 (24개월 · 안정성 보고서)`);
}

// --- 발주 ---------------------------------------------------------------------
/*
 * 상태를 섞어 둔다. 발주 화면이 "주문함 · 입고됨 · 취소" 를 어떻게 갈라
 * 보여 주는지가 한 건으로는 안 보인다.
 */
if (!BASE_ONLY) {
  /*
   * 상태를 손으로 박지 않는다 (0102).
   *
   * 전에는 RECEIVED 로 적어 두었는데 그 발주로 들어온 자재 로트가 하나도
   * 없었다 - 화면이 "입고 완료 · 입고 0" 을 보이게 된다. 이제 상태는 입고
   * 누계가 정하므로, 들어왔다고 하려면 실제로 넣는다.
   *
   * 취소만 예외다. 그것은 누계가 아니라 사람이 내린 결정이다.
   */
  const po = async (no, item, sup, qty, price, days, opts = {}) => {
    const id = await val(
      `insert into purchase_order (po_no, item_id, supplier_id, qty, unit_price,
         ordered_at, expected_at, status, ordered_by)
       values ($1,$2,$3,$4,$5,
               (current_date - ($6 || ' days')::interval)::date,
               (current_date - ($6 || ' days')::interval)::date + 30,$7,$8)
       on conflict (po_no) do update set po_no = excluded.po_no
       returning id`,
      [no, item, sup, qty, price, days, opts.cancelled ? 'CANCELLED' : 'ORDERED', admin]);
    if (opts.got) await receive(item, sup, opts.got, price, { po: id });
    return id;
  };

  await po('PO-2026-001', raw,    supA, 20,  22000, 0);
  /* 절반만 들어온 발주. 남은 7 이 화면에 뜨고 다음 입고를 여기 붙일 수 있다 */
  await po('PO-2026-002', rgAlk,  supB, 12,  48000, 5,  { got: 5 });
  await po('PO-2026-003', tyvek,  supC, 400, 320,   40, { got: 400 });
  await po('PO-2026-004', pouch,  supC, 800, 140,   40, { got: 800 });
  await po('PO-2026-005', rgH2O2, supB, 6,   52000, 20, { cancelled: true });
  console.log('발주 5건 (발주중 1 · 부분 입고 1 · 입고 완료 2 · 취소 1)');
}

console.log('\n완료. 로그인 계정');

console.log('  000000  개발 계정   시스템관리자');
console.log('  100200  박생산관리  생산관리자');
console.log('  200100  김작업      작업자');
console.log('  200200  이작업      작업자');
console.log('  800100  대표 열람   열람자');
console.log('  900100  정품질책임  품질책임자     기록과 종이를 열람한다');
console.log(`
  이번 시드의 비밀번호  ${DEMO_PIN}   (지금 적어 둘 것. 다시 볼 수 없다)`);

await c.end();
