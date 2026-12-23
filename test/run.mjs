// =============================================================================
// run.mjs - 적격성 시험(OQ) 실행기
//
//   node test/run.mjs                     PGlite(메모리)에 마이그레이션을 올려 실행
//   DATABASE_URL=postgres://... node test/run.mjs   이 컴퓨터(localhost)의 실제 서버에 대고 실행
//   OQ_REMOTE=<호스트> DATABASE_URL=... node test/run.mjs   그 밖의 서버 (정본 OQ, remote-guard.mjs)
//   OQ_NO_CACHE=1 node test/run.mjs       PGlite 이관 결과 캐시를 쓰지 않고 이관을 처음부터 올린다
//
// PGlite 는 이관 전부를 올린 상태를 node_modules/.cache/dhr-oq 에 하루 단위로 남긴다 (전수 감사 C-11).
// 열쇠는 이관 파일 이름 · 내용 · 오늘 날짜(Asia/Seoul) - 이관을 하나라도 고치거나 날이 바뀌면 다시 올린다.
// cases 폴더에 있는데 SECTIONS 에 없는 파일은 실패로 적는다 (손으로 적는 목록이 빠뜨리지 않게).
//
// 출력이 그대로 OQ 각본이 되도록 규칙 번호와 기대 결과를 함께 찍는다 (§8.1).
// 실운영 DB를 가리키지 말 것. 시험 데이터가 그대로 남는다.
// =============================================================================

