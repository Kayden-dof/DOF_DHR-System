/* ---------------------------------------------------------------------------
   시연용 전 공정 진행

   seed-demo가 만든 기준정보 위에서 배치 하나를 끝까지 밀어 본다.
   화면을 눌러 만드는 것과 같은 문장을 같은 순서로 쓴다. 규칙을 우회하는
   경로는 쓰지 않는다. 인쇄 잠금(S04)도 그대로 걸리므로 순서를 지켜야 한다.

   운영 자료에는 쓰지 않는다. 로컬 시연 자료를 채우는 용도다.
--------------------------------------------------------------------------- */
import pg from 'pg';
import { sessionCookie } from './session-cookie.mjs';
import { printOut } from './issue-print.mjs';
import { pgSsl } from './pgssl.mjs';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL이 없습니다');

const client = new pg.Client({ connectionString: url, ssl: pgSsl(url, process.cwd()) });
await client.connect();

/*
 * 자료를 심기 전의 감사추적 마지막 번호를 잡아 둔다 (4차 감사 D2).
 *
 * 표식이 자료보다 뒤에 찍히므로, 그 앞에 무엇이 있었는지 나중에는 알 수
 * 없다. 지금 잡아 두어야 "이 DB 에는 시연 자료 말고 없다" 가 증명이 된다.
 */
const auditBefore = Number(
  (await client.query('select coalesce(max(id), 0)::bigint b from audit_log')).rows[0].b);

/** 화면과 같은 방식으로 행위자를 심는다. */
async function as(userId, fn) {
  await client.query('begin');
  try {
    await client.query('set local role app_role');
    await client.query(`select set_config('app.user_id', $1, true)`, [userId]);
    const r = await fn();
    await client.query('commit');
    return r;
  } catch (e) {
    await client.query('rollback');
    throw e;
  }
}

const one = async (sql, p = []) => (await client.query(sql, p)).rows[0];

/**
 * 출고는 주문 줄로만 한다 (0159 · 사용자 2026-11-25). 그 거래처 · 그 로트 형명으로 주문서를 한 장 내고
 * 줄 id 를 돌려준다. as() 안에서 부른다 (주문서를 적은 사람 = 출고한 사람).
 */
async function orderLineFor(userId, lotId, customer, qty) {
  const c = (await one(`select id from customer where name = $1 order by created_at limit 1`, [customer]))?.id
    ?? (await one(`insert into customer (name, created_by) values ($1,$2) returning id`, [customer, userId])).id;
  const o = (await one(
    `insert into sales_order (customer_id, customer_po_no, ordered_on, created_by)
     values ($1, 'DEMO-' || substr(md5(random()::text), 1, 8), (timezone('Asia/Seoul', now()))::date, $2)
     returning id`, [c, userId])).id;
  return (await one(
    `insert into sales_order_line (sales_order_id, item_id, qty)
     select $1, item_id, $3 from product_lot where id = $2 returning id`, [o, lotId, qty])).id;
}
const val = async (sql, p = []) => Object.values((await one(sql, p)) ?? {})[0];
const all = async (sql, p = []) => (await client.query(sql, p)).rows;

const say = (s) => console.log(`  ${s}`);

/* -------------------------------------------------------------------------- */

const users = Object.fromEntries(
  (await all(`select login_code, id, full_name from app_user`))
    .map((u) => [u.login_code, u]));

const admin = users['000000'];
const mgrUser = users['100200'];
const w1 = users['200100'];
const w2 = users['200200'];

/*
 * 일차를 며칠에 걸쳐 흘릴 것인가.
 *
 * 1일차가 오늘에서 이만큼 앞이고, 일차가 하나 오를 때마다 하루씩 다가온다.
 * 지시서도 이만큼 앞서 발행된 것으로 만든다 - 그래야 작업일이 발행일 뒤에
 * 온다 (0052 · trg_pr_workdate).
 */
const FLOW_DAYS = 30;

/* ---------------------------------------------------------------------------
   종이는 인쇄 화면이 뽑는다

   시드가 record_print 에 직접 넣지 않는다 (§10). 넣으면 자료 식별자를 만드는
   자리가 둘이 되고, 실제로 갈라져 있었다 - 시드는 sha256, 앱은 PRINT_SECRET 을
   섞은 HMAC 이라 값이 아예 달랐다. 그래서 시연 자료의 종이를 열람하면 전부
   "그 뒤에 자료가 바뀌었습니다" 가 떴다 (2026-09-09).

   화면을 열고 **인쇄 단추를 누르면** 앱이 회차를 매기고 해시를 만들고 묶음을
   잠근다 (2026-09-16). 하나뿐인 자리다.

   여는 것만으로는 아무것도 남지 않으므로 시드도 사람과 같은 순서를 밟는다 -
   화면이 내준 발행권으로 발행한다 (scripts/issue-print.mjs).

   PRINT_BASE 가 없으면 안 뽑는다. 그때는 잠금도 없다 - 인쇄가 곧 잠금이므로
   (S04) 종이 없이 잠그는 길을 따로 내지 않는다.
--------------------------------------------------------------------------- */
const PRINT_BASE = process.env.PRINT_BASE || '';

/**
 * 출하 승인 요청서를 실제로 뽑고 그 번호를 돌려준다.
 *
 * 번호는 발행이 정해 대장에 남긴다 (0111). 전에는 시드가 `RR-HIST-260714` 같은
 * 값을 지어내 출고에 적었고 - **형식도 다르고 가리키는 종이도 없었다** - 그 뒤엔
 * 형식을 여기서 한 번 더 조립했다. 이제 찍힌 값을 그대로 읽어 온다.
 *
 * 못 뽑으면 번호를 지어내지 않고 null 을 낸다. 출고는 그 번호 없이 적히지
 * 않으므로(0026 · 0111) 거기서 멈추는 것이 맞다.
 */
async function releaseRequest(woId, batchNo, picks) {
  if (!PRINT_BASE) return null;
  const sel = picks.map((p) => `${p.id}:${p.qty}`).join(',');
  await paper(`/print/release-request/${woId}?sel=${sel}`, mgrUser.id);
  return val(
    `select doc_no from record_print
      where kind = 'RELEASE_REQUEST' and work_order_id = $1
      order by seq desc limit 1`, [woId]);
}

/** 그 사람으로 인쇄 화면을 열고 인쇄 단추를 누른다 */
async function paper(path, userId) {
  if (!PRINT_BASE) return null;
  const out = await printOut(PRINT_BASE, path, sessionCookie(userId));
  if (out.status !== 200) {
    throw new Error(`인쇄 화면이 열리지 않았습니다 (${out.status}) ${path}`);
  }
  /*
   * 발행권이 없으면 뽑힌 종이가 없다는 뜻이다. 조용히 넘어가면 시연 자료에
   * 종이가 빠진 채 서고, 그 빈 자리는 나중에 채울 수 없다.
   */
  if (out.issued.length === 0) {
    throw new Error(`발행권이 실리지 않았습니다 ${path}`);
  }
  const bad = out.issued.find((x) => !x.ok);
  if (bad) throw new Error(`인쇄가 등록되지 않았습니다 (${bad.reason}) ${path}`);
  return true;
}

/* ---------------------------------------------------------------------------
   지난 날짜의 자재 로트

   전에는 이 일을 두 곳이 따로 했다 - 지난 기록 배치는 제 날짜로 만들고, 주
   배치는 seed-demo 가 **오늘** 만들어 둔 로트를 집었다. 그래서 주 배치만
   합격판정일이 발행일보다 한 달 늦었다 (2026-09-08).

   번호도 그날 날짜로 선다 (0097). 번호에 박힌 날짜와 합격판정일이 갈리면
   그 번호가 무엇을 가리키는지 알 수 없다.
--------------------------------------------------------------------------- */
async function backdatedLot(itemId, day, qty, { band = null, price = null } = {}) {
  const no = await val(`select next_number('MATERIAL_LOT', $1, $2::date)`, [itemId, day]);
  /* 번호 꼬리를 그대로 쓰면 `COA-4-01` 같은 글이 나온다. 숫자만 남긴다 */
  const tag = no.replace(/[^0-9]/g, '').slice(-6);
  const sup = await val(`select id from supplier order by code limit 1`);
  const id = await as(mgrUser.id, () => val(
    `insert into material_lot (item_id, lot_no, supplier_id, supplier_lot_no, coa_no,
       coa_date, received_at, registered_by, qty_received, qty_available, unit_price,
       thickness_band, expiry_date, qc_passed_on)
     values ($1,$2,$3,$4,$5,$6::date,$6::date,$7,$8,$8,$9,$10,
             ($6::date + interval '18 months')::date, $6::date) returning id`,
    [itemId, no, sup, 'SL-' + tag, 'COA-' + tag, day, admin.id, qty, price, band]));
  return { id, no };
}

