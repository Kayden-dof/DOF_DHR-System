import { ROLE_LABEL } from './roles';
import { VERDICT_LABEL, REQ_KIND_LABEL, REQ_STATUS_LABEL, REQ_TARGET_LABEL } from './mfg-doc';
import { CHECK_CYCLES } from './equipment-check';
/**
 * `href` 는 성공한 뒤 이어서 갈 곳이 있을 때만 쓴다 (원액 제조 뒤의 라벨 인쇄).
 * 문구에 주소를 섞으면 눌러서 갈 수 없으므로 따로 둔다.
 */
export type FormState = {
  ok?: boolean; message?: string; error?: string; href?: string;
  /** 만든 것의 id (원액 제조 → 그 로트의 제조기록서로 가는 길) */
  id?: string;
  /** 공정 마감 뒤 그 기록의 일차 - 여러 날 공정이 끝나는 일차로 갔으면 화면이 따라간다 (0148) */
  day?: number;
  /** 카드가 닫힌 뒤에도 남겨 둘 안내 - 공정 시작이 다른 일차로 갔거나 날짜가 어긋날 때 (0212) */
  note?: string;
};
export const EMPTY_FORM_STATE: FormState = {};

export const NUMBERING_TARGETS = [
  { code: 'WORK_ORDER',   label: '작업 지시서 번호', note: 'work_order.wo_no' },
  { code: 'BATCH',        label: '배치번호',        note: 'work_order.batch_no' },
  { code: 'PRODUCT_LOT',  label: '제조번호',        note: 'product_lot.lot_no · 재단 시 부여' },
  { code: 'MATERIAL_LOT', label: '자재 로트번호',   note: 'material_lot.lot_no · 바코드 값' },
  { code: 'STERIL_BATCH', label: '멸균 배치번호',   note: 'steril_batch.batch_no' },
  /*
   * 일탈 번호는 뺐다 (사용자 2026-11-27 «걷어 줘»). 일탈 화면을 품질 업무 걷기에서 걷어(b42a2fc · 0162)
   * 그 번호를 쓰는 자리가 없다. DB 의 채번 대상(numbering_target)에는 남아 있고 운영 규칙은 0건이다.
   */
  { code: 'PURCHASE_ORDER', label: '발주번호',      note: 'purchase_order.po_no · 발주일 기준 (0163)' },
] as const;

export const RESET_CYCLES = [
  { code: 'NEVER',   label: '없음',   note: '순번이 계속 이어집니다' },
  { code: 'YEARLY',  label: '연 단위', note: '해가 바뀌면 1부터' },
  { code: 'MONTHLY', label: '월 단위', note: '달이 바뀌면 1부터' },
  { code: 'DAILY',   label: '일 단위', note: '날짜가 바뀌면 1부터' },
] as const;

/** M1 자재 로트 등록이 의존하는 대상 (§4.10). */
export const M1_CRITICAL_TARGETS = ['MATERIAL_LOT', 'WORK_ORDER', 'BATCH'];

export const ITEM_TYPES = [
  { code: 'RAW',     label: '원재료',   note: '동물유래물질. 배치당 1개 로트' },
  { code: 'REAGENT', label: '시약',     note: '장입 장수 구간별로 소모' },
  { code: 'PROCESS', label: '공정 자재', note: '공정에서 쓰는 소모품' },
  { code: 'SOLUTION', label: '원액',    note: '사내 제조. 원료 로트로 만든다' },
  { code: 'PACK',    label: '포장재',   note: '제품 개수에 비례' },
  { code: 'FIN',     label: '완제품',   note: '형명. 모델명 규칙으로 생성' },
] as const;

export const SUPPLIER_STATUS = [
  { code: 'APPROVED',  label: '승인',   tone: 'ok' },
  { code: 'PENDING',   label: '미승인', tone: 'warn' },
  { code: 'SUSPENDED', label: '정지',   tone: 'danger' },
] as const;

export const MOVEMENT_TYPES = [
  { code: 'RETURN',         label: '반납',      sign: 1,  note: '원 로트로 되돌립니다.' },
  { code: 'DISPOSAL_WIP',   label: '공정 폐기', sign: -1, note: '작업 지시를 지정해야 합니다.' },
  { code: 'DISPOSAL_STOCK', label: '재고 폐기', sign: -1, note: '기한 경과 · 파손 등' },
  { code: 'ADJUSTMENT',     label: '조정',      sign: 0,  note: '실사 차이' },
] as const;