import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCtx, pad } from './harness.mjs';
import { guardRemote } from './remote-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SECTIONS = {
  '01_users.mjs':     '[§4.1]  사용자 · 역할',
  '02_s03_audit.mjs': '[§5]    S03 삭제 금지 · 감사추적',
  '03_numbering.mjs': '[§4.10] 채번 규칙',
  '04_rules_m1_m4.mjs': '[§8.1] S01 S02 S04 S05 · 구조 · 소요량',
  '05_genealogy.mjs':   '[§8.3] 계보 정확성 · 재고',
  '06_review.mjs':      '[§8.5] 검토 지원',
  '07_immutable.mjs':   '[§1 §10] 적힌 사실 고쳐 쓰기 차단 (1차 감사)',
  '09_review2.mjs':     '[§4.9 §7] 인쇄 · 회차 · 반납 (2차 검수)',
  '10_review3.mjs':     '[§4.2 §7 §8.2] 규격 · 비밀 · 재고 · 근거 (3차 검수)',
  '11_deviation.mjs':   '[§9.1] 일탈 대장',
  '12_model_scheme.mjs': '[§4.2 §7] 형명 체계 · 규격 문구 (M5-4)',
  '13_cost.mjs':        '[§9 M4] 공수 · 설비 원가',
  '14_purchase.mjs':    '[§4.4] 발주와 입고 · 나눠 들어오기',
  '15_review_more.mjs': '[§8.5] 검토 표시가 넓어진 갈래',
  '16_solution.mjs':    '[§2 §4.4] 원액 로트 · S02 두 갈래',
  '17_force_correct.mjs': '[0128] 구성표 양의 범위 · 잠긴 기록의 강제 정정',
  '18_no_lot.mjs':      '[0129] 로트 없이 쓰는 소모품 · 개정본 복사',
  '19_br_form.mjs':     '[0130] 제조기록서 양식 모양',
  '20_br_entry.mjs':    '[0132] 현장에서 적는 제조기록서 칸',
  '21_rule_harden.mjs': '[0133~0135 · 0160 · 0166] 설비 여럿 · 출하 승인(출고는 막지 않음) · 멸균 보고서 생략 · 대조 해제 · 시행일 · 사용기간 · 표준서 밖',
  '22_timeline.mjs':    '[0137] 공정 시간표 · 배치 계획 · 판에 묶인 문서',
  '23_split_op.mjs':    '[0138] 형명이 갈리는 공정 · 이 판의 형명',
  '24_record_fix.mjs':  '[0139] 마감 전 기록의 일차 · 작업일 · 시각 고치기',
  '25_br_sign.mjs':     '[0140] 제조기록서 서명 칸 고치기 · 사유',
  '26_wo_issued.mjs':   '[0141] 작업 지시 발행 일시를 종이 지시서에 맞춤',
  '27_end_before_start.mjs': '[0142] 종료 시각이 시작 시각보다 앞서도 막지 않음',
  '28_consumable_stock.mjs': '[0144] 로트 없이 쓰는 소모품 입고 · 공정 마감 자동 차감',
  '29_solution_br_entry.mjs': '[0145] PBS 제조기록서를 원액 로트에 적는다',
  '30_carry_open.mjs':  '[0146] 여러 날 공정을 끝나는 일차로 넘긴다',
  '31_end_day_move.mjs': '[0148 · 0150] 여러 날 공정은 마감하면 끝나는 일차로 간다 · 종료를 고치면 따라간다',
  '32_process_skip.mjs': '[0149] 제품 로트의 재단 이후 공정 건너뛰기',
  '33_lot_delete.mjs':   '[0151] 쓰지 않은 제조번호 지우기',
  '36_flag_returns.mjs': '[0154] 구간 이탈은 반납을 뺀 양으로 본다',
  '37_force_br.mjs':     '[0155] 관리자 기록서 정정 · «-» 사용 안 함은 기입 누락이 아니다',
  '35_idle_lock_off.mjs': '[0153] 관리자는 자기 자동 잠금을 끈다 · 역할을 거두면 다시 잠긴다',
  '38_lock_minutes.mjs': '[0157] 자동 잠금 시간을 본인이 고른다 · 현장은 30분까지',
  '39_model_udi.mjs':    '[0158] 형명 체계를 제품에 잇는다 · 형명의 UDI-DI',
  '41_po_number.mjs':    '[0163] 발주번호도 채번 규칙으로',
  '42_order_plan.mjs':   '[0164] 주문에서 생산 계획 · 자재 소요',
  '43_order_plan_lib.mjs': '[0164] 배치 나누기 · 날짜 놓기',
  '46_production_queue.mjs': '[개요] 생산 차례 · 여유 · 가속',
  '47_customer_contract.mjs': '[경영] 거래처 계약',
  '44_force_issue.mjs':  '[0165] 관리자 강제 투입',
  '45_solution_check.mjs': '[점검 C] 원료 차감과 PBS 제조기록서 대조',
  '48_issue_net.mjs':    '[점검 D] 순 투입 · 원가 배분 · 단가 없는 로트',
  '49_batch_unload.mjs': '[점검 I] 장입 되돌림 - 장수 고침 · 로트 교체 · 지시 취소',
  '50_record_issue.mjs': '[점검 H] 기록 · 투입 대조 - 기록서 ≠ 투입 · 개수 한 곳 · «사용 안 함» 품목',
  '51_dm_current.mjs':   '[점검 G] 현행 판 하나 - 지난 개정 발행 막기',
  '52_plan_print_bw.mjs': '[0137] 배치 작업 일정표 흑백 인쇄',
  '53_research_batch.mjs': '[0197] 연구용 샘플 배치 - 용도 · 끝 공정 · 새는 길',
  '54_research_screens.mjs': '[0197] 연구용 샘플 배치 - 화면',
  '55_written_issue.mjs': '[2026-12-02] 기록서대로 투입 - 기록서에 고른 양으로 빠진 로트를 넣는다',
  '56_research_lot.mjs': '[0198] 연구용 시약 로트 - 품목마다 무제한 · 연구용 배치만 · 따로 셈',
  '57_research_lot_screens.mjs': '[0198] 연구용 시약 로트 - 화면',
  '58_request_ledger.mjs': '[0201] 요청 대장 - F705 요청 · 이음 · 인계',
  '59_request_screens.mjs': '[0201] 요청 대장 - 화면',
  '59_off_bom_process_use.mjs': '[0200 · 0210 · 0216] 구성표 밖 자재를 공정 마감 때 재고에서 뺀다 (이산화탄소) · 뒤에 온 투입이 갈음한다',
  '60_auto_written_issue.mjs': '[2026-12-03] 적으면 바로 투입 - 기록서에 적은 원액을 저장할 때 넣는다',
  '61_prep_stock.mjs':  '[2026-12-03] 현장 준비 카드 - 연구용 품목은 재고 무제한, 모자람을 띄우지 않는다',
  '62_lot_lifecycle.mjs': '[2026-12-03] 제품 로트 생애 한 벌 - 출고 · 인계 · 불량 · 멸균 · 취소 · 손 상태 (연결 감사 A)',
  '63_material_link.mjs': '[2026-12-03] 자재 로트 · 발주 · 유효기한 - 발주 품목 · 로트 삭제 · 기한 정정 · 목록 한 질의 (연결 감사 B)',
  '64_issue_net_one.mjs': '[2026-12-03] 투입 순량 한 셈 - 검토 플래그 · 최소 재고 제안 · 추적 · 쓴 양 한 곳 (연결 감사 C)',
  '65_cost_needs_price.mjs': '[2026-12-03] 원가 · 소요 · 단가 - 공정 소모 원가 · 원액 단가 · 발주서 금액 · 지시 소요 (연결 감사 D)',
  '66_outflow_equipment.mjs': '[2026-12-03] 로트가 나간 길 · 설비 사용 · 화면 연결 - 인계 · 불량 수량 줄 · 개체 찾기 · 설비 두 원천 · 자재 로트 쓰임 (연결 감사 E)',
  '67_login_lock.mjs': '[2026-12-07] 로그인 잠금 - 잠긴 순간 감사추적 · 시스템관리자 해제 (0208)',
  '68_print_identity.mjs': '[2026-12-07] 편철 표지 · 라벨요청서 식별자 - 로트 상태 · 남은 수량을 빼 거짓 «값이 다릅니다» 를 없앤다 (연결 감사 4-6)',
  '69_save_guard.mjs': '[2026-12-07] 현장 패드 - 저장 실패 · 다시 시도 · 연결 끊김 띠 (개선 2)',
  '70_br_form_lock.mjs': '[0209] 기록이 적힌 기록서 양식은 그 자리에서 바꾸지 못한다 - 새 개정으로 (연결 감사 2-2)',
  '71_queue_research_cut.mjs': '[2026-12-07] 생산 차례 - 재단에서 끝나는 연구용 지시는 끝 공정까지만 자리를 잡는다 (연결 감사 3-13)',
  '72_supply_ledger.mjs': '[2026-12-07] 공급내역 보기 - 한 달 출고만 · 달 경계 · 인계 제외',
  '73_rev01_final_form.mjs': '[2026-12-07] DX2401 Rev.01 확정본 기록서 양식 - 별첨 배수 · 07 형명표 · 치수표 · 재단 줄',
  '74_label_op_rev_blanks.mjs': '[0211] 라벨 출력 공정은 판마다 · 확정본 06 생산 두께 범위 · 07 치수 결과 NO. · Page 계속 칸',
  '75_dx2402_blanks.mjs': '[DX2402] 남은 밑줄 빈칸 - 빈칸 글 칸 · 함께 표시하는 □ · 이름표 자리 병 칸',
  '76_choice_attach_check.mjs': '[양식] 고르기 아래 따로 붙은 확인 □ - 출력 기록 첨부 · Log-data 첨부',
  '77_ship_lots_sql.mjs': '[2026-12-09] 출고 화면 - 공용 조회문 LOTS 를 끼워 쓴 조회문이 돌고 뒤 조건이 살아 있다',
  '78_start_day_by_date.mjs': '[0212] 공정 시작은 적은 작업일의 일차로 - 고른 일차에 다른 날 기록이 있으면 그 날의 일차에 넣는다',
  '79_late_cut.mjs': '[2026-12-09] 종료 뒤 재단 결과 - 종료한 배치에 제조번호를 늦게 붙이고 종료 때 규칙으로 포장 완료 · 지우기는 그대로 막힘',
  '80_board_handover.mjs': '[2026-12-10] 경영 현황 샘플 인계 - 요청 대장 인계를 인계일 달에 개당 원가로 · 연구용 수량 따로 · 출고와 섞지 않음 (0213)',
  '81_help_ask.mjs':     '[2026-12-10] 사용안내 질문창 - 바깥 AI 앞에서 거르기 · 지식이 모든 화면을 덮음 · 기록 표는 적고 읽기만 (0214)',
  '82_screen_fixes_1210.mjs': '[2026-12-10] 화면 여섯 곳 - S02 입고 문장 · 완제품 상태 한글 · 기한 지난 로트 폐기 · 공급자 문지기 · 현장 주소 역할 · 비밀번호 초기화 칸',
  '83_help_numbers.mjs': '[2026-12-10] 질문창 숫자 질문 - DB 가 먼저 세어 답하고 «원하는 답이 아닙니다» 면 AI 로 (0215)',
  '84_remote_guard.mjs': '[2026-12-15] 시험 실행기 문 - 이 컴퓨터 밖의 DB 는 OQ_REMOTE 에 같은 호스트가 있을 때만 연다 (전수 감사 C-10)',
  '85_delete_guard.mjs': '[2026-12-15] 마감한 일차의 기록 · 잠금 줄은 지울 수 없다 · 지운 재고 줄은 남은 양을 돌려준다 (전수 감사 F-01 · F-11, 0217)',
  '86_nc_cancel.mjs': '[2026-12-15] 제품 부적합 기록 취소 - 사유 필수 · 불량이면 수량을 돌린다 · 표지 인쇄 · 출고 로트는 거부 (전수 감사 F-03, 0218)',
  '87_ui_audit_1215.mjs': '[2026-12-15] 전수 감사 3순위 화면 - 첫 값 · 되돌릴 수 없는 단추 안내 · 닫기 이름 · 잠긴 일차 문구 · 오류 머리 · 상태 이름표 · 설정 개요 (U-01 · 02 · 03 · 05 · 06 · 09 · 10 · 12 · 16)',
  '89_low_fixes_1215.mjs': '[2026-12-15] 전수 감사 5순위 동작 - 로그인 시도 한 번에 · 두 번 누른 시작 · 발행권 한 번 · 서명 일자 끝난 날 (F-04 · F-05 · F-12 · F-13, 0220~0223)',
  '88_speed_1215.mjs': '[2026-12-15] 전수 감사 4순위 속도 - 시각 칸 · 배치 원가 뷰 · 설비 목록을 앞 정의와 줄마다 견준다 (C-01 · C-02 · C-03, 0219)',
  '89_customer_monthly.mjs': '[2026-12-15] 경영 현황 거래처별 주문 · 출고 - 거래처 x 달로 주문 건 · 수량 · 금액 · 출고 수량 · 금액 · 출고 금액 합은 수입 · 지출과 같다',
  '90_raw_quote.mjs': '[2026-12-16] 경영 원가 돼지진피 견적 단가 - kg 당 US$896.10 · 포장 · 운송비 · 관세(CIF) · 통관 · 장당 어림',
  '91_po_order_unit.mjs': '[2026-12-16] 무게로 사는 자재 - 받은 kg 을 적고 kg 으로 발주 마감 · 장당 단가는 받은 kg 몫 ÷ 장 수 · 정정 (0226)',
  '92_multi_issue.mjs': '[2026-12-16] 지시서 여러 건 한 번에 발행 - 지시 1건 = 배치 1건 그대로 · 같은 로트 · 한 트랜잭션',
  '93_plan_two_up.mjs': '[2026-12-16] 착수 묶음 일정표 모아 찍기 - 세로 A4 한 쪽에 두 장',
  '94_menu_relocate.mjs': '[2026-12-18] 메뉴 위치 감사 - 감사추적 조회로 · 사용기간 제품 묶음으로 · 생산 › 제품 모음 · 생산 › 원액 · 자재 탭 순서 · 수주 · 출하',
  '95_po_edit.mjs':      '[2026-12-18] 발주 고치기 - 수량 · 단가(발주 단위로도) · 총액 · 발주서 칸, 로트 단가 · 상태가 따라감',
  '96_ui_pref.mjs':      '[2026-12-21] 계정별 화면 꾸밈 - 즐겨찾기 · 현황 배치 · 테마 (Maison UX · 0228)',
  '97_app_start.mjs':    '[2026-12-22] 앱 첫 화면을 고른 역할에 맞게 - 시작 주소 · 이미 깔린 앱',
  '98_equipment_check_sheet.mjs': '[2026-12-22] 설비 검교정 점검표 인쇄 - 만료 갈래 한 셈 · 장소(배치도 방 → 비고) · 장소별 묶음',
  '99_ux_all.mjs':      '[2026-12-23] 전체 UX 점검 - 거절돼도 적은 값 · 닫기 전 묻기 · 중복 번호 문구 · 감사추적 찾기 · 표 정렬',
  '100_ui_audit.mjs':   '[2026-12-23] UI 디자인 감사 - 찾기 줄 · 낱말 · 등록 창 · 현장 뒤로 · 열린 탭 색',
  '101_morning_flow.mjs': '[0230] 아침 알림 · 경영 현황의 달별 흐름 그래프',
  '102_board_outlook.mjs': '[2026-12-23] 경영 현황 - 수주 마감 위험 · 출고 대기 · 남은 원재료 · 배치별 수율, 묶음 배치 · 인쇄 두 장',
  '40_sales_order.mjs':  '[0159] 수주 장부 · 출고는 주문 줄로 · 형명 일괄 검토',
  // 감사추적을 실제로 비우므로 08 바로 앞이다.
  '16_open_delete.mjs': '[0122]  감사추적 비우기 · 쓰지 않은 계정 지우기',
  // 실제로 자료를 비우므로 반드시 마지막이다.
  '08_purge.mjs':       '[§1 §10] 시연 자료 비우기 · S03 의 좁은 문',
};