/* ---------------------------------------------------------------------------
   20X PBS 원액

   원액은 사들이지 않고 사내에서 만든다. 로트는 make_solution_lot 이 세운다 -
   화면의 원액 제조와 같은 문장이다. 원료 줄(SOLUTION)이 원액 로트를 가리키므로
   원료 로트 없이는 원액 로트가 서지 않는다 (S02 의 원액 갈래).

   ── 아래 수량은 처방이 아니다 ─────────────────────────────────────────────
   원액 1 L 에 시약 몇 kg 이 드는지는 이 시스템이 모른다. 처방을 설정으로 넣는
   자리는 아직 없고, 현행 SOP 와 작성자 레퍼런스의 값이 갈려 회신을 기다린다.
   여기 값은 계보와 재고가 움직이는 것을 보이려고 아무렇게나 둔 시연 자료다.
--------------------------------------------------------------------------- */
const PBS_CODE = 'RG-005';
const PBS_BATCH_L = 5;          // 한 번에 만드는 양 (WS-03 작업표준서: 5 L)
const PBS_NOTE = '시연 자료 (처방이 아님)';
/**
 * [원료 품목 코드, 원액 1 L 당 kg, 원료 로트 단가, 새로 받을 때 최소 수량]
 *
 * 마지막 칸은 그 원료를 **원액 말고도 직접 쓰는** 경우의 여유다. NaCl 은 WS-01 이
 * 직접 투입하므로 (같은 로트가 집힌다) 원액 몫만 받으면 그 투입이 재고 검사에 걸린다.
 */
const PBS_MIX = [
  ['RG-003', 0.1, 3200, 5],
  ['RG-006', 0.01, 9000, 1],
  ['RG-007', 0.01, 12000, 1],
  ['RG-008', 0.01, 15000, 1],
];

/**
 * 원액 로트 하나를 세운다.
 *
 * @param madeOn  제조일 (YYYY-MM-DD). 번호의 날짜이고 유효기간의 출발점이다
 * @param litres  제조량
 * @param source  'backdated' - 제조일 전날 받은 원료 로트를 새로 받아 쓴다 (지난 날짜의
 *                공정에 들어갈 원액. 원료가 제조일보다 늦게 받아진 것으로 남지 않게)
 *                'stock' - 지금 재고에서 가장 늦게 받은 로트를 쓴다 (오늘 만드는 원액)
 */
async function makePbs(madeOn, litres, source) {
  const solId = await val(`select id from item where code = $1 and type = 'SOLUTION'`, [PBS_CODE]);
  if (!solId) return null;

  const lotIds = []; const qtys = [];
  for (const [code, perL, price, floor] of PBS_MIX) {
    const itemId = await val(`select id from item where code = $1`, [code]);
    if (!itemId) {
      throw new Error(`원액의 원료 품목 ${code} 가 없습니다. seed-demo 를 먼저 돌리십시오`);
    }
    const need = Number((perL * litres).toFixed(4));
    let lotId;
    if (source === 'stock') {
      lotId = await val(
        `select id from material_lot
          where item_id = $1 and made_on is null and status = 'AVAILABLE'
            and qty_available >= $2
          order by received_at desc, lot_no limit 1`, [itemId, need]);
      if (!lotId) throw new Error(`원료 ${code} 의 재고가 ${need} 에 못 미칩니다`);
    } else {
      /* 원료 로트는 제조일 전날에 받는다. 원액 몫의 세 배, 최소 floor 만큼 */
      const rcv = await val(`select ($1::date - 1)::text`, [madeOn]);
      lotId = (await backdatedLot(itemId, rcv, Math.max(floor, Math.ceil(need * 3)), { price })).id;
    }
    lotIds.push(lotId); qtys.push(need);
  }

  const id = await as(mgrUser.id, () => val(
    `select make_solution_lot($1, $2::date, $3, $4::uuid[], $5::numeric[], $6)`,
    [solId, madeOn, litres, lotIds, qtys, PBS_NOTE]));
  return one(`select id, lot_no, qty_received from material_lot where id = $1`, [id]);
}

/** 진행할 배치를 찾는다. 없으면 화면과 같은 절차로 하나 발행한다. */
async function pickWorkOrder() {
  const found = await one(
    `select wo.id, wo.batch_no, wo.sheet_count, wo.device_master_id,
            (timezone('Asia/Seoul', now()))::date
              - (timezone('Asia/Seoul', wo.issued_at))::date as age
       from work_order wo
      where wo.status in ('ISSUED','IN_PROCESS')
      order by wo.issued_at limit 1`);
  if (found) {
    /*
     * 일차를 하루씩 물리려면 지시가 그만큼 앞서 있어야 한다. 모자라면
     * 억지로 밀지 않고 그렇다고 말한다 - 조용히 같은 날에 몰아 넣으면
     * 일차가 넷인데 실작업일이 하나가 된다 (§4.6 · §11).
     */
    if (Number(found.age) < FLOW_DAYS) {
      throw new Error(
        `이어 갈 배치 ${found.batch_no} 의 지시일이 ${found.age}일 전입니다. `
        + `일차를 ${FLOW_DAYS}일에 걸쳐 물리려면 그만큼 앞서야 합니다. `
        + '빈 DB 라면 이 스크립트가 스스로 발행하도록 지시서를 비우십시오.');
    }
    return found;
  }

  const dm = await one(
    `select dm.id, dm.revision from device_master dm
      where dm.verified_at is not null order by dm.effective_from desc limit 1`);
  const rawItemId = await val(`select id from item where type = 'RAW' order by code limit 1`);
  if (!dm || !rawItemId) return null;

  /*
   * 이 배치의 원재료를 **발행일에 맞춰** 새로 받는다.
   *
   * 전에는 seed-demo 가 오늘 만들어 둔 로트를 집었다. 지시는 30일 전으로
   * 물리면서 자재는 오늘 것을 쓰니, 계보에 "받기 한 달 전에 그 자재로 지시를
   * 냈다" 가 남았다. 원재료 로트번호는 작업 지시서에 인쇄되므로 (§7) 종이에도
   * 그대로 나갔다.
   *
   * seed-demo 의 로트는 그대로 재고에 남는다 - 발행 화면 고르개에 뜰 것이
   * 있어야 시연에서 지시서를 새로 낼 수 있다.
   */
  const flowDay = await val(
    `select ((timezone('Asia/Seoul', now()))::date - ${FLOW_DAYS})::text`);
  const raw = await backdatedLot(rawItemId, flowDay, 30, { band: '0510', price: 22000 });

  /*
   * 발행자는 생산과 품질 두 사람이어야 한다 (work_order 검사 제약).
   *
   * ── 지시일을 뒤로 물린다 ────────────────────────────────────────────
   * 아래 공정 기록은 하루에 한 일차씩 30일에 걸쳐 흐른다. 그런데 지시를
   * 지금 발행하면 1일차 작업일이 발행일보다 앞서게 되고, 0052 의
   * `trg_pr_workdate` 가 그것을 막는다 - **맞는 차단이다.** 종이가 나오기
   * 전에 일한 기록은 있을 수 없다.
   *
   * 실제 배치도 발행이 먼저이고 작업이 나중이다. 시연도 그 모양이어야 한다.
   *
   * 이 값을 박아 두었다가 오늘이 그 날짜를 지나면 조용히 깨진다 - 실제로
   * 그랬다 (2026-09-02). 지금은 오늘에서 세어 정한다.
   */
  const id = await as(mgrUser.id, async () => {
    /*
     * 번호의 날짜는 **발행일**이다 (0097). 이 지시는 오늘에서 FLOW_DAYS 만큼
     * 뒤로 물려 발행하므로 번호도 그 날짜로 서야 한다. 오늘로 채우면 종이의
     * 발행일과 번호에 박힌 날짜가 갈린다.
     */
    const at = `(timezone('Asia/Seoul', now()))::date - ${FLOW_DAYS}`;
    const woNo = await val(`select next_number('WORK_ORDER', null, ${at})`);
    const batchNo = await val(`select next_number('BATCH', null, ${at})`);
    return val(
      `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision,
                               material_lot_id, sheet_count, issued_by_prod, issued_by_qa,
                               issued_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,
               timezone('Asia/Seoul',
                 (timezone('Asia/Seoul', now()))::date - ${FLOW_DAYS})) returning id`,
      [woNo, batchNo, dm.id, dm.revision, raw.id, 20, w1.id, mgrUser.id]);
  });
  return one(
    `select id, batch_no, sheet_count, device_master_id from work_order where id = $1`, [id]);
}