/*
 * 화면 입력 칸이 없는 종류까지 포함한 이름표. 증감 목록과 감사추적이 같은 말을 쓴다.
 * BATCH_LOAD 가 영문 그대로 보였다 (2026-11-09).
 */
export const MOVEMENT_TYPE_LABEL: Record<string, string> = {
  ...Object.fromEntries(MOVEMENT_TYPES.map((m) => [m.code, m.label])),
  SOLUTION: '원액 제조',
  BATCH_LOAD: '배치 장입',
};

/* «내부 재고 이동» - 사내에서 자리를 옮기거나 다른 용도로 돌린 것 (사용자 2026-11-26). «기타» 는 늘 마지막 */
export const MOVEMENT_REASONS = ['파손', '오염', '계량오차', '기한경과', '실사차이', '내부 재고 이동', '기타'] as const;

export const PL_STATUS_LABEL: Record<string, string> = {
  CUT: '재단 완료',
  PACKED: '포장 완료',
  STERILIZING: '멸균 중',
  TESTED: '멸균 회수',
  RELEASE_APPROVED: '출하 승인',
  SHIPPED: '출고 완료',
  DISPOSED: '폐기',
};

/*
 * 제품 로트 «수정» 에서 손으로 고를 수 있는 상태 (UI/UX 검수 2026-11-11).
 * 나머지는 그 일을 하는 화면이 바꾼다 - 멸균 발송 · 회수, 출하 승인, 출고.
 */
export const PL_MANUAL_STATUS: string[] = ['CUT', 'PACKED', 'DISPOSED'];

export const WO_STATUS_LABEL: Record<string, string> = {
  ISSUED: '발행',
  IN_PROCESS: '진행 중',
  CUT: '재단 완료',
  DONE: '종료',
  CANCELLED: '취소',
};

export const MATERIAL_STATUS_LABEL: Record<string, string> = {
  AVAILABLE: '사용 가능',
  CONSUMED: '소진',
  EXPIRED: '기한 경과',
  DISPOSED: '폐기',
};

/* ---------------------------------------------------------------------------
   표 이름 한글 표기

   감사추적과 현황에 표 이름이 그대로 나오면 읽는 사람이 스키마를 알아야 한다.
   여기 한 곳에서만 옮긴다. 표가 늘면 여기에 한 줄 더한다. 옮긴 말이 없으면
   원래 이름을 그대로 보여 준다 - 빈칸이 뜨는 것보다 낫다.
--------------------------------------------------------------------------- */
export const TABLE_LABEL: Record<string, string> = {
  app_user:            '계정',
  user_role:           '역할',
  numbering_rule:      '채번 규칙',
  item:                '품목',
  supplier:            '공급자',
  item_supplier:       '공급자 단가',
  price_history:       '단가 이력',
  shelf_life_history:  '사용기간 이력',
  device_master:       '제품표준서',
  dmr_operation:       '공정',
  dmr_bom:             '자재 구성표',
  dmr_bom_tier:        '장입 구간',
  purchase_order:      '발주',
  material_lot:        '자재 로트',
  work_order:          '작업 지시',
  product_lot:         '제품 로트',
  process_record:      '공정 기록',
  material_issue:      '자재 투입',
  stock_movement:      '재고 증감',
  equipment:           '설비',
  operation_equipment: '공정 설비',
  equipment_validation: '설비 밸리데이션',
  room:                '방',
  record_print:        '인쇄',
  record_print_lot:    '인쇄 로트',
  backup_log:          '백업',
  worker_qualification:'작업자 자격',
  mfg_doc:             '제조 문서',
  mfg_check:           '문서 대조',
  mfg_revision_request:'개정 제안',
  day_lock:            '일차 잠금',
  steril_batch:        '멸균 배치',
  steril_batch_lot:    '멸균 동봉',
  shipment:            '출고',
  deviation:            '일탈',
  labour_rate:          '공수 단가',
  org_brand:            '회사 표시',
  model_scheme:         '형명 체계',
  model_segment:        '형명 자리',
  product_nonconformity:'제품 부적합',
  wip_nonconformity:    '반제품 부적합',
  sample_plan:          '시료 기준',
  work_order_plan:      '생산 계획',
  audit_log:            '감사추적',
  /* 2026-11-26 감사추적 전수 점검 · 이름표가 없어 영문 그대로 뜨던 표 */
  batch_plan:           '배치 계획',
  br_entry:             '제조기록서 기입',
  solution_br_entry:    '원액 제조기록서 기입',
  customer:             '거래처',
  dmr_timeline:         '공정 시간표',
  process_skip:         '공정 건너뜀',
  record_correction:    '기록 정정',
  restore_log:          '복구',
  sales_order:          '수주',
  sales_order_line:     '수주 줄',
  steril_report_skip:   '멸균 보고서 생략',
  user_screen:          '사람별 화면',
  work_calendar:        '근무 달력',
  work_order_so_line:   '지시 · 주문 줄 이음',
  work_request:         '작업 요청',
  request_ledger:       '요청 대장',
  request_ledger_wo:    '요청 · 지시 이음',
  request_handover:     '인계',
  login_lock:           '로그인 잠금',
};