// ---------------------------------------------------------------------------
async function openDb() {
  const url = process.env.DATABASE_URL;
  if (url) {
    guardRemote(url, 'test/run.mjs');
    const { default: pg } = await import('pg');
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    return {
      target: url.replace(/\/\/[^@]*@/, '//***@'),
      exec:  (sql) => client.query(sql),
      query: (sql, params = []) => client.query(sql, params).then((r) => r.rows),
      close: () => client.end(),
    };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  /* 이관 결과 캐시 - 같은 이관 · 같은 날이면 올린 상태를 그대로 불러온다 (C-11) */
  const cache = migrationCache();
  const cached = cache && existsSync(cache.file);
  const db = cached ? new PGlite({ loadDataDir: new Blob([readFileSync(cache.file)]) }) : new PGlite();
  return {
    target: 'PGlite (메모리)',
    fromCache: cached ? path.basename(cache.file) : null,
    /* 이관을 다 올린 뒤 부른다 - 처음 올린 날에만 남긴다 */
    saveCache: async () => {
      if (!cache || cached) return;
      try {
        mkdirSync(cache.dir, { recursive: true });
        for (const f of readdirSync(cache.dir)) if (f.endsWith('.tgz')) rmSync(path.join(cache.dir, f));
        const blob = await db.dumpDataDir('gzip');
        writeFileSync(cache.file, Buffer.from(await blob.arrayBuffer()));
      } catch (e) { console.warn(`이관 캐시를 남기지 못함 (다음에도 처음부터 올린다): ${e.message}`); }
    },
    exec:  (sql) => db.exec(sql),
    query: (sql, params = []) => db.query(sql, params).then((r) => r.rows),
    close: () => db.close(),
  };
}

function migrationCache() {
  if (process.env.OQ_NO_CACHE) return null;
  const mdir = path.join(ROOT, 'db', 'migrations');
  const h = createHash('sha256');
  for (const f of readdirSync(mdir).filter((f) => f.endsWith('.sql')).sort()) {
    h.update(f).update('\0').update(readFileSync(path.join(mdir, f))).update('\0');
  }
  /* 이관이 now() 로 적는 줄이 있어 날이 바뀌면 새로 올린다 */
  h.update(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date()));
  const dir = path.join(ROOT, 'node_modules', '.cache', 'dhr-oq');
  return { dir, file: path.join(dir, `${h.digest('hex').slice(0, 16)}.tgz`) };
}