const wo = await pickWorkOrder();

if (!wo) {
  console.log('발행할 제품표준서나 원재료 로트가 없습니다. 기준정보를 먼저 넣으십시오.');
  await client.end();
  process.exit(0);
}
console.log(`배치 ${wo.batch_no}`);

const ops = await all(
  `select id, seq, code, name, after_cutting from dmr_operation
    where device_master_id = $1 order by seq`, [wo.device_master_id]);
const opBy = Object.fromEntries(ops.map((o) => [o.code.replace('-DX2401', ''), o]));

/**
 * 공정 자재 구성표에서 쓸 로트를 찾는다.
 *
 * 원액(제조일이 있는 로트)은 **그 작업일까지 만들어진 것**만 쓴다. 오늘 만든 원액을
 * 30일 전 공정에 넣으면 계보가 "만들기 전에 썼다" 가 된다. 입고 로트는 제조일이
 * 없어 이 조건에 걸리지 않는다.
 */
async function bomLots(opId, workDate) {
  return all(
    `select b.component_item_id, i.name, i.usage_uom, b.basis, b.qty_per_unit,
            (select ml.id from material_lot ml
              where ml.item_id = b.component_item_id and ml.status = 'AVAILABLE'
                and ml.qty_available > 0
                and (ml.made_on is null or ml.made_on <= $2::date)
              order by ml.expiry_date nulls last, ml.received_at limit 1) as lot_id
       from dmr_bom b join item i on i.id = b.component_item_id
      where b.operation_id = $1`, [opId, workDate]);
}

/** 시작 → 자재 → 마감. 화면의 세 단추와 같다. */
/*
 * 공정 시각이 앞으로 흐르게 한다. 모두 같은 시각으로 넣으면 앞 공정 종료보다 뒤
 * 공정 시작이 빨라져서 검토 지원이 전부 시각 모순으로 잡는다. 시연 자료가
 * 경고를 만들어 내면 진짜 경고가 묻힌다.
 */
/*
 * 시계는 **일차마다 아침으로 돌아온다.**
 *
 * 전에는 배치 전체에 걸쳐 40분씩 밀기만 했다. 공정이 서른 번을 넘으면
 * 1,880분(31시간)이 되어 같은 일차의 뒤 공정이 자정을 넘어 다음 날로
 * 넘어갔고, 그러면 앞 공정 종료보다 뒤 공정 시작이 빨라진다.
 */
let clock = 0;
let clockDay = null;

async function runOp(actor, opCode, { day, lot = null, attempt = 1, units = 0, rotation = null } = {}) {
  const op = opBy[opCode];
  if (clockDay !== day) { clock = 0; clockDay = day; }
  const startMin = 480 + clock * 40;   // 08:00 부터 40분 간격
  clock += 1;
  // 그 공정에 걸린 설비가 있으면 첫 번째를 적는다. 현장에서는 타일로 고른다.
  // 참조를 넣으면 종이에 찍힐 코드는 DB 가 그 시점 대장에서 떠 온다 (0032)
  const equip = await val(
    `select id from operation_equipment_list($1) limit 1`, [op.id]);

  /*
   * 시각은 KST 벽시계로 만든 뒤 timezone('Asia/Seoul', ...) 로 감싼다.
   *
   * 감싸지 않으면 시간대 없는 값이 timestamptz 칸에 그대로 들어가 세션 시간대
   * (서버는 UTC) 로 읽힌다. 07:00 으로 넣은 것이 16:00 이 되고, 값이 크면
   * 날짜까지 넘어간다. 실제로 시연 배치에서 앞 공정 시작이 작업일보다 하루 뒤로
   * 찍혀, 검토 지원이 "뒤 공정이 앞 공정보다 빠르다" 를 짚었다 (2026-08-31).
   *
   * 앱은 이 함정이 없다 - work_date 와 started_at 을 같은 순간에서 뽑는다
   * (work_date = KST 오늘, started_at = now()). 여기만 손으로 조립한다.
   *
   * ── 일차마다 다른 날을 준다 ─────────────────────────────────────────────
   * 전에는 전부 오늘 날짜를 찍어서, 1~4일차가 모두 같은 작업일로 나왔다
   * (사용자 지적 2026-09-01). day_no 는 "지시서별 실작업일 순번" 인데
   * (§4.6 · §11) 실작업일이 하루뿐인데 일차가 넷이면 뜻이 어긋난다.
   *
   * 일차 하나에 하루씩 물린다. 같은 일차의 두 작업자는 같은 날이다 - 그건
   * 맞는 모양이고, 그래서 기록지가 두 장 나온다 (§4.9).
   */
  const prId = await as(actor.id, async () => {
    const id = await val(
      `insert into process_record (work_order_id, product_lot_id, operation_id, attempt,
         day_no, work_date, worker_id, rotation_worker_id, equipment_ref, started_at)
       values ($1,$2,$3,$4,$5,
               (timezone('Asia/Seoul', now()))::date - (${FLOW_DAYS} - $5),
               $6,$7,$9,
               timezone('Asia/Seoul',
                 ((timezone('Asia/Seoul', now()))::date - (${FLOW_DAYS} - $5))
                 + ($8 || ' minutes')::interval))
       returning id`,
      [wo.id, lot, op.id, attempt, day, actor.id, rotation, startMin, equip]);
    return id;
  });

  const workDate = await val(
    `select ((timezone('Asia/Seoul', now()))::date - (${FLOW_DAYS} - $1))::text`, [day]);
  for (const b of await bomLots(op.id, workDate)) {
    if (!b.lot_id) continue;
    const qty = await val(`select required_qty($1,$2,$3,$4)`,
      [op.id, b.component_item_id, wo.sheet_count, units]);
    if (qty === null) continue;
    /*
     * 투입 시각도 그 일차의 시각이다.
     *
     * 전에는 기본값(now())에 맡겼다. 공정은 30일 전으로 물려 놓고 투입만
     * 오늘로 찍히니, 계보 화면의 "투입 일시" 칸이 작업일보다 한 달 뒤에
     * 있었다 (2026-09-08). 종료 시각에서 이미 같은 일을 한 번 겪었다.
     */
    await as(actor.id, () =>
      client.query(
        `insert into material_issue (process_record_id, material_lot_id, qty, issued_by,
                                     issued_at)
         values ($1,$2,$3,$4,
                 timezone('Asia/Seoul',
                   ((timezone('Asia/Seoul', now()))::date - (${FLOW_DAYS} - $5))
                   + ($6 || ' minutes')::interval))`,
        [prId, b.lot_id, qty, actor.id, day, startMin + 5]));
  }

  /*
   * 종료도 **시작과 같은 날**에 찍는다.
   *
   * 전에는 여기만 오늘 날짜를 썼다. 시작은 일차만큼 뒤로 물려 놓고 종료는
   * 오늘로 찍으니, 1일차 공정이 29일 동안 돌아간 것으로 남았다. 종이에는
   * 시·분만 나와서 눈에 띄지 않았지만, 검토 지원은 시각으로 보므로
   * **시연 배치마다 시각 모순이 20건씩 떴다** (2026-09-04).
   *
   * 이 파일의 다른 주석이 이미 그것을 경계하고 있었다 - "시연 자료가
   * 경고를 만들어 내면 진짜 경고가 묻힌다." 경계해 놓고 그 자리에서
   * 어겼다.
   */
  await as(actor.id, () =>
    client.query(
      `update process_record
          set ended_at = timezone('Asia/Seoul',
                ((timezone('Asia/Seoul', now()))::date - (${FLOW_DAYS} - $3))
                + ($2 || ' minutes')::interval)
        where id = $1`, [prId, startMin + 30, day]));
  await as(actor.id, () => client.query(`select complete_process($1)`, [prId]));
  say(`${op.code} ${op.name}${lot ? ' · 로트별' : ''} 마감`);
  return prId;
}