export const tableLabel = (name: string) => TABLE_LABEL[name] ?? name;


/* ---------------------------------------------------------------------------
   감사추적의 열 이름 (사용자 요청 2026-09-01)

   감사추적은 무엇이 언제 누구에 의해 바뀌었는가를 보여 주는 자리다. 그런데
   바뀐 열의 이름이 `qty_available` `no_material_reason` 처럼 영문 그대로 떠서,
   읽는 사람이 그것이 무엇인지 알려면 스키마를 알아야 했다.

   ── 여기 한 곳에서만 옮긴다 ───────────────────────────────────────────────
   TABLE_LABEL 과 나란히 둔다. 화면이 각자 옮기면 같은 열이 화면마다 다른
   이름으로 뜬다 (§10 복제 금지).

   옮긴 말이 없으면 원래 이름을 그대로 보여 준다 - 빈칸이 뜨는 것보다 낫다.
   열이 늘면 여기에 한 줄 더한다.
--------------------------------------------------------------------------- */
export const FIELD_LABEL: Record<string, string> = {
  id:                     '식별자',
  code:                   '코드',
  name:                   '이름',
  note:                   '비고',
  title:                  '제목',
  detail:                 '상세',
  status:                 '상태',
  type:                   '유형',
  kind:                   '종류',
  seq:                    '순번',
  qty:                    '수량',
  pages:                  '쪽 수',
  is_active:              '쓰는 중',
  /* 배치도 (0125) */
  clean_class:            '청정 등급',
  area_m2:                '면적 (㎡)',
  rects:                  '모양 (mm)',
  room_id:                '방',
  to_room_id:             '벽 건너편 방',
  pos_x_mm:               '자리 x (mm)',
  pos_y_mm:               '자리 y (mm)',
  check_cycle:            '검교정 주기',
  check_items:            '검교정 항목',
  reason_code:            '사유 구분',
  reason_detail:          '사유',
  registered_by:          '등록자',
  registered_at:          '등록 일시',
  updated_by:             '고친 사람',
  updated_at:             '고친 일시',
  effective_from:         '적용일',
  expiry_date:            '유효기한',
  location:               '보관 위치',
  amend_reason:           '정정 사유',
  login_code:             '사번',
  full_name:              '이름',
  is_developer:           '개발 계정',
  can_login:              '로그인 사용',
  pin_hash:               '비밀번호',
  pin_changed_at:         '비밀번호 바꾼 일시',
  must_change_pin:        '비밀번호 변경 필요',
  idle_lock_off:          '자동 잠금 끄기',
  idle_lock_desk_min:     '관리 화면 잠금 시간 (분)',
  idle_lock_pad_min:      '현장 화면 잠금 시간 (분)',
  role:                   '역할',
  user_id:                '대상 계정',
  pattern:                '번호 형식',
  reset:                  '초기화 주기',
  seq_width:              '순번 자릿수',
  target:                 '채번 대상',
  item_id:                '품목',
  purchase_uom:           '구매 단위',
  usage_uom:              '사용 단위',
  conversion:             '환산 계수',
  min_stock:              '최소 재고선',
  min_stock_auto:         '최소 재고선 제안값',
  min_stock_basis:        '산출 근거',
  min_stock_manual:       '최소 재고선 직접 정정',
  lead_days:              '조달 일수',
  default_supplier_id:    '기본 공급자',
  shelf_life_months:      '사용기간 (개월)',
  shelf_life_ref:         '사용기간 근거',
  supplier_id:            '공급자',
  approved_until:         '승인 만료일',
  contact_name:           '담당자',
  contact_phone:          '연락처',
  contact_email:          '이메일',
  biz_no:                 '사업자번호',
  address:                '주소',
  payment_terms:          '결제 조건',
  current_price:          '현재 단가',
  price:                  '단가',
  unit_price:             '단가',
  months:                 '개월',
  study_report_no:        '안정성 시험 보고서',
  study_date:             '시험일',
  approved_by:            '승인자',
  approved_on:            '승인일',
  revision:               '개정번호',
  device_master_id:       '제품표준서',
  verified_by:            '대조 확인자',
  verified_at:            '대조 확인 일시',
  after_cutting:          '재단 이후 공정',
  splits_models:          '형명 갈림 공정',
  operation_id:           '공정',
  component_item_id:      '자재',
  basis:                  '소요 기준',
  qty_per_unit:           '개당 소요량',
  dmr_bom_id:             '자재 구성표',
  min_sheets:             '장입 하한',
  max_sheets:             '장입 상한',
  sheet_min:              '장입 하한',
  sheet_max:              '장입 상한',
  steril_box_qty:         '멸균 박스 수량',
  min_qty:                '수량 하한',
  max_qty:                '수량 상한',
  sample_qty:             '시료 수량',
  sample_basis:           '시료 기준',
  po_no:                  '발주번호',
  ordered_at:             '발주일',
  ordered_by:             '발주자',
  expected_at:            '입고 예정일',
  purchase_order_id:      '발주',
  lot_no:                 '로트번호',
  supplier_lot_no:        '공급자 로트번호',
  coa_no:                 '성적서 번호',
  coa_date:               '성적서 일자',
  received_at:            '입고 일시',
  qty_received:           '입고 수량',
  qty_available:          '남은 수량',
  thickness_band:         '두께 구간',
  material_lot_id:        '자재 로트',
  material_issue_id:      '자재 투입',
  wo_no:                  '지시서 번호',
  batch_no:               '배치번호',
  dmr_revision:           '제품표준서 개정',
  sheet_count:            '장입 장수',
  sheets:                 '장수',
  issued_by_prod:         '생산 발행자',
  issued_by_qa:           '품질 발행자',
  issued_at:              '발행 일시',
  issued_by:              '발행자',
  cancelled_reason:       '취소 사유',
  work_order_id:          '작업 지시',
  product_lot_id:         '제품 로트',
  qty_produced:           '생산 수량',
  qty_sample:             '시료 수량',
  manufactured_on:        '제조일',
  release_approved_by:    '출하 승인자',
  release_approved_on:    '출하 승인일',
  release_request_no:     '출하 승인 요청번호',
  planned_qty:            '예정 수량',
  planned_units:          '예정 개수',
  expected_units:         '예상 개수',
  typical_day:            '표준 일차',
  product_code:           '제품 코드',
  product_name:           '제품명',
  attempt:                '회차',
  day_no:                 '일차',
  work_date:              '작업일',
  worker_id:              '작업자',
  rotation_worker_id:     '순환자',
  equipment_id:           '설비',
  equipment_ref:          '설비',
  started_at:             '시작 시각',
  ended_at:               '종료 시각',
  rework_qty:             '재작업 수량',
  no_material_reason:     '자재 해당없음 사유',
  process_record_id:      '공정 기록',
  locked_by:              '마감한 사람',
  locked_at:              '마감 일시',
  data_hash:              '자료 식별자',
  printed_by:             '인쇄자',
  printed_at:             '인쇄 일시',
  retrieved_at:           '회수 일시',
  retrieve_reason:        '회수 사유',
  request_no:             '의뢰서 번호',
  cert_no:                '멸균 성적서 번호',
  steril_batch_id:        '멸균 배치',
  shipped_at:             '출고일',
  shipped_by:             '출고자',
  customer_name:          '거래처',
  deviation_no:           '일탈번호',
  occurred_on:            '발생일',
  found_at:               '발견 시점',
  report_no:              '보고서 번호',
  outcome:                '결말',
  closed_on:              '종결일',
  concession_doc_no:      '특채 기록지 번호',
  performed_on:           '실시일',
  valid_until:            '유효기한',
  purchased_on:           '구입일',
  purchase_price:         '취득원가',
  useful_life_months:     '내용연수 (개월)',
  salvage_value:          '잔존가치',
  monthly_hours:          '기준 월 가동시간',
  vendor_name:            '판 곳',
  vendor_contact_name:    '판 곳 담당자',
  vendor_phone:           '판 곳 연락처',
  vendor_email:           '판 곳 이메일',
  vendor_site:            '판 곳 사이트',
  vendor_address:         '판 곳 주소',
  hourly_rate:            '시간당 단가',
  company_name:           '회사 이름',
  company_tagline:        '회사 슬로건',
  brand_color:            '강조색',
  logo_bytes:             '로고 그림',
  logo_mime:              '로고 형식',
  logo_name:              '로고 파일명',
  logo_dark_bytes:        '어두운 바탕용 로고 그림',
  logo_dark_mime:         '어두운 바탕용 로고 형식',
  logo_dark_name:         '어두운 바탕용 로고 파일명',
  system_name:            '시스템 이름',
  system_name_long:       '풀어 쓴 이름',
  system_tagline:         '한 줄 설명',
  unit_from:              '환산 전 단위',
  unit_to:                '환산 후 단위',
  /* 2026-11-26 감사추적 전수 점검 (사용자 «감사 기록 전수 감사해서 읽을 수 있는 형태로»).
     감사가 걸린 표 58개의 열을 information_schema 에서 뽑아 이름표가 없던 것을 채웠다 */
  alt_ratio:              '보조 단위 환산',
  alt_uom:                '보조 단위',
  backup_taken_at:        '백업 뜬 시각',
  backup_warn_days:       '백업 알림 일수',
  before_close:           '마감 전 정정',
  br_at:                  '제조기록서 위치',
  br_order:               '제조기록서 차례',
  br_text:                '제조기록서 내용',
  byte_size:              '크기 (바이트)',
  cancel_reason:          '취소 사유',
  cancelled_at:           '취소 시각',
  cancelled_by:           '취소한 사람',
  ceo_name:               '대표자',
  check_id:               '대조 항목',
  complete_by:            '완료 요청일',
  corrected_at:           '정정 시각',
  corrected_by:           '정정한 사람',
  created_at:             '만든 시각',
  created_by:             '만든 사람',
  current_text:           '지금 문구',
  customer_id:            '거래처',
  customer_po_no:         '고객 발주번호',
  data_sha256:            '지문',
  day_end:                '근무 끝',
  day_start:              '근무 시작',
  decimals:               '소수 자리',
  digits:                 '자릿수',
  divisor:                '나눌 값',
  doc_id:                 '문서',
  doc_no:                 '문서 번호',
  doc_nos:                '문서 번호',
  due_on:                 '납품요청일',
  ship_by:                '출고 마감일',
  product_codes:          '쓰는 제품',
  elapsed_ms:             '걸린 시간 (ms)',
  entered_at:             '적은 시각',
  entered_by:             '적은 사람',
  expiry_warn_days:       '유효기한 알림 일수',
  extra_equipment_ids:    '추가 설비 번호',
  extra_equipment_refs:   '추가 설비',
  field:                  '칸',
  file_name:              '파일',
  forced:                 '강제 진행',
  form:                   '양식',
  grp:                    '묶음',
  holidays:               '휴일',
  instruction:            '지시 사항',
  is_current:             '현행',
  is_open:                '열림',
  issued_on:              '시행일',
  item:                   '항목',
  item_type:              '품목 유형',
  label:                  '이름표',
  label_height_mm:        '라벨 세로 (mm)',
  label_width_mm:         '라벨 가로 (mm)',
  license_no:             '허가 번호',
  lines:                  '요청 줄',
  linked_at:              '이은 시각',
  linked_by:              '이은 사람',
  load_unit:              '장입 단위',
  locked:                 '잠금',
  lot_tracked:            '로트 관리',
  lunch:                  '점심시간 빼기',
  made_on:                '제조일',
  migration_count:        '이관 수',
  name_pattern:           '이름 꼴',
  new_value:              '바꾼 값',
  notes:                  '메모',
  old_value:              '바꾸기 전 값',
  op_code:                '공정 코드',
  op_name:                '공정 이름',
  operation_code:         '공정 코드',
  ordered_on:             '발주일',
  path:                   '화면',
  plant_address:          '제조소 주소',
  prefix:                 '머리 글자',
  proposed_text:          '제안 문구',
  purpose:                '작업 목적',
  purpose_note:           '작업 목적 (기타)',
  qc_passed_on:           '시험 합격일',
  qty_max:                '수량 상한',
  raw_item_id:            '원재료',
  reason:                 '사유',
  record_print_id:        '인쇄',
  record_retention_years:  '기록 보존 연수',
  req_no:                 '제안 번호',
  request_dept:           '요청 부서',
  requested_at:           '요청 시각',
  requested_by:           '요청한 사람',
  requester:              '요청자',
  restored_at:            '되돌린 시각',
  restored_by_code:       '되돌린 사람 사번',
  restored_by_name:       '되돌린 사람',
  rows_after:             '덮은 뒤 행',
  rows_before:            '덮기 전 행',
  sales_order_id:         '수주',
  sales_order_line_id:    '주문 줄',
  scheme_id:              '형명 체계',
  set_at:                 '정한 시각',
  set_by:                 '정한 사람',
  ship_to:                '납품처',
  sign:                   '서명',
  skip_off:               '휴무일 건너뛰기',
  skipped_at:             '건너뛴 시각',
  skipped_by:             '건너뛴 사람',
  solution_lot_id:        '원액 로트',
  spec_pattern:           '규격 꼴',
  start_min:              '시작 시각',
  start_on:               '시작일',
  status_at:              '상태 바꾼 시각',
  status_note:            '상태 메모',
  steps:                  '시간표 단계',
  table_count:            '표 수',
  taken_at:               '뜬 시각',
  taken_by:               '뜬 사람',
  takes_rework:           '재작업 받음',
  total_rows:             '전체 행',
  training_doc_no:        '교육 기록 번호',
  udi_di:                 'UDI-DI',
  unlink_reason:          '끊은 사유',
  unlinked_at:            '끊은 시각',
  unlinked_by:            '끊은 사람',
  urgent:                 '긴급',
  usable_h:               '유효 세로',
  usable_w:               '유효 가로',
  valid_from:             '유효 시작일',
  value:                  '값',
  verdict:                '판정',
  why:                    '까닭',
  workdays:               '근무 요일',
  ws_at:                  '작업표준서 위치',
  ws_order:               '작업표준서 차례',
  ws_text:                '작업표준서 내용',
};