// ---------------------------------------------------------------------------
const out = [];
const say = (line = '') => { out.push(line); console.log(line); };

const RULE = '='.repeat(96);
const THIN = '-'.repeat(96);

async function main() {
  const db = await openDb();

  // --- 마이그레이션 ---------------------------------------------------------
  const mdir = path.join(ROOT, 'db', 'migrations');
  const files = readdirSync(mdir).filter((f) => f.endsWith('.sql')).sort();
  for (const f of db.fromCache ? [] : files) {
    try {
      await db.exec(readFileSync(path.join(mdir, f), 'utf8'));
    } catch (e) {
      console.error(`마이그레이션 실패: ${f}\n  ${e.message}`);
      await db.close();
      process.exit(2);
    }
  }
  await db.saveCache?.();

  const version = (await db.query('select version()'))[0].version;
  const now = (await db.query(
    `select to_char(timezone('Asia/Seoul', now()), 'YYYY-MM-DD HH24:MI:SS') as s`))[0].s;

  // --- 픽스처 ---------------------------------------------------------------
  const admin = (await db.query(
    `insert into app_user (login_code, full_name, pin_hash)
     values ('1001', '시험관리자', '$argon2id$test$') returning id`))[0].id;
  await db.query(`insert into user_role (user_id, role) values ($1,'SYS_ADMIN')`, [admin]);

  const ctx = makeCtx(db, { admin });

  /*
   * 이 보고서가 무엇의 근거인지 정확히 적는다.
   *
   * M0~M4 배포가 끝난 뒤에도 제목과 범위란이 "M0" 로 남아 있었고, 같은
   * 보고서가 이관 0001~0061 전부를 적용했다고 적고 있었다 (3차 검수 결함 6).
   * 범위를 좁게 적은 보고서를 넓은 근거로 쓰면 그건 근거가 아니다.
   *
   * 엔진도 함께 적는다. PGlite 는 메모리에서 도는 개발용이고 운영은 별개의
   * PostgreSQL 이다. 어느 엔진에서 돌았는지가 보고서에 없으면 그 결과가
   * 운영에 대해 무엇을 말하는지 알 수 없다.
   */
  const onPglite = db.target.startsWith('PGlite');

  say(RULE);
  say(' DOF DHR 지원 시스템 - 적격성 시험 (OQ)');
  say(' 범위      : S01~S05 · 감사추적 · 채번 · 계보 · 재고 · 검토 지원 ·');
  say('             불변성 · 인쇄 대장 · 규격 표기 · 기준값 근거');
  say(` 실행 일시 : ${now} (Asia/Seoul)`);
  say(` 대상 DB   : ${db.target}`);
  say(` 엔진      : ${version.split(' on ')[0]}`);
  say(` 마이그레이션: ${files.length}개 (${files[0]} ~ ${files[files.length - 1]})${db.fromCache ? ` · 오늘 올린 결과 캐시 ${db.fromCache}` : ''}`);
  if (onPglite) {
    say('');
    say(' * 이 실행은 메모리 엔진(PGlite)에서 돌았습니다. 개발 중 회귀 시험입니다.');
    say('   정본 OQ 는 운영과 같은 PostgreSQL 에 대고 한 번 이상 돌린 것이어야 합니다.');
    say('     DATABASE_URL=postgres://... node test/run.mjs');
  }
  say(RULE);

  let pass = 0;
  const failures = [];

  /* cases 폴더의 파일이 목록에 다 있는가 (C-11) - 빠진 파일은 돌지 않으니 실패로 적는다 */
  const unlisted = readdirSync(path.join(ROOT, 'test', 'cases'))
    .filter((f) => f.endsWith('.mjs') && !(f in SECTIONS));
  if (unlisted.length) {
    failures.push({ id: 'RUN-01', name: '시험 파일이 SECTIONS 목록에 없다', detail: unlisted.join(' · ') });
    say(` RUN-01  시험 파일이 SECTIONS 목록에 없다: ${unlisted.join(' · ')}   FAIL`);
  }

  for (const file of Object.keys(SECTIONS)) {
    const cases = (await import(`./cases/${file}`)).default;
    say('');
    say(`${SECTIONS[file]}   (${cases.length}건)`);
    say(THIN);

    for (const c of cases) {
      let status = 'PASS', detail = '';
      try {
        await c.run(ctx);
        pass += 1;
      } catch (e) {
        status = 'FAIL';
        detail = e.message;
        failures.push({ id: c.id, name: c.name, detail });
      } finally {
        // 시험이 중간에 죽어도 다음 시험이 오염되지 않게 세션 상태를 되돌린다.
        try { await db.exec('reset role; reset timezone'); } catch { /* noop */ }
      }
      say(` ${pad(c.id, 8)}${pad(c.name, 62)}${pad('기대 ' + c.expect, 18)}${status}`);
      if (detail) say(`          └─ ${detail}`);
    }
  }

  const total = pass + failures.length;
  say('');
  say(RULE);
  say(` 합계 ${total}건 · 통과 ${pass} · 실패 ${failures.length}`);
  if (failures.length) {
    say('');
    for (const f of failures) say(` FAIL  ${f.id}  ${f.name}\n         ${f.detail}`);
  }
  say(RULE);
  say('');
  say(' 이 실행에 포함되지 않은 §8 항목');
  say('   · 동시 세션 2개에서 각 50회 채번  →  test/concurrency.mjs (실제 서버 필요)');
  say('   · 인쇄 충실성 (§8.2)             →  test/print.mjs      (실제 서버 · 실제 자료 필요)');
  say('   · 화면이 그려지는지               →  scripts/smoke.mjs   (실제 서버 · 실제 자료 필요)');
  say(RULE);

  // --- 보고서 저장 ----------------------------------------------------------
  const stamp = now.replace(/[-: ]/g, '').slice(0, 15);
  const dir = path.join(ROOT, 'reports');
  mkdirSync(dir, { recursive: true });
  /* 파일 이름도 범위를 말한다. 엔진이 무엇이었는지가 파일 이름에 있어야 
     보고서를 모아 놓고도 어느 것이 정본인지 가려낼 수 있다 */
  const engine = onPglite ? 'PGLITE' : 'PG';
  const file = path.join(dir, `OQ-${engine}-${stamp}.txt`);
  writeFileSync(file, out.join('\n') + '\n', 'utf8');
  console.log(`\n보고서: ${path.relative(ROOT, file)}`);

  await db.close();
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