/** 일차 마감. 기록서를 인쇄하면 그 묶음이 잠긴다 (S04). */
async function closeDay(actor, day) {
  const n = await val(
    `select count(*)::int from process_record
      where work_order_id = $1 and day_no = $2 and worker_id = $3`,
    [wo.id, day, actor.id]);
  if (!n) return;

  if (!(await paper(`/print/day-record/${wo.id}/${day}/${actor.id}`, actor.id))) {
    say(`${day}일차 ${actor.full_name} - 종이를 안 뽑았습니다 (PRINT_BASE 없음)`);
    return;
  }
  const seq = await val(
    `select max(seq)::int from record_print
      where kind = 'DAY_RECORD' and work_order_id = $1 and day_no = $2 and worker_id = $3`,
    [wo.id, day, actor.id]);
  say(`${day}일차 ${actor.full_name} 마감 · 기록서 ${seq}회차 발행`);
}

/* --- 이 배치가 쓸 원액 ----------------------------------------------------- */

/*
 * 자재 구성표에 원액이 걸려 있으면 WS-03 · WS-05 가 원액 로트를 기록하기 전에는
 * 마감되지 않는다 (S05). 그러니 1일차 작업 전에 원액이 있어야 한다.
 *
 * 1일차 작업일에 만든다 (WS-03 준비 1 이 그날 원액을 만드는 것과 같다). 원료 로트는
 * 그 전날 받은 것으로 남기고, 그래서 원료가 제조일보다 늦게 받아진 계보가 없다.
 */
console.log('\n[원액] 20X PBS');

const bomHasSolution = await val(
  `select exists (select 1 from dmr_bom b
                    join dmr_operation o on o.id = b.operation_id
                    join item i on i.id = b.component_item_id
                   where o.device_master_id = $1 and i.type = 'SOLUTION')`,
  [wo.device_master_id]);
if (bomHasSolution) {
  const day1 = await val(
    `select ((timezone('Asia/Seoul', now()))::date - (${FLOW_DAYS} - 1))::text`);
  const made = await makePbs(day1, PBS_BATCH_L, 'backdated');
  if (!made) throw new Error(`자재 구성표에 원액이 있는데 원액 품목 ${PBS_CODE} 가 없습니다`);
  say(`원액 ${made.lot_no} ${Number(made.qty_received)} L 제조 (제조일 ${day1} · 원료 ${PBS_MIX.length}종)`);
} else {
  say('이 제품표준서의 자재 구성표에는 원액이 없습니다 - 원액 제조를 건너뜁니다');
}

/* --- 1일차. 재단 전 공정 ------------------------------------------------- */

console.log('\n[1일차] 재단 전 공정');

const open = await one(
  `select id from process_record where work_order_id=$1 and ended_at is null limit 1`, [wo.id]);
if (open) {
  await as(w1.id, () => client.query(`select complete_process($1)`, [open.id]));
  say('화면에서 시작해 둔 공정을 마감');
}

const doneCodes = new Set(
  (await all(
    `select o.code from process_record pr join dmr_operation o on o.id=pr.operation_id
      where pr.work_order_id=$1`, [wo.id])).map((r) => r.code.replace('-DX2401', '')));

for (const code of ['WS-01', 'WS-02', 'WS-03', 'WS-04']) {
  if (!doneCodes.has(code)) await runOp(w1, code, { day: 1 });
}

// WS-05 세척. pH 8 초과로 한 번 더 돌린 회차를 남긴다.
await runOp(w1, 'WS-05', { day: 1 });
await runOp(w1, 'WS-05', { day: 1, attempt: 2 });
say('WS-05 재세척 2회차 (pH 8 초과)');

// 같은 날 두 번째 작업자. 기록지가 따로 나오고 잠금도 따로 걸린다.
await runOp(w2, 'WS-06', { day: 1 });

await closeDay(w1, 1);
await closeDay(w2, 1);

/* --- 2일차. 검사와 재단 --------------------------------------------------- */

console.log('\n[2일차] 1차 반제품 검사와 재단');

await runOp(w1, 'PI-01', { day: 2 });
await runOp(w1, 'WS-07', { day: 2, rotation: w2.id });

const cuts = [
  { code: 'PD05050510', qty: 120, sample: 3 },
  { code: 'PD05100510', qty: 60, sample: 2 },
  { code: 'PD10100510', qty: 24, sample: 2 },
];
const lots = [];
for (const c of cuts) {
  const itemId = await val(`select id from item where code = $1`, [c.code]);
  const id = await as(mgrUser.id, () =>
    val(`select cut_product_lot($1,$2,$3,$4,(timezone('Asia/Seoul', now()))::date)`,
      [wo.id, itemId, c.qty, c.sample]));
  const lot = await one(`select id, lot_no, item_id, qty_produced, qty_sample, qty_available
                           from product_lot where id = $1`, [id]);
  lots.push(lot);
  say(`재단 ${c.code} → 제조번호 ${lot.lot_no} (생산 ${c.qty}, 샘플 ${c.sample})`);
}

await closeDay(w1, 2);

/* --- 3일차. 재단 이후 공정 ------------------------------------------------ */

console.log('\n[3일차] 포장과 검사');

for (const lot of lots) {
  await runOp(w2, 'WS-08', { day: 3, lot: lot.id, units: lot.qty_produced });
  await runOp(w2, 'PI-02', { day: 3, lot: lot.id, units: lot.qty_produced });
}
await as(mgrUser.id, () =>
  client.query(`update product_lot set status='PACKED' where id = any($1)`,
    [lots.map((l) => l.id)]));
await closeDay(w2, 3);

/* --- 멸균 위탁 ------------------------------------------------------------ */

console.log('\n[멸균] 외부 위탁');

const sb = await as(mgrUser.id, async () => {
  /* 멸균 배치번호가 생산 배치번호를 따른다 (0099). 화면도 이렇게 부른다 */
  const no = await val(`select next_number('STERIL_BATCH', null, null, $1)`, [wo.batch_no]);
  const id = await val(
    `insert into steril_batch (batch_no, request_no, vendor_name, registered_by)
     values ($1,$2,$3,$4) returning id`,
    [no, 'REQ-2608-01', '한국멸균서비스', mgrUser.id]);
  for (const l of lots) {
    await client.query(
      `insert into steril_batch_lot (steril_batch_id, product_lot_id, qty) values ($1,$2,$3)`,
      [id, l.id, l.qty_available]);
  }
  await client.query(
    `update steril_batch
        set shipped_at = (timezone('Asia/Seoul', now()))::date - 2,
            received_at = (timezone('Asia/Seoul', now()))::date,
            cert_no = 'STC-2608-0007'
      where id = $1`, [id]);
  return { id, no };
});
say(`멸균 배치 ${sb.no} 발송·회수 · 성적서 STC-2608-0007`);

console.log('\n[4일차] 멸균 기록과 완제품 검사');
for (const lot of lots) {
  await runOp(w1, 'WS-09', { day: 4, lot: lot.id, units: lot.qty_produced });
  await runOp(w1, 'FI-01', { day: 4, lot: lot.id, units: lot.qty_produced });
}
await closeDay(w1, 4);

/* --- 출하 승인과 출고 ------------------------------------------------------ */

console.log('\n[출하] 서면 승인 전사와 출고');

for (const lot of lots) {
  await as(mgrUser.id, () =>
    client.query(
      `update product_lot set release_approved_by = $2,
              release_approved_on = (timezone('Asia/Seoul', now()))::date,
              status = 'RELEASE_APPROVED'
        where id = $1`, [lot.id, '정품질']));
}
say('제품 로트 3건에 서면 승인자 정품질 기록');

const ship = lots[0];