export const fieldLabel = (name: string) => FIELD_LABEL[name] ?? name;


/* ---------------------------------------------------------------------------
   감사추적의 값 (사용자 요청 2026-09-01)

   열 이름을 옮겨도 값이 `ISSUED` `SHEET_TIER` `WORKER` 로 뜨면 읽는 사람은
   여전히 코드를 알아야 한다.

   ── 열 이름으로 어느 목록을 쓸지 고른다 ───────────────────────────────────
   같은 글자가 표마다 다른 뜻일 수 있다. 'CUT' 은 작업 지시에서는 재단 완료
   상태이고 제품 로트에서도 재단 완료다 - 우연히 같지만, 다른 열은 그렇지
   않다. 그래서 값만 보고 옮기지 않고 **어느 열의 값인가**로 목록을 고른다.

   옮긴 말이 없으면 값을 그대로 보여 준다. 지어내지 않는다.
--------------------------------------------------------------------------- */
const VALUE_LABEL: Record<string, Record<string, string>> = {
  role:        ROLE_LABEL as Record<string, string>,
  type:        { RAW: '원재료', REAGENT: '시약', PROCESS: '공정 자재',
                 SOLUTION: '원액', PACK: '포장재', FIN: '완제품' },
  basis:       { SHEET_TIER: '장입 구간 기준', PER_UNIT: '제품 개수 기준' },
  reset:       { NEVER: '초기화 없음', YEARLY: '연 단위',
                 MONTHLY: '월 단위', DAILY: '일 단위' },
  /* 걷은 대상도 옛 감사추적 줄을 읽게 이름을 남긴다 */
  target:      { ...Object.fromEntries(NUMBERING_TARGETS.map((t) => [t.code, t.label])), DEVIATION: '일탈 번호' },
  kind:        { WORK_ORDER: '작업지시서', DAY_RECORD: '제조기록서',
                 COVER: '편철 표지', LABEL: '자재 라벨',
                 LABEL_REQUEST: '라벨요청서', RELEASE_REQUEST: '출하 승인 요청서',
                 EQUIPMENT_LOG: '설비 사용 기록' },
  outcome:     { REWORK: '재작업', CONCESSION: '특채', SCRAP: '불량' },
  check_cycle: Object.fromEntries(CHECK_CYCLES.map((c) => [c.code, c.label])),
  purpose:     { SALES: '영업/주문', PLAN: '재고/생산 계획', RND: '연구/개발', OTHER: '기타' },
  verdict:     VERDICT_LABEL,
  sample_basis: { SHEET_TIER: '장입 구간 기준', PER_UNIT: '제품 개수 기준' },
};

