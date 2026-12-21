// =============================================================================
// 83_help_numbers.mjs - 질문창 숫자 질문은 DB 가 먼저 (0215)
// 근거: 사용자 2026-12-10 «DB 먼저 확인해서 답을 하고 그다음 그 답이 아니라고 할때
//       AI 로 판단을 해보는 형태로»
//
// 바깥 AI 는 부르지 않는다. 숫자 질문을 알아듣는가, 화면과 같은 자리에서 세는가,
// 못 여는 화면의 숫자는 답하지 않는가, 경로가 DB 를 AI 보다 먼저 부르는가를 본다.
// =============================================================================

import { readFileSync } from 'node:fs';
import { readNumberQuestion, periodRange, answerFromDb } from '../../lib/help/facts.ts';
import { masterData as master, newWorkOrder, newMaterialLot, reverify } from '../fixtures.mjs';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

export default [

{
  id: 'HN-01', expect: '확인',
  name: '숫자 질문 알아듣기 - 기간 · 대상 · 숫자를 묻는 말이 다 있을 때만, 쓰는 법을 물으면 AI 로',
  async run(t) {
    const cases = [
      ['이번달에 몇배치나 만들었지', { period: 'month', metrics: ['batch'] }],
      ['오늘 몇 개 만들었어?', { period: 'today', metrics: ['made'] }],
      ['지난달 출고 금액 얼마야', { period: 'lastmonth', metrics: ['ship'] }],
      ['이번 주 불량 몇 개', { period: 'week', metrics: ['nc'] }],
      ['11월 매출 얼마', { period: 'm11', metrics: ['ship'] }],
      ['이번 달 배치랑 생산량 알려줘', { period: 'month', metrics: ['batch', 'made'] }],
    ];
    for (const [q, want] of cases) t.eq(readNumberQuestion(q), want, q);
    for (const q of ['이번 달 배치 수는 어디서 봐?', '출하 요청은 어디서 적어?', '배치 몇 개야',
                     '이번 달 불량 왜 이렇게 많아', '오늘 날씨 어때', '이번 달 출고는 어떻게 등록해?']) {
      t.eq(readNumberQuestion(q), null, `AI 로: ${q}`);
    }
  },
},

{
  id: 'HN-02', expect: '확인',
  name: '기간 - 주는 월요일부터, 지난달 · «11월» · 해 넘김',
  async run(t) {
    const r = (p, d) => { const x = periodRange(p, d); return [x.from, x.to, x.label]; };
    t.eq(r('month', '2026-12-10'), ['2026-12-01', '2026-12-10', '이번 달(12-01 ~ 12-10)'], '이번 달');
    t.eq(r('week', '2026-12-10'), ['2026-12-07', '2026-12-10', '이번 주(12-07 ~ 12-10)'], '이번 주 (월요일 시작)');
    t.eq(r('lastweek', '2026-12-10'), ['2026-11-30', '2026-12-06', '지난주(11-30 ~ 12-06)'], '지난주');
    t.eq(r('lastmonth', '2026-01-05'), ['2025-12-01', '2025-12-31', '지난달(2025-12-01 ~ 2025-12-31)'], '해 넘긴 지난달');
    t.eq(r('m11', '2026-12-10'), ['2026-11-01', '2026-11-30', '11월(11-01 ~ 11-30)'], '«11월»');
    t.eq(r('m12', '2026-03-02')[0], '2025-12-01', '아직 안 온 달은 지난해');
    t.eq(r('today', '2026-12-10'), ['2026-12-10', '2026-12-10', '오늘(12-10)'], '오늘');
  },
},

{
  id: 'HN-03', expect: '확인',
  name: 'DB 로 세기 - 배치는 발행일 · 경영 현황과 같은 뷰, 못 여는 화면의 숫자는 답하지 않는다',
  async run(t) {
    const m = await master(t);
    await t.setActor(m.admin);
    await newWorkOrder(t, m);
    await newWorkOrder(t, m);
    const today = await t.val(`select (timezone('Asia/Seoul', now()))::date::text`);
    const want = Number(await t.val(
      `select count(*) from work_order wo
        where wo.status <> 'CANCELLED' and not wo_is_research(wo.id)
          and (timezone('Asia/Seoul', wo.issued_at))::date = $1::date`, [today]));
    t.ok(want >= 2, `오늘 발행한 배치가 있다 (${want})`);

    const a = await answerFromDb(t, '오늘 배치 몇 개 발행했어', today, () => true);
    t.ok(a?.includes(`오늘(${today.slice(5, 7)}-${today.slice(8, 10)}) 발행한 배치는 ${want}건입니다`), `배치 수 (${a})`);
    t.ok(a?.includes('[생산 › 작업 지시](/production)'), '작업 지시 링크');
    /* 앞 시험이 만든 연구용 배치가 같은 DB 에 있을 수 있다 - 기대값을 DB 에서 센다 */
    const rsCount = async () => Number(await t.val(
      `select count(*) from work_order wo
        where wo.status <> 'CANCELLED' and wo_is_research(wo.id)
          and (timezone('Asia/Seoul', wo.issued_at))::date = $1::date`, [today]));
    const rs0 = await rsCount();
    t.ok(rs0 ? a.includes(`연구용 배치 ${rs0}건은 이 수에 넣지 않았습니다.`) : !a.includes('연구용 배치'),
         `연구용 건수는 있을 때만 (${rs0})`);

    /* 연구용 배치는 수에 넣지 않되 몇 건인지 밝힌다 (운영 12-10: 이번 달 배치가 연구용 1건뿐) */
    /* 연구용 지시는 발행 때 용도를 정한다 (53_research_batch 와 같은 모양) */
    await reverify(t, m.dm, m.admin);
    const rsLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510' });
    const rsId = await t.val(
      `insert into work_order (wo_no, batch_no, device_master_id, dmr_revision,
         material_lot_id, sheet_count, issued_by_prod, issued_by_qa, purpose)
       values (next_number('WORK_ORDER'), next_number('BATCH'), $1, 'Rev.02', $2, 20, $3, $4, 'RND')
       returning id`, [m.dm, rsLot, m.admin, m.qa]);
    t.eq(await t.val(`select wo_is_research($1)`, [rsId]), true, '연구용 배치 하나');
    const a2 = await answerFromDb(t, '오늘 배치 몇 개 발행했어', today, () => true);
    t.ok(a2?.includes(`발행한 배치는 ${want}건입니다`) && a2.includes(`연구용 배치 ${rs0 + 1}건은 이 수에 넣지 않았습니다.`),
         `연구용은 수에 넣지 않고 건수를 밝힌다 (${a2})`);

    /* 생산 · 출고 · 부적합은 경영 현황과 같은 뷰로 센다. 링크는 한 번만 */
    const b = await answerFromDb(t, '이번 달 생산이랑 출고 금액, 불량 몇 개야', today, () => true);
    t.ok(!!b, `셋 다 답한다 (${b})`);
    t.eq((b.match(/\(\/board\)/g) ?? []).length, 1, '경영 현황 링크는 한 번');
    const made = Number(await t.val(
      `select coalesce(sum(produced), 0) from v_board_period
        where period = 'month' and bucket = date_trunc('month', $1::date)::date`, [today]));
    t.ok(made ? b.includes(`생산은 ${made.toLocaleString('ko-KR')}개`) : b.includes('생산은 없습니다'), '생산 수가 경영 현황과 같다');

    /* 못 여는 화면 */
    t.eq(await answerFromDb(t, '오늘 몇 배치', today, () => false), null, '아무것도 못 열면 AI 로');
    t.eq(await answerFromDb(t, '오늘 배치 몇 개', today, (p) => p === '/board'), null, '작업 지시를 못 열면 배치 수는 없다');
    const c = await answerFromDb(t, '오늘 배치랑 생산량 몇 개', today, (p) => p === '/board');
    t.ok(!!c && !c.includes('배치는') && c.includes('생산'), '여는 화면의 숫자만');
    await t.setActor(null);
  },
},

{
  id: 'HN-04', expect: '확인',
  name: '기록 표 - DB 답(outcome DB)과 다시 묻기(after_db)를 남긴다 (0215)',
  async run(t) {
    const m = await master(t);
    await t.rows(
      `insert into help_ask (user_id, question, q_norm, outcome, answer)
       values ($1, '오늘 몇 배치', '오늘몇배치', 'DB', '오늘 발행한 배치는 없습니다.')`, [m.admin]);
    await t.rows(
      `insert into help_ask (user_id, question, q_norm, outcome, after_db)
       values ($1, '오늘 몇 배치', '오늘몇배치', 'ANSWERED', true)`, [m.admin]);
    t.eq(Number(await t.val(`select count(*) from help_ask where q_norm = '오늘몇배치'`)), 2, '둘 다 적힌다');
    await t.rejects(() => t.rows(
      `insert into help_ask (user_id, question, q_norm, outcome) values ($1, 'x', 'x', 'NOPE')`, [m.admin]),
      { code: '23514' });
  },
},

{
  id: 'HN-05', expect: '확인',
  name: '부르는 순서 - DB 답이 거르기 · AI 보다 먼저, 다시 묻기는 DB · 저장된 답을 건너뛰고 한도에 든다',
  async run(t) {
    const route = src('app/api/help/route.ts');
    const at = (s) => route.indexOf(s);
    t.ok(at('answerFromDb(db, question') > 0, 'DB 로 센다');
    t.ok(at('answerFromDb(db, question') < at('gateQuestion(question'), 'DB 가 거르기보다 먼저');
    t.ok(at('answerFromDb(db, question') < at('askClaude(input'), 'DB 가 AI 보다 먼저');
    t.ok(route.includes('if (!afterDb) {'), '다시 묻기는 DB 를 건너뛴다');
    t.ok(route.includes('and not after_db') && route.includes('prev.length === 0 && !afterDb'), '다시 묻기는 저장된 답을 쓰지도 남기지도 않는다');
    t.ok(route.includes("outcome in ('ANSWERED', 'REFUSED', 'FAILED')"), 'DB 답은 하루 한도에 세지 않는다');
    t.ok(route.includes('canOpen(p, seatCodes, user.screens)'), '숫자는 여는 화면의 것만');

    const ui = src('components/help-ask.tsx');
    t.ok(ui.includes("after_db: afterDb") && ui.includes('원하는 답이 아닙니다'), '물리는 단추와 다시 묻기');
    t.ok(src('lib/help/ask.ts').includes('앞 답에 없는 숫자는 지어내지 말고'), 'AI 는 DB 숫자만 쓴다');
  },
},

{
  id: 'HN-06', expect: '확인',
  name: '부적합 답에 공정 중 부적합(장) · 출고 답에 샘플 인계를 붙인다 - 경영 현황과 같은 셈 (전수 감사 D-05)',
  async run(t) {
    const m = await master(t);
    const today = await t.val(`select (timezone('Asia/Seoul', now()))::date::text`);
    const rawLot = await newMaterialLot(t, m, m.raw, { thickness_band: '0510', qty: 50 });
    const wo = await newWorkOrder(t, m, { rawLot, sheets: 20 });
    await t.setActor(m.admin);
    await t.rows(
      `insert into wip_nonconformity (work_order_id, operation_id, sheets, outcome, reason_code, registered_by)
       values ($1, $2, 3, 'SCRAP', '외관 불량', $3)`, [wo.id, m.ops['PI-DX2401-01'], m.admin]);

    /* 기대값은 경영 현황 뷰에서 - 같은 DB 에 앞 시험의 기록이 있을 수 있다 */
    const w = (await t.rows(
      `select sheet_scrap, sheet_rework from v_board_period where period = 'day' and bucket = $1::date`, [today]))[0];
    t.ok(Number(w.sheet_scrap) >= 3, `오늘 재단 전 폐기 장수 (${w.sheet_scrap})`);
    const a = await answerFromDb(t, '오늘 불량 몇 개야', today, () => true);
    t.ok(a?.includes(`공정 중 부적합은 폐기 ${Number(w.sheet_scrap).toLocaleString('ko-KR')}장 · 재작업 ${Number(w.sheet_rework).toLocaleString('ko-KR')}장`),
         `공정 중 부적합 줄 (${a})`);
    t.ok(a?.includes('발행일 기준'), '장 수의 기준일을 밝힌다');

    /* 샘플 인계 - 인계일 기준, 취소한 것은 뺀다 (v_board_money 와 같은 규칙) */
    const handed = Number(await t.val(
      `select coalesce(sum(qty), 0) from request_handover where cancelled_at is null and handed_on = $1::date`, [today]));
    const b = await answerFromDb(t, '오늘 출고 몇 개야', today, () => true);
    t.ok(handed ? b?.includes(`샘플 인계 ${handed.toLocaleString('ko-KR')}개`) : !b?.includes('샘플 인계'),
         `샘플 인계는 있을 때만 (${handed} · ${b})`);
    const src83 = src('lib/help/facts.ts');
    t.ok(src83.includes('from request_handover') && src83.includes('cancelled_at is null'), '인계는 취소를 뺀 장부에서 센다');
    await t.setActor(null);
  },
},

];