/*
 * 요청서를 **실제로 뽑고** 그 번호를 출고에 적는다 (2026-09-09).
 *
 * 전에는 `RR-{배치}-01` 을 지어냈다. 형식은 맞았지만 가리키는 종이가 없어서,
 * 시연에서 그 번호로 인쇄물을 찾으면 안 나왔다. 이제 대장에 그 종이가 있고
 * 담긴 로트와 수량도 함께 남는다 (0105).
 */
const requestNo = await releaseRequest(wo.id, wo.batch_no, [{ id: ship.id, qty: 40 }]);
if (requestNo) say(`출하 승인 요청서 ${requestNo} 발행`);

await as(mgrUser.id, async () =>
  client.query(
    `insert into shipment (product_lot_id, customer_name, qty, shipped_at, shipped_by,
                           release_request_no, unit_from, unit_to, sales_order_line_id)
     values ($1,$2,$3,(timezone('Asia/Seoul', now()))::date,$4,$5,$6,$7,$8)`,
    /*
     * 승인서 번호 없이는 출고가 기록되지 않는다 (0026).
     *
     * 개체 순번도 함께 적는다 (0042). 시료가 앞 번호로 빠지므로 그 다음부터
     * 40개다. 이 값이 있어야 경영 현황에서 개체 번호를 찾았을 때 어디로 갔는지
     * 나온다.
     */
    [ship.id, '서울대학교병원', 40, mgrUser.id, requestNo,
     ship.qty_sample + 1, ship.qty_sample + 40,
     await orderLineFor(mgrUser.id, ship.id, '서울대학교병원', 40)]));
say(`출고 ${ship.lot_no} 40개 (${ship.qty_sample + 1}~${ship.qty_sample + 40}번) · 서울대학교병원`);

/* --- 제품 부적합 ---------------------------------------------------------- */

console.log('\n[품질] 부적합과 결말');

/*
 * 한 개체는 셋 중 하나로만 끝난다 (0045). 발생 = 재작업 + 특채 + 불량이고,
 * 재작업이나 특채로 살아난 만큼 불량은 줄어든다.
 *
 * 불량으로 적은 만큼만 출하 가능 수량이 준다.
 */
/* 어디서 발견했는지도 함께 적는다. 재단 이후 공정만 온다 (0047) */
for (const [lot, qty, outcome, reason, opCode] of [
  [lots[0], 3, 'REWORK',     '포장 손상', 'PI-DX2401-02'],
  [lots[0], 1, 'SCRAP',      '외관 불량', 'FI-DX2401-01'],
  [lots[1], 2, 'CONCESSION', '치수 이탈', 'PI-DX2401-02'],
]) {
  const ncOp = await val(
    `select o.id from dmr_operation o
       join work_order w on w.device_master_id = o.device_master_id
      where w.id = $1 and o.code = $2`, [wo.id, opCode]);
  await as(mgrUser.id, () =>
    client.query(
      `insert into product_nonconformity
         (product_lot_id, operation_id, qty, outcome, reason_code, registered_by,
          approved_by, approved_on, concession_doc_no)
       values ($1,$9,$2,$3::nc_outcome,$4,$5,$6,$7,$8)`,
      /*
       * 특채는 품질팀 기록지의 문서 코드가 있어야 특채로 잡힌다 (0046).
       * 코드가 없으면 행 자체가 들어가지 않는다.
       */
      [lot.id, qty, outcome, reason, mgrUser.id,
       outcome === 'CONCESSION' ? '정품질' : null,
       outcome === 'CONCESSION' ? new Date().toISOString().slice(0, 10) : null,
       outcome === 'CONCESSION' ? 'QC-CON-2026-004' : null,
       ncOp]));
  say(`${lot.lot_no} ${reason} ${qty}개 → ${
    outcome === 'REWORK' ? '재작업' : outcome === 'CONCESSION' ? '특채' : '불량'}`);
}

/*
 * 재단 전 부적합. 단위가 장이다 (0047).
 *
 * 1차 반제품 검사에서 두 장이 걸렸고 한 장은 재세척으로 살렸다. 제품 개수와
 * 더하지 않으므로 화면에서도 따로 선다.
 */
for (const [opCode, sheets, outcome, reason] of [
  ['PI-DX2401-01', 1, 'SCRAP',  '외관 불량'],
  ['WS-DX2401-05', 1, 'REWORK', '치수 이탈'],
]) {
  /* 배치를 거쳐 찾는다. 제품표준서 id 를 여기까지 들고 오지 않는다 */
  const opId = await val(
    `select o.id from dmr_operation o
       join work_order w on w.device_master_id = o.device_master_id
      where w.id = $1 and o.code = $2`, [wo.id, opCode]);
  await as(mgrUser.id, () =>
    client.query(
      `insert into wip_nonconformity
         (work_order_id, operation_id, sheets, outcome, reason_code, registered_by)
       values ($1,$2,$3,$4::nc_outcome,$5,$6)`,
      [wo.id, opId, sheets, outcome, reason, mgrUser.id]));
  say(`${opCode} ${reason} ${sheets}장 → ${outcome === 'SCRAP' ? '불량' : '재작업'}`);
}

/* --- 재고 증감 ------------------------------------------------------------ */

console.log('\n[재고] 반납·폐기·원액 제조');

/*
 * 반납은 **원 로트**로 돌아간다 (§4.7). NaCl 로트가 여럿이므로 이 배치가 실제로 쓴
 * 로트를 먼저 찾는다 - 아무 로트나 집으면 쓰지도 않은 로트에 반납이 붙는다.
 */
const naclLot = await one(
  `select ml.id, ml.lot_no from material_issue mi
     join process_record pr on pr.id = mi.process_record_id
     join material_lot ml on ml.id = mi.material_lot_id
     join item i on i.id = ml.item_id
    where pr.work_order_id = $1 and i.code = 'RG-003' and ml.status = 'AVAILABLE'
    order by mi.issued_at, ml.lot_no limit 1`, [wo.id])
  ?? await one(
    `select ml.id, ml.lot_no from material_lot ml join item i on i.id = ml.item_id
      where i.code = 'RG-003' and ml.status='AVAILABLE'
      order by ml.received_at desc, ml.lot_no limit 1`);
if (naclLot) {
  await as(w1.id, () =>
    client.query(
      `insert into stock_movement (material_lot_id, type, qty, work_order_id,
                                   reason_code, reason_detail, registered_by)
       values ($1,'RETURN',$2,$3,$4,$5,$6)`,
      [naclLot.id, 1.5, wo.id, '계량오차', '계량 후 남은 분량을 원 로트로 되돌림', w1.id]));
  say(`반납 ${naclLot.lot_no} +1.5`);

  await as(w1.id, () =>
    client.query(
      `insert into stock_movement (material_lot_id, type, qty, work_order_id,
                                   reason_code, reason_detail, registered_by)
       values ($1,'DISPOSAL_WIP',$2,$3,$4,$5,$6)`,
      [naclLot.id, -0.5, wo.id, '오염', '용기 낙하로 오염', w1.id]));
  say(`공정 폐기 ${naclLot.lot_no} -0.5`);
}

/*
 * 오늘 만드는 원액. 앞 원액이 이 배치에 쓰이고 1 L 가 못 되게 남았으므로 새로
 * 만든다 (WS-03 준비 1.2 - 잔여가 1 L 미만일 때만 만든다). 이 원액은 오늘 일을
 * 이어 갈 진행 중 배치가 쓴다.
 *
 * 원료는 지금 재고(seed-demo 가 받아 둔 시연 시약 로트)에서 꺼낸다. 예전에는 여기서
 * 로트 없이 SOLUTION 줄을 바로 넣었는데, 원액은 이제 로트이고 원료 줄이 그 로트를
 * 가리켜야 하므로(T3) 그 입구는 닫혔다. 같은 일을 make_solution_lot 으로 한다.
 */
if (bomHasSolution) {
  const left = Number(await val(
    `select coalesce(sum(ml.qty_available), 0) from material_lot ml
       join item i on i.id = ml.item_id
      where i.code = $1 and ml.status = 'AVAILABLE'`, [PBS_CODE]));
  const today = await val(`select (timezone('Asia/Seoul', now()))::date::text`);
  const made = await makePbs(today, PBS_BATCH_L, 'stock');
  if (made) {
    say(`원액 잔여 ${left} L → 새로 제조 ${made.lot_no} ${Number(made.qty_received)} L (제조일 ${today})`);
  }
}