/** 제품표준서 개정의 상태 */
export const DM_STATUS_LABEL: Record<string, string> = { DRAFT: '초안', ACTIVE: '발효', RETIRED: '폐지' };

/* 표마다 status 의 뜻이 다르다. 표 이름과 함께 고른다 */
const STATUS_LABEL_BY_TABLE: Record<string, Record<string, string>> = {
  work_order:   WO_STATUS_LABEL,
  product_lot:  PL_STATUS_LABEL,
  material_lot: MATERIAL_STATUS_LABEL,
  supplier:     { PENDING: '미승인', APPROVED: '승인', SUSPENDED: '정지' },
  device_master: DM_STATUS_LABEL,
  purchase_order: { ORDERED: '발주', RECEIVED: '입고', CANCELLED: '취소' },
  mfg_revision_request: REQ_STATUS_LABEL,
};

/**
 * 화면에 내는 상태 이름 (전수 감사 U-03). 상태 이름표는 여기 한 곳에서 고른다 - 화면이 영문 코드를 그대로 내지 않게.
 * 옮길 말이 없으면 코드를 그대로 돌려준다.
 */
export function statusLabel(table: keyof typeof STATUS_LABEL_BY_TABLE | string, code: string | null | undefined): string {
  if (!code) return '';
  return STATUS_LABEL_BY_TABLE[table]?.[code] ?? code;
}