/* -------------------------------------------------------------------------- */

console.log('\n요약');
console.table(await all(
  `select wo.batch_no, wo.status::text as status,
          (select count(*) from process_record where work_order_id=wo.id) as records,
          (select count(*) from product_lot where work_order_id=wo.id) as lots,
          (select count(*) from day_lock where work_order_id=wo.id) as locks
     from work_order wo where wo.id = $1`, [wo.id]));

await as(mgrUser.id, () =>
  client.query(`update work_order set status='DONE' where id=$1`, [wo.id]));

/* --- 진행 중인 배치 하나를 남긴다 ------------------------------------------ */

// 끝난 배치만 있으면 현황 화면이 통째로 비어 화면을 볼 수가 없다.
// 실제 운영도 늘 진행 중인 배치가 하나쯤 있다.
console.log('\n[진행 중] 두 번째 배치');

const wo2 = await pickWorkOrder();
if (wo2) {
  Object.assign(wo, wo2);   // runOp 가 참조하는 배치를 바꾼다
  say(`배치 ${wo2.batch_no} 발행`);
  await runOp(w1, 'WS-01', { day: 1 });
  await runOp(w1, 'WS-02', { day: 1 });

  // 마지막 공정은 마감하지 않고 남긴다. 현황의 "마감 안 된 공정"이 실제로 잡힌다.
  await as(w1.id, () =>
    client.query(
      `insert into process_record (work_order_id, operation_id, day_no, work_date,
                                   worker_id, started_at)
       values ($1,$2,1,(timezone('Asia/Seoul', now()))::date,$3, now() - interval '40 minutes')`,
      [wo2.id, opBy['WS-03'].id, w1.id]));
  say('WS-03 알칼리 처리 진행 중 (마감 전)');

  await as(mgrUser.id, () =>
    client.query(`update work_order set status='IN_PROCESS' where id=$1`, [wo2.id]));
}


/* --- 지난 기록 -------------------------------------------------------------
   경영 현황의 일 · 주 · 달이 서로 다르게 보이려면 지난 날짜의 생산이 있어야
   한다. 시연 자료가 전부 오늘 것이면 세 숫자가 똑같이 나와 기간을 나눈 뜻이
   사라진다 (사용자 요청).

   ── 공정 기록까지 넣는다 (2026-09-08) ────────────────────────────────────
   전에는 결과만 넣었다 - 배치 · 제조번호 · 출고 · 부적합. "공정 기록까지
   지어내면 기록서가 없는 종이를 가리킨다" 는 이유였다.

   그 이유가 이 배치들을 **모순된 상태**로 만들었다. status 가 DONE 이고
   제품이 나갔는데 공정 기록이 하나도 없어서, 열면 "기록서 0 장 · 제품 로트
   2 건" 이 뜬다. 제조기록 없이 제품이 나온 배치다.

   없는 종이를 가리키는 것은 주 배치도 같다 - 거기도 기록서 발행 줄이 있고
   실물은 없다. 화면 맨 위 띠가 "지어낸 배치 기록이 들어 있습니다" 라고 이미
   말한다. 한쪽만 지어내고 다른 쪽을 비워 두면 비워 둔 쪽이 모순으로 읽힌다.

   자재도 그 날짜로 받는다. 오늘 받은 시약을 지난달 공정에 넣으면 계보가
   "받기 전에 썼다" 가 된다.
-------------------------------------------------------------------------- */

console.log('\n[지난 기록] 주 · 달이 갈리도록');

const dmHist = await one(
  `select id, revision from device_master where verified_at is not null
    order by effective_from desc limit 1`);
const supHist = await val(`select id from supplier order by code limit 1`);
const rawItem = await val(`select id from item where code = 'RM-006'`);

/**
 * 지난 날짜의 배치 하나.
 *
 * @param day    발행일이자 제조일 (YYYY-MM-DD)
 * @param sheets 장입 장수
 * @param cuts   [형명 코드, 생산, 시료]
 * @param extra  { shipQty, scrap, wipScrap }
 */
async function history(day, sheets, cuts, extra = {}) {
  /* 원재료 로트부터. 배치 하나에 로트 하나다 (§4.5) */
  /* 지난 기록이므로 번호도 그날 날짜로 선다 (0097) */
  const rawLot = await val(`select next_number('MATERIAL_LOT', $1, $2::date)`, [rawItem, day]);
  /*
   * 유효기한과 합격판정일자를 함께 채운다.
   *
   * 유효기한이 비어 있으면 자재 라벨 대조에서 그 칸이 **건너뛰어진다** - 값이
   * 비면 종이도 비는 것이 맞으므로 어긋남이 아니고, 그래서 그 확인이 잠들어
   * 있게 된다 (2026-09-07). 제조소 표시와 편철 표지에서 이미 같은 일이 있었다.
   *
   * 번호 꼬리를 붙여 만들던 성적서 번호도 고친다. 로트번호가 `R260714-01` 로
   * 바뀌면서 뒤 네 글자가 `4-01` 이 되어 `COA-4-01` 같은 글이 나왔다.
   */
  const tag = rawLot.replace(/[^0-9]/g, '').slice(-6);
  const rawId = await as(mgrUser.id, () => val(
    `insert into material_lot (item_id, lot_no, supplier_id, supplier_lot_no, coa_no,
       coa_date, received_at, registered_by, qty_received, qty_available, unit_price,
       thickness_band, expiry_date, qc_passed_on)
     values ($1,$2,$3,$4,$5,$6::date,$6::date,$7,$8,$8,22000,'0510',
             ($6::date + interval '18 months')::date, $6::date) returning id`,
    [rawItem, rawLot, supHist, 'SL-' + tag, 'COA-' + tag,
     day, admin.id, sheets + 10]));

  let batchNo;
  const woId = await as(mgrUser.id, async () => {
    const woNo = await val(`select next_number('WORK_ORDER', null, $1::date)`, [day]);
    batchNo = await val(`select next_number('BATCH', null, $1::date)`, [day]);
    return val(
      `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision,
         material_lot_id, sheet_count, issued_by_prod, issued_by_qa, issued_at,
         planned_units, status)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9::date,$10,'DONE') returning id`,
      [woNo, batchNo, dmHist.id, dmHist.revision, rawId, sheets, w1.id, mgrUser.id,
       day, cuts.reduce((a, c) => a + c[1], 0)]);
  });

  /* ── 그 날짜의 공정 기록 ────────────────────────────────────────────── */
  const hOps = await all(
    `select id, seq, code, name, after_cutting from dmr_operation
      where device_master_id = $1 order by seq`, [dmHist.id]);

  /*
   * 자재도 그날 받는다.
   *
   * 넉넉히 받지 않는다 - 필요한 만큼 먼저 세고 그보다 조금 더 받는다. 재고
   * 화면에 시약이 몇천 통 있는 것으로 뜨면 그 화면이 아무 말도 못 한다.
   */
  const need = new Map();
  for (const op of hOps) {
    /*
     * 재단 이후 공정은 **제품 로트마다 한 번씩** 적힌다 (§4.6). 장입 구간
     * 기준 자재는 로트 수만큼 곱해 나가는데, 한 번만 세면 그만큼 모자라
     * 재고 검사에 걸린다 - 실제로 걸렸다.
     */
    const runs = op.after_cutting ? cuts.map((c) => c[1]) : [0];
    for (const b of await all(
      `select component_item_id from dmr_bom where operation_id = $1`, [op.id])) {
      for (const u of runs) {
        const q = Number(await val(`select required_qty($1,$2,$3,$4)`,
          [op.id, b.component_item_id, sheets, u]) ?? 0);
        if (q > 0) need.set(b.component_item_id, (need.get(b.component_item_id) ?? 0) + q);
      }
    }
  }
  const hLot = new Map();
  const solutionIds = new Set(
    (await all(`select id from item where type = 'SOLUTION'`)).map((r) => r.id));
  const pbsId = await val(`select id from item where code = $1`, [PBS_CODE]);
  for (const [itemId, q] of need) {
    if (solutionIds.has(itemId)) {
      /*
       * 원액은 입고 로트가 아니라 만들어진 로트다. 그날 사내에서 만들고 (제조일 =
       * 발행일 = 1일차 작업일), 쓸 만큼보다 조금 더 만든다. 입고 로트로 흉내 내면
       * 제조일이 없어 거부되고 (T2), 설령 들어가도 원료 줄이 없어 계보가 끊긴다.
       */
      if (itemId !== pbsId) {
        throw new Error('이 원액 품목에는 시연 처방이 없습니다 (' + PBS_CODE + ' 만 만들 수 있습니다)');
      }
      const made = await makePbs(day, Math.ceil(q), 'backdated');
      if (!made) throw new Error(`원액 품목 ${PBS_CODE} 가 없습니다`);
      hLot.set(itemId, made.id);
      continue;
    }
    const { id } = await backdatedLot(itemId, day, Math.ceil(q * 1.2));
    hLot.set(itemId, id);
  }

  /* 시계는 일차마다 아침으로 돌아온다 (위 runOp 와 같은 규율) */
  let hClock = 0;
  let hClockDay = null;

  /** 시작 → 자재 → 마감. 그 배치의 날짜로 찍는다 */
  async function hRun(op, dayNo, lotId, lotUnits) {
    if (hClockDay !== dayNo) { hClock = 0; hClockDay = dayNo; }
    const startMin = 480 + hClock * 40;
    hClock += 1;
    const equip = await val(`select id from operation_equipment_list($1) limit 1`, [op.id]);
    /* 작업일은 발행일에서 일차만큼 뒤다. 발행보다 앞서면 0052 가 막는다 */
    const at = `($2::date + ($3 - 1))`;

    const prId = await as(w1.id, () => val(
      `insert into process_record (work_order_id, product_lot_id, operation_id, attempt,
         day_no, work_date, worker_id, equipment_ref, started_at)
       values ($1,$4,$5,1,$3, ${at}, $6, $7,
               timezone('Asia/Seoul', ${at} + ($8 || ' minutes')::interval))
       returning id`,
      [woId, day, dayNo, lotId, op.id, w1.id, equip, startMin]));

    for (const b of await all(
      `select component_item_id from dmr_bom where operation_id = $1`, [op.id])) {
      const lot = hLot.get(b.component_item_id);
      if (!lot) continue;
      const qty = await val(`select required_qty($1,$2,$3,$4)`,
        [op.id, b.component_item_id, sheets, lotUnits]);
      if (qty === null || Number(qty) <= 0) continue;
      await as(w1.id, () => client.query(
        `insert into material_issue (process_record_id, material_lot_id, qty, issued_by,
                                     issued_at)
         values ($1,$2,$3,$4,
                 timezone('Asia/Seoul', ($5::date + ($6 - 1))
                          + ($7 || ' minutes')::interval))`,
        [prId, lot, qty, w1.id, day, dayNo, startMin + 5]));
    }

    await as(w1.id, () => client.query(
      `update process_record
          set ended_at = timezone('Asia/Seoul', ($2::date + ($3 - 1))
                         + ($4 || ' minutes')::interval)
        where id = $1`, [prId, day, dayNo, startMin + 30]));
    await as(w1.id, () => client.query(`select complete_process($1)`, [prId]));
  }

  /** 일차 마감. 기록서를 발행하면 그 묶음이 잠긴다 (S04) */
  async function hClose(dayNo) {
    const n = await val(
      `select count(*)::int from process_record
        where work_order_id = $1 and day_no = $2 and worker_id = $3`,
      [woId, dayNo, w1.id]);
    if (!n) return;
    await paper(`/print/day-record/${woId}/${dayNo}/${w1.id}`, w1.id);
  }

  /* 1일차 · 재단까지 */
  for (const op of hOps.filter((o) => !o.after_cutting)) await hRun(op, 1, null, 0);

  const made = [];
  for (const [code, qty, sample] of cuts) {
    const itemId = await val(`select id from item where code = $1`, [code]);
    const id = await as(mgrUser.id, () => val(
      `select cut_product_lot($1,$2,$3,$4,$5::date)`, [woId, itemId, qty, sample, day]));
    made.push(await one(
      `select id, lot_no, qty_produced, qty_sample, qty_available from product_lot
        where id = $1`, [id]));
  }
  await hClose(1);

  /* 2일차 · 재단 이후. 제품 로트마다 따로 적힌다 (§4.6) */
  for (const op of hOps.filter((o) => o.after_cutting))
    for (const m of made) await hRun(op, 2, m.id, Number(m.qty_produced));
  await hClose(2);

  if (extra.shipQty) {
    const lot = made[0];
    await as(mgrUser.id, () => client.query(
      `update product_lot set release_approved_by = '정품질', release_approved_on = $2::date,
              status = 'RELEASE_APPROVED'
        where id = $1`, [lot.id, day]));
    /*
     * 지난 배치도 요청서를 실제로 뽑는다.
     *
     * 전에는 `RR-HIST-0714` 를 지어냈다. 형식이 `RR-{배치}-{회차}` 와 다르고
     * 가리키는 종이도 없어서, 시연에서 그 번호로 인쇄물을 찾으면 안 나왔다.
     */
    const rr = await releaseRequest(woId, batchNo, [{ id: lot.id, qty: extra.shipQty }]);
    await as(mgrUser.id, async () => client.query(
      `insert into shipment (product_lot_id, customer_name, qty, shipped_at, shipped_by,
                             release_request_no, unit_from, unit_to, sales_order_line_id)
       values ($1,$2,$3,$4::date,$5,$6,$7,$8,$9)`,
      [lot.id, extra.customer ?? '서울대학교병원', extra.shipQty, day, mgrUser.id, rr,
       lot.qty_sample + 1, lot.qty_sample + extra.shipQty,
       await orderLineFor(mgrUser.id, lot.id, extra.customer ?? '서울대학교병원', extra.shipQty)]));
  }

  if (extra.scrap) {
    const fi = await val(
      `select id from dmr_operation where device_master_id = $1 and code = 'FI-DX2401-01'`,
      [dmHist.id]);
    await as(mgrUser.id, () => client.query(
      `insert into product_nonconformity
         (product_lot_id, operation_id, qty, outcome, reason_code, found_at, registered_by)
       values ($1,$2,$3,'SCRAP','외관 불량',$4::date,$5)`,
      [made[0].id, fi, extra.scrap, day, mgrUser.id]));
  }

  if (extra.wipScrap) {
    const pi = await val(
      `select id from dmr_operation where device_master_id = $1 and code = 'PI-DX2401-01'`,
      [dmHist.id]);
    await as(mgrUser.id, () => client.query(
      `insert into wip_nonconformity
         (work_order_id, operation_id, sheets, outcome, reason_code, found_at, registered_by)
       values ($1,$2,$3,'SCRAP','외관 불량',$4::date,$5)`,
      [woId, pi, extra.wipScrap, day, mgrUser.id]));
  }

  const total = cuts.reduce((a, c) => a + c[1], 0);
  const prN = await val(
    `select count(*)::int from process_record where work_order_id = $1`, [woId]);
  say(`${day} 장입 ${sheets}장 → 생산 ${total}개 · 공정 ${prN}건${
    extra.shipQty ? ` · 출고 ${extra.shipQty}` : ''}${
    extra.scrap ? ` · 불량 ${extra.scrap}` : ''}`);
}

/*
 * 오늘 = 2026-08-28 기준으로 골랐다. 주는 월요일 시작이므로 08-24 부터가
 * 이번 주다. 네 덩이를 두어 일 · 주 · 달이 모두 다른 값을 갖게 한다.
 *
 *   지난 달   07-14
 *   이번 달   08-05, 08-19  (지난 주들)
 *   이번 주   08-26         (오늘은 아님)
 */
await history('2026-07-14', 24, [['PD05050510', 96, 3], ['PD05100510', 40, 2]],
  { shipQty: 60, scrap: 2, wipScrap: 1, customer: '세브란스병원' });
await history('2026-08-05', 18, [['PD05050510', 72, 3]],
  { shipQty: 40, scrap: 1 });
await history('2026-08-19', 22, [['PD10100510', 44, 2], ['PD05100510', 36, 2]],
  { shipQty: 30, wipScrap: 2, customer: '삼성서울병원' });