/**
 * 확인해 볼 항목(review_flags)의 공급자 문장에 상태 코드가 그대로 든다 («상태가 지금 PENDING»). 화면에 낼 때 옮긴다.
 * 종이에 이미 나간 문장과 맞춰야 하므로 DB 함수는 그대로 둔다.
 */
export const flagText = (detail: string): string =>
  detail.replace(/상태가 지금 ([A-Z]+)/g, (_, code) => `상태가 지금 «${statusLabel('supplier', code)}»`);

/*
 * 같은 열 이름이 표마다 다른 목록을 쓰는 자리 (2026-11-26 감사추적 전수 점검).
 * 형명 자리의 role 은 계정 역할이 아니라 가로 · 세로 · 두께이고, 설비 밸리데이션 ·
 * 제조 문서 · 개정 제안의 kind 는 인쇄 양식이 아니다. 여기를 먼저 본다.
 */
const VALUE_LABEL_BY_TABLE: Record<string, Record<string, Record<string, string>>> = {
  model_segment:        { role: { WIDTH: '가로', HEIGHT: '세로', BAND: '두께', OTHER: '그 밖' } },
  equipment_validation: { kind: { VALIDATION: '밸리데이션', CALIBRATION: '교정' } },
  mfg_doc:              { kind: { WS: '작업표준서', BR: '제조기록서' } },
  mfg_revision_request: { kind: REQ_KIND_LABEL, target: REQ_TARGET_LABEL },
  numbering_rule:       { item_type: VALUE_LABEL.type },
};

/**
 * 감사추적에 뜨는 값을 사람 말로. 옮길 말이 없으면 그대로 돌려준다.
 *
 * @param table 어느 표의 값인가. status 처럼 표마다 뜻이 다른 열에 쓴다
 */
export function valueLabel(table: string, key: string, v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const own = VALUE_LABEL_BY_TABLE[table]?.[key];
  if (own) return own[v] ?? null;
  if (key === 'status') return STATUS_LABEL_BY_TABLE[table]?.[v] ?? null;
  if (key === 'type' && table === 'stock_movement') {
    return MOVEMENT_TYPE_LABEL[v] ?? null;
  }
  return VALUE_LABEL[key]?.[v] ?? null;
}