await history('2026-08-26', 16, [['PD05050510', 60, 3]],
  { shipQty: 25, scrap: 1, customer: '서울아산병원' });

/* ---------------------------------------------------------------------------
   일탈 대장

   대장이 비어 있으면 그 화면이 무엇을 하는 자리인지 시연에서 안 보인다.
   열린 것 하나와 서면으로 닫힌 것 하나를 둔다 - 두 상태가 어떻게 다르게
   보이는지가 그 화면의 전부다.

   시스템은 무엇이 일탈인지도 얼마나 중대한지도 판정하지 않는다 (§9.1).
   서면 보고서의 결론과 그 번호를 옮겨 적을 뿐이고, 여기 값은 지어낸 것이다.
--------------------------------------------------------------------------- */
console.log('\n[일탈] 대장');

const eqDev = await val(`select id from equipment order by code limit 1`);

/* 열려 있는 것. 아직 서면 결론이 없으므로 종결 칸이 비어 있다 */
await as(mgrUser.id, async () => {
  const no = await val(`select next_number('DEVIATION')`);
  await client.query(
    `insert into deviation (deviation_no, occurred_on, title, detail,
       work_order_id, registered_by)
     values ($1, (timezone('Asia/Seoul', now()))::date - 3, $2, $3, $4, $5)`,
    [no, '세척 공정 시간이 작업표준서보다 짧았다',
     '작업자가 다음 공정 준비와 겹쳐 진행했다고 진술. 서면 조사 진행 중.',
     wo.id, mgrUser.id]);
  say(`${no} 열림 · 배치 ${wo.batch_no}`);
});

/* 서면으로 닫힌 것. 보고서 번호 · 결론 · 승인자 · 승인일이 다 있어야 닫힌다 */
await as(mgrUser.id, async () => {
  const no = await val(`select next_number('DEVIATION')`);
  await client.query(
    `insert into deviation (deviation_no, occurred_on, title, detail,
       equipment_id, report_no, outcome, approved_by, approved_on, closed_on,
       registered_by)
     values ($1, (timezone('Asia/Seoul', now()))::date - 30, $2, $3, $4, $5, $6, $7,
             (timezone('Asia/Seoul', now()))::date - 20,
             (timezone('Asia/Seoul', now()))::date - 18, $8)`,
    [no, '동결건조기 챔버 온도가 설정값보다 낮게 기록되었다',
     '설비 표시부와 기록지의 값이 달랐다. 교정 성적서 대조 후 서면 종결.',
     eqDev, 'DEV-2026-002 (시연 자료)',
     '서면 보고서 결론: 제품 품질에 영향 없음. 표시부 교정 실시.',
     '정품질', mgrUser.id]);
  say(`${no} 종결 · 보고서 DEV-2026-002`);
});

/* ---------------------------------------------------------------------------
   백업 이력

   백업 화면이 비어 있으면 "마지막 백업이 언제인가" 를 보여 주는 자리가
   시연에서 안 보인다. 두 줄을 둔다 - 지난달 것과 최근 것.

   **파일은 없다.** 대장에 줄만 있는 것이고, 시연 표식과 함께 지워진다.
   실제로 되살릴 수 있는지는 npm run restore:check 가 파일로 확인한다.
--------------------------------------------------------------------------- */
console.log('\n[백업] 이력');
for (const [days, rows, note] of [[34, 640, '월 정기'], [4, 697, '월 정기']]) {
  await as(mgrUser.id, () => client.query(
    `insert into backup_log (taken_at, taken_by, file_name, byte_size, total_rows,
       table_count, data_sha256, migration_count, note)
     values (now() - ($1 || ' days')::interval, $2, $3, $4, $5, 42, $6, 101, $7)`,
    [days, mgrUser.id,
     `dhr-시연-${days}일전.ndjson.gz`, 41000 + rows * 20, rows,
     'demo'.padEnd(64, '0'), `${note} (시연 자료 · 파일 없음)`]));
}
say('백업 대장 2건 (시연 자료 · 실제 파일은 없습니다)');

/* ---------------------------------------------------------------------------
   시연 자료가 검토 지원을 울리지 않는가

   §8.5 는 검토 지원이 **어긋난 것만** 짚게 해 두었다. 이상이 없으면 아무것도
   표시하지 않는 것이 정상이고, 그래야 표시가 뜰 때 사람이 본다.

   그런데 지어낸 자료가 스스로 표시를 만들어 내면 그 규율이 무너진다. 배치를
   열 때마다 스무 건이 떠 있으면 검토자는 그것을 배경으로 여기게 되고, 진짜
   하나가 그 속에 묻힌다.

   실제로 그랬다 (2026-09-04). 이 파일이 시작 시각만 일차만큼 뒤로 물리고
   종료 시각은 오늘로 찍어서, 시연 배치마다 시각 모순이 20건씩 서 있었다.
   종이에는 시·분만 나와 눈에 띄지 않았고, 어느 시험도 그것을 묻지 않았다.

   그래서 심고 나서 스스로 되묻는다. 여기서 걸리면 자료가 잘못 심긴 것이다.
--------------------------------------------------------------------------- */
/*
 * 아는 것 하나는 지나가게 둔다 (2026-09-15).
 *
 * 시드는 공급자 셋 가운데 하나(SUP-003 신규포장)를 **일부러 승인 대기로** 두고
 * 그 포장재를 쓴다 - §2 의 "미승인 공급자" 경고를 시연에서 보이려는 것이다.
 * 0113 이 검토 표시에도 그 갈래를 더하면서 이 자료가 표시를 내게 되었는데,
 * **그건 지어낸 소음이 아니라 자료가 실제로 그런 것이다.**
 *
 * 문지기가 막으려던 것은 뜻하지 않게 생긴 표시다 - 시각 모순 20건 같은 것.
 * 그 일은 그대로 막고, 시드가 알고 만든 이 한 갈래만 지나가게 한다. 갈래를
 * 이름으로 적어 두므로 다른 것이 섞이면 여전히 멈춘다.
 */
const KNOWN = '미승인 공급자';

const noisy = await all(
  `select w.batch_no, f.kind, count(*)::int n
     from work_order w, lateral review_flags(w.id) f
    where f.kind <> $1
    group by w.batch_no, f.kind having count(*) > 0 order by w.batch_no, f.kind`, [KNOWN]);
if (noisy.length > 0) {
  console.error('\n시연 자료가 뜻하지 않은 검토 표시를 만들어 냈습니다. 진짜 표시가 묻힙니다.');
  for (const r of noisy) console.error(`  ${r.batch_no}  ${r.kind} ${r.n}건`);
  const sample = await all(
    `select f.kind, f.detail from work_order w, lateral review_flags(w.id) f
      where f.kind <> $1 limit 5`, [KNOWN]);
  for (const r of sample) console.error(`    ${r.kind}  ${r.detail}`);
  await client.end();
  process.exit(1);
}

const knownN = await val(
  `select count(*)::int from work_order w, lateral review_flags(w.id) f where f.kind = $1`,
  [KNOWN]);
say(`뜻하지 않은 검토 표시 0건${knownN > 0
  ? ` · 아는 것 ${knownN}건 (${KNOWN} - 승인 대기 공급자의 포장재를 일부러 썼다)`
  : ''}`);

/* ---------------------------------------------------------------------------
   시연 자료 표시

   여기까지 온 자료는 전부 지어낸 것이다. 표시를 남겨 모든 화면 맨 위에 띠가
   뜨게 한다 (0049). 실 운영 전에 비우라는 말을 사람이 기억하는 데 맡기지
   않는다.

   표시는 응용이 지우지 못한다. 시스템관리자의 «시연 자료 비우기»(purge_demo_data · 0217)가 자료와 함께 비운다
   (전에 쓰던 scripts/reset-db.mjs 는 bb31062 에서 지웠다).
--------------------------------------------------------------------------- */
await client.query(
  `insert into demo_marker (id, note, audit_before) values (true, $1, $2)
   on conflict (id) do update
     set seeded_at = now(), note = excluded.note, audit_before = excluded.audit_before`,
  ['scripts/seed-flow.mjs 로 넣은 시연 배치 기록', auditBefore]);
say('시연 자료 표시를 남겼습니다 - 화면 맨 위에 띠가 뜹니다');

await client.end();
