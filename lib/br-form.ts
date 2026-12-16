/* ---------------------------------------------------------------------------
   제조기록서(F706) 양식 모양에 시스템이 아는 칸을 채운다 (0130 · 사용자 2026-11-10)

   양식 모양은 F706 PDF 에서 칸 단위로 옮긴 것이다 (mfg_doc.form). 인쇄는 그
   모양을 그대로 그리고, 시스템이 **확실히 아는 칸만** 채운다. 나머지 결과 ·
   확인 칸은 종이에서 사람이 적는다 - 시스템이 모르는 값을 지어내지 않는다 (§1).

     채우는 칸          어디서
     배치번호            작업 지시
     로트번호 · 모델명    제품 로트 (포장 · 멸균 양식)
     부여로트번호        그 공정에 투입한 자재 로트 · 원재료 로트
     작업(검사)자 · 일자  자재를 채운 줄의 작업자 · 작업일
     Porcine dermis 투입량 결과   장입 수량
     기기번호의 □        여러 설비 가운데 실제로 쓴 것을 ■
     특이사항            시작 · 종료 시각, 설비, 순환자, 재포장, 사유, 정정

   어느 칸이 무엇인지는 **양식의 머리 줄**로 안다 - "자재규격 · 부여로트번호 ·
   작업(검사)자 · 일자" 같은 낱말이 놓인 열이다. 양식마다 칸 배치가 달라도
   같은 규칙으로 채운다. 판정하지 않는다 (§8.5) - 값을 놓을 뿐이다.

   양식에 자리가 없는 투입은 버리지 않고 특이사항에 적는다. 종이에서 사라지면
   그 투입이 없었던 것처럼 읽힌다.
--------------------------------------------------------------------------- */

import type { CutRowCell } from './ship-check';

export interface FormCell {
  c: number; cs?: number; rs?: number;
  t?: string; a?: 'l' | 'c' | 'r'; b?: boolean; s?: number;
  /** 시스템이 채운 칸 (종이에 파란 글씨, 사용자 2026-11-10) */
  f?: boolean;
  /** 양식 글 가운데 시스템이 적은 조각만 (■ 1 L 같은 고른 칸). 이 조각만 파랗다 */
  tk?: string[];
  /** 특이사항 칸 (위 · 왼쪽부터 적는다) */
  n?: boolean;
  /**
   * 조건부 칸 - 해당할 때만 적는다 (사용자 2026-11-11 «이 칸은 모두 채울 필요 없는
   * 조건으로»). 양식 자료(mfg_doc.form)에 붙여 둔다. 현장 화면은 노랑 대신 점선으로
   * 그리고, 적을 칸 수 · 빈 칸 알림에 세지 않는다. 종이에는 차이가 없다.
   * 예: Sheet 별 두께 (장입 장수만큼만 적는다) · 반제품 관리대장 작성 확인 (반제품이 있을 때만)
   */
  op?: boolean;
  /* --- 현장에서 적는 칸 (0132) --------------------------------------------- */
  /** 칸 자리 p쪽 t표 r줄 c열. 사람이 적는 칸에만 있다 */
  id?: string;
  /** 무엇을 적는가: 고르기 · 시각 · 수치 · 글 */
  k?: FieldKind;
  /** 고르기의 보기 (□ 다음 글) */
  o?: string[];
  /**
   * 보기 앞에 인쇄된 빈칸 글 (확정본 06 «생산 두께 범위: ___ ~ ___ mm / 수량: ___ ea(장) □ 합격 □ 불합격» ·
   * 사용자 2026-12-07 «지금 니가 말한곳은 다 칸이 필요해»). 전에는 보기만 남기고 이 글을 버려 종이에서
   * 사라졌다. 값은 "보기|첫 빈칸|둘째 빈칸 …" - 이 글의 빈칸이 먼저, 보기 안의 빈칸이 뒤에 온다.
   */
  pre?: string;
  /** 빈칸 글 칸(fill)의 인쇄된 글 («치수 결과 NO. ___»). 값 "첫 빈칸|둘째 빈칸 …" 을 밑줄 자리에 넣는다 */
  bt?: string;
  /**
   * 빈칸 글 칸의 □ 도 적는 자리다 (사용자 2026-12-08 «응 당연히» - DX2402 «□ PC032004 ___ EA □ PC033004 ___ EA» ·
   * «1□ 2□ … 8□ 종료 시 ___ ℃»). 하나만 고르는 보기가 아니라 여럿을 함께 표시한다. 값의 자리는 밑줄과 □ 를
   * 글 차례대로 센다 (□ 는 "v" 면 표시). 앞에 붙은 □ 뒤 글의 빈칸을 적으면 그 □ 는 저절로 ■ 다.
   */
  bx?: boolean;
  /**
   * 고르기 칸에 따로 붙은 확인 □ 의 글 (사용자 2026-12-08 «응» - DX2402 03 Rev.04 «□ 적합 □ 부적합 / 출력 기록
   * 첨부 □» · DX2401 02 Rev.01 «Log-data 확인 □ 적합 □ 부적합 / □ Log-data 첨부»). 적합 · 부적합은 하나를 고르고,
   * 첨부 □ 는 그와 따로 표시한다. 값은 "보기" 또는 "보기|■" (첨부만 표시하면 "|■"). 종이에는 제자리에 찍는다.
   */
  ax?: string;
  /** 수치 뒤에 붙는 단위 (양식에 인쇄된 것) */
  u?: string;
  /** 시각에 날짜도 적는가 (여러 날에 걸치는 칸) */
  dt?: boolean;
  /** 화면에 보일 이름: 세부공정 · 관리항목 · 허용범위 */
  lb?: string;
  /** 지금 적힌 값 */
  v?: string;
  /** 부여로트번호 칸이 가리키는 자재의 품목 코드 (자재규격 열). 비면 자재명으로 맞댄다 */
  ic?: string;
  /**
   * 서명 칸 (0140 · 사용자 2026-11-20). 작업(검사)자(worker) · 일자(date).
   * 적을 칸이 아니라 고칠 수 있는 칸이라 빈 칸 수에 세지 않는다 (fieldsOf).
   */
  sg?: 'worker' | 'date';
  /** 확인해 볼 항목이 가리키는 칸 - 배치 화면에서 그 항목을 눌러 연 열람에서만 (lib/flag-mark) */
  hl?: boolean;
  /**
   * 확인자 · 확인일자 칸 (사용자 2026-11-20 «이부분 작성 안돼는데?»). 서명 칸처럼 고르거나 적지만
   * 작업자로 미리 채우지 않고, 확인하는 사람이 따로 적는 칸이라 사유를 묻지 않는다.
   */
  ck?: boolean;
  /**
   * 시스템이 채우는 값. 서명 칸(적은 사람 · 날)과, 시스템이 셈한 결과 칸(원재료 장입 수 ·
   * 투입량 · 사용자 2026-11-20). 사람이 덮어쓸 수 있는 칸이라는 표시이기도 하다 -
   * 고친 값이 있으면 v 에 있고, 비우면 이 값으로 돌아간다. 적을 칸 수에 세지 않는다.
   */
  sv?: string;
  /**
   * 원액 로트번호 칸 (본 기록서 «20X PBS 제조 · 관리번호 부여» · 사용자 2026-11-20). 이 칸의 값이
   * 별첨(PBS 제조기록서)이 따를 원액 로트다.
   */
  sl?: boolean;
  /**
   * 같은 줄에서 하나만 고르는 표시 칸 묶음의 다른 칸들 (합격 [ ] 불합격 [ ] · 사용자 2026-11-20
   * «둘중 하나가 체크되면 다른 노란칸도 꺼져야 함»). 하나를 고르면 나머지는 풀린다.
   */
  grp?: string[];
  /** 같은 묶음의 다른 칸이 골라져 적을 필요가 없는 칸. 빈 칸으로 세지 않는다 */
  off?: boolean;
  /**
   * 기준 생산량에 따라 허용범위가 바뀌는 결과 칸 (PBS 제조기록서 · 사용자 2026-11-25 «결과 칸에 용량
   * 적은건 몇L 생산이냐에 따라 다르니까 기준값을 먼저 물어보고»). 기준 칸(같은 세부공정 정제수 줄의
   * 결과) 자리와, 양식 허용범위가 몇 L 기준인지 · 그 범위 · 단위.
   */
  bs?: { id: string; base: number; lo: number; hi: number; u: string };
  /** 기준 생산량 칸 (정제수 줄 결과). 값은 양식 허용범위의 기준 L */
  bb?: number;
  /**
   * 단위를 칸 오른쪽에 미리 둔다 (세부공정 결과 수치 칸 · 사용자 2026-11-25 «이런거 단위 우측 정렬로
   * 사전에 좀 넣어놔주고»). 비어 있어도 단위가 보이고, 적은 값은 단위 바로 앞 오른쪽에 선다 (2026-12-16).
   */
  ur?: boolean;
  /**
   * 적을 값의 제안 (별첨 머리의 관리번호 · 제조일자 = 따르는 원액 로트의 번호 · 제조일). 칸은 비어
   * 있는 적는 칸이고, 편집기가 이 값을 한 번에 적는 단추로 내준다 (사용자 2026-11-25 «이부분도 내가
   * 써야하지않아??»).
   */
  hint?: string;
}

/** 별첨이 따르는 원액 로트 (원액 제조 기록 · 0118 · 0119) */
export interface SolutionFill {
  lot_no: string;
  made_on: string | null;
  /** 원액 로트를 등록한 사람 (만든 사람) */
  maker: string | null;
}

/** 서명 칸을 고친 내역 하나 (0140). 화면의 «수정 사항» 안내가 띄운다 */
export interface SignChange {
  label: string;
  /** 서명 칸(작업(검사)자 · 일자) 또는 시스템이 셈한 결과 칸 */
  kind: 'worker' | 'date' | 'result';
  from: string;
  to: string;
  by: string;
  at: string;
  why: string | null;
}
/*
 * equip · lot 은 br_entry 에 적지 않는다 (기록서 중심 화면 · 사용자 2026-11-11).
 *   equip  기기번호 칸. 고르면 공정 기록의 설비(equipment_ref · extra_equipment_refs)가 바뀐다
 *   lot    부여로트번호 칸. 고르면 자재 투입(material_issue)이 한 줄 생긴다
 * 종이에 찍히는 값은 여전히 그 기록에서 온다 - 칸은 그 기록을 적는 입구일 뿐이다.
 *
 * lotno · date 는 br_entry 에 적는다 (별첨 양식 · 2026-11-12).
 *   lotno  별첨의 부여로트번호 칸. 로트 번호를 적기만 한다 - 자재 투입이 아니다.
 *          별첨(F706-DX2401-03-01 20X PBS 제조)의 시약은 원액을 만들 때 이미 재고에서
 *          빠졌다 (원액 로트의 원료 줄 · 0119). 이 공정 기록에 투입으로 다시 적으면
 *          재고가 두 번 빠지고 구성표 밖 투입이 배치에 붙는다.
 *   date   날짜 칸 (별첨 머리의 제조일자). 값은 YYYY-MM-DD
 */
export type FieldKind = 'choice' | 'time' | 'number' | 'text' | 'equip' | 'lot' | 'lotno' | 'date' | 'signer' | 'fill';
/** why: 서명 칸을 고친 사유 (0140). 보통 칸은 없다 */
export interface Entry {
  value: string; by: string; at: string; why?: string | null;
  /** 관리자 정정 (0155). 칸 값은 이것이 이기되, 그 줄의 작업자 · 일자는 바꾸지 않는다 */
  forced?: boolean;
}
export interface FormRow { h: number; cells: FormCell[] }
export interface FormTable { x: number; y: number; w: number; cols: number[]; rows: FormRow[] }
export interface FormText { t: string; x0: number; x1: number; y: number; s: number; b: boolean; color: string | null }
export interface FormPage { texts: FormText[]; tables: FormTable[] }
export interface BrForm { page: { w: number; h: number }; pages: FormPage[]; source?: string }

export interface FillIssue {
  item_code: string; item_name: string; lot_no: string; qty: string; usage_uom: string;
  amend_reason: string | null;
}
/** 그 기록의 투입에서 원 로트로 되돌린 양 (반납 · return_material_issue) */
export interface FillReturn {
  item_code: string; item_name: string; lot_no: string; qty: string; usage_uom: string;
}

/*
 * 반납한 양을 투입에서 뺀다 (사용자 2026-11-20 «자동으로 빼기»). 잘못 넣은 투입은 지우지
 * 못하고 반납으로 무르므로(0041), 빼지 않으면 기록서 결과 칸이 무른 양까지 더해 적었다
 * (B261104-01 염화나트륨 292.2 + 293 → 585.2 g, 292.2 g 반납).
 * 같은 품목 · 로트의 투입 줄에서 빼고, 반납한 양과 같은 줄을 먼저 비운다 - 한 줄을 통째로
 * 무른 경우다. 다 빠진 줄은 기록서에 오르지 않는다.
 */
export function netIssues(list: FillIssue[], returns: FillReturn[]): FillIssue[] {
  const out = list.map((x) => ({ ...x }));
  for (const r of returns) {
    let left = Number(r.qty);
    if (!Number.isFinite(left) || left <= 0) continue;
    const same = out.filter((x) => x.item_code === r.item_code && x.lot_no === r.lot_no);
    same.sort((a, b) => Number(Number(b.qty) === left) - Number(Number(a.qty) === left));
    for (const x of same) {
      if (left <= 0) break;
      const n = Number(x.qty);
      if (!Number.isFinite(n) || n <= 0) continue;
      const take = Math.min(n, left);
      x.qty = String(+(n - take).toFixed(6));
      left = +(left - take).toFixed(6);
    }
  }
  return out.filter((x) => !(Number(x.qty) <= 0));
}
/*
 * 날짜가 적힌 시각 칸(«12/02 15:37~12/03 09:42»)에서 그 줄이 끝난 날 (사용자 2026-12-03 «12월 3일날 세척이 끝난
 * O/N 공정인데 12월 3일로 입력이 되어야»). 종료가 아직 없으면 시작한 날. 해는 작업일의 해이고, 끝이 시작보다 앞선
 * 달 · 날이면 다음 해다 (DB br_time_hours 와 같은 셈). 날짜가 없는 칸이면 null.
 */
function timeDays(value: string, workDate: string): { start: string | null; end: string | null } {
  const none = { start: null, end: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) return none;
  const [a = '', b = ''] = value.replace(/^.*\|/, '').split('~');
  const md = (p: string) => {
    const m = p.trim().match(/^(\d{1,2})\/(\d{1,2})\s+\d{1,2}:\d{2}$/);
    return m && +m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= 31 ? { m: +m[1], d: +m[2] } : null;
  };
  const s = md(a);
  const e = md(b);
  const y = +workDate.slice(0, 4);
  const iso = (x: { m: number; d: number }, yy: number) =>
    `${yy}-${String(x.m).padStart(2, '0')}-${String(x.d).padStart(2, '0')}`;
  return {
    start: s ? iso(s, y) : null,
    end: e ? iso(e, y + (s && e.m * 100 + e.d < s.m * 100 + s.d ? 1 : 0)) : null,
  };
}
export function timeRowDay(value: string, workDate: string): string | null {
  const t = timeDays(value, workDate);
  return t.end ?? t.start;
}

/* 기록서 줄 키 «쪽:표:줄» 의 차례 (위에서 아래로) */
function rowBefore(a: string, b: string): boolean {
  const x = a.split(':').map(Number);
  const y = b.split(':').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
}

export interface FillData {
  batchNo: string;
  /** 작업지시번호 (개정안 양식 머리표, 0137). 없으면 채우지 않는다 */
  woNo?: string | null;
  productLotNo: string | null;
  productModel: string | null;
  rawItemCode: string;
  rawLotNo: string;
  sheets: number;
  loadUnit: string | null;
  worker: string;
  workDate: string;
  issues: FillIssue[];
  /** 그 기록의 반납. 투입에서 빼고 특이사항에 적는다. 없으면 빼지 않는다 */
  returns?: FillReturn[];
  /** 로트 없이 쓰는 소모품 품목 코드 (0129). 그 줄의 부여로트번호는 공란이다 */
  noLotCodes: string[];
  equipment: string | null;
  /** 둘째부터의 설비 코드 (0133). 첫 설비와 함께 기기번호 칸의 □ 를 ■ 로 한다 */
  extraEquipment?: string[] | null;
  /** 특이사항에 적을 줄 (시각 · 설비 · 순환자 · 사유 …) */
  notes: string[];
  /** 현장에서 적은 칸 (0132). 칸 자리 → 값 · 적은 사람 · 날짜(YYYY-MM-DD) */
  entries?: Record<string, Entry>;
  /**
   * 별첨 양식 (한 공정에 양식이 둘 이상일 때 본 기록서 뒤의 것 · 2026-11-12).
   * 부여로트번호 칸은 투입(lot)이 아니라 적는 칸(lotno)이 된다. 부르는 쪽은 투입 ·
   * 특이사항 줄을 비워 넘긴다 - 그 기록의 투입과 시스템 기록은 본 기록서에 한 번만 찍힌다.
   */
  appendix?: boolean;
  /** 이 기록에 투입된 원액 로트번호. 본 기록서 «관리번호 부여» 칸의 처음 값 */
  solutionLots?: string[];
  /** 별첨이 따르는 원액 로트. 머리 · 서명의 처음 값이 된다 (원료는 issues 로 온다) */
  solution?: SolutionFill | null;
  /** 그 배치의 제품 로트 (제조번호 순). 재단 줄 «제조번호 · 모델명 · 수량» 의 처음 값 */
  cutLots?: CutLot[];
}
export interface CutLot { lot_no: string; code: string; qty: number }

const norm = (s: string | undefined) => (s ?? '').replace(/\s+/g, '');
/* 자재 이름과 세부공정 관리항목을 맞댈 때: 띄어쓰기 · 붙임표 · 괄호 · % · 점을 뺀다
   ("6N-수산화나트륨 수용액" = "6N 수산화나트륨 수용액", "에탄올 99.5%" = "에탄올(99.5%)") */
const key = (s: string | undefined) => (s ?? '').replace(/[\s\-()%.·,]/g, '').toLowerCase();
const sameThing = (a: string | undefined, b: string | undefined) => {
  const A = key(a), B = key(b);
  return A.length >= 2 && B.length >= 2 && (A.includes(B) || B.includes(A));
};

/* 머리 줄의 낱말 → 그 열이 무엇인가 */
const ROLE: Record<string, string> = {
  제품명: 'product', 배치번호: 'batch', 로트번호: 'plot', 모델명: 'model',
  확인자: 'checker', 확인일자: 'checkdate',
  사용설비: 'equip', 기기번호: 'equipno', 검교정일자확인: 'calib',
  사용전기기확인: 'precheck', 확인결과: 'precheck_result',
  투입자재: 'mat', 자재명: 'matname', 자재규격: 'matcode', 부여로트번호: 'matlot',
  '작업(검사)자': 'worker', '작업(검사자)': 'worker', 일자: 'date',
  세부공정: 'step', 관리항목: 'stepitem', 허용범위: 'range', 결과: 'result',
  공정검사: 'inspect', 제조번호: 'cutlot', 수량: 'qty',
  /* 별첨 머리 (F706-DX2401-03-01 20X PBS 제조 · 2026-11-12). 다른 양식에는 이 낱말 칸이 없다 */
  제조용액명: 'solname', 관리번호: 'mgmtno', 제조일자: 'madeon',
  /* 개정안 양식 (Rev.01 · 2026-11-19): 머리표의 작업지시번호, 검교정 칸 이름, 포장 · 멸균의 제조번호(로트번호) */
  작업지시번호: 'wo', 검교정유효확인: 'calib', '제조번호(로트번호)': 'plot',
  /* 확정본 양식 (Rev.01 · 2026-12-07): 07 이물질 쪽의 재단 줄 «NO | 제조번호 | 모델명 | 합격 수량» */
  합격수량: 'qty',
};

/*
 * grid: 머리 줄 없이 제목 한 줄로 시작하는 표 (F706-DX2401-07 3쪽 «두께 및 모델명 체크 후, 수량 작성»).
 * 가로가 두께, 세로가 크기이고 칸은 «□ 모델명» · 수량이 짝으로 선다. 앞 표의 열 뜻을 물려받지 않는다.
 */
/*
 * meas: 치수 측정표 (확정본 F706-DX2401-07 · 2026-12-07). «NO. | #1 | #2 …» 줄 아래의 빈 칸이 측정값이다.
 * 위 표의 열 뜻(작업자 · 일자)을 물려받지 않는다. 쪽 머리의 «제조번호 | GM- | 모델명 | PD | 합격수량 | ea»
 * 처럼 이름과 적는 칸이 짝으로 선 줄도 이 구역의 칸이다 - 재단 줄(cut)이 아니다.
 */
type Section = 'head' | 'equip' | 'mat' | 'step' | 'cut' | 'grid' | 'meas' | null;

const fmtQty = (q: string) => {
  const n = Number(q);
  return Number.isFinite(n) ? String(n) : q;
};

/*
 * 줄의 기준 칸에서 단위를 읽는다. «5.6 L» · «1~30 장» · «292 ~293 g» · «2~8 ℃» 처럼
 * 수 뒤에 단위 하나로 끝나는 글만 본다. 단위가 서로 다른 칸이 둘 이상이면 모른다고 한다.
 */
const UNIT_TAIL = /\d\s*(mTorr|Torr|mL|ml|L|kg|mg|g|℃|°C|%|장|개|EA|ea|min|분|시간|rpm|RPM|mm|cm|MPa|kPa|bar|psi|Pa)\s*$/;
function rowUnit(texts: string[]): string | null {
  const units = new Set<string>();
  for (const raw of texts) {
    for (const line of raw.split('\n')) {
      const m = line.trim().match(UNIT_TAIL);
      if (m) units.add(m[1]);
    }
  }
  return units.size === 1 ? [...units][0] : null;
}

/** 양식 한 벌을 채운 사본. 원본은 건드리지 않는다 */
export function fillForm(form: BrForm, given: FillData): {
  pages: FormPage[]; placed: Set<number>; lost: string[]; changes: SignChange[];
  /** 재단 줄 칸 (0159) */
  cut: CutRowCell[];
  /** 세부공정 줄의 관리항목과 결과 칸 (기록서대로 투입 · writtenQty) */
  steps: StepCell[];
} {
  /* 반납한 양을 뺀 투입 (netIssues). 아래의 투입은 모두 이것이다 */
  const d: FillData = given.returns?.length
    ? { ...given, issues: netIssues(given.issues, given.returns) } : given;
  const placed = new Set<number>();
  const pages: FormPage[] = JSON.parse(JSON.stringify(form.pages));
  let rawName: string | null = null;
  let noteCell: FormCell | null = null;
  /* 투입한 자재가 양식의 어느 자재 줄에 붙었는가 (그 줄의 자재명) */
  const matOf = new Map<number, string>();
  /* 세부공정 줄 - 투입량은 부여로트번호가 아니라 여기 결과 칸에 적는다 */
  const stepRows: {
    item: string; result: FormCell; sz: number; id: string; row: string;
    /** 그 줄의 허용범위 글 · 세부공정 (기준 생산량을 셈할 때) */
    range: string; group: string;
    /** 같은 줄에 인쇄된 허용오차 («1L 기준 허용오차 ± 0.2 g» · 확정본 별첨) */
    tol?: number;
    /** 같은 줄의 제조배수 칸 («제조배수 X ___» · 확정본 별첨) */
    mul?: FormCell;
  }[] = [];

  /*
   * 열이 무엇인지는 머리 줄의 **가로 자리(pt)**로 기억한다. 다음 쪽의 표가 머리
   * 줄 없이 이어지면(F706-01 의 2쪽처럼) 앞 표의 머리 줄을 그대로 쓴다 - 종이
   * 위에서 같은 세로줄이기 때문이다. 열 번호로 기억하면 이어지는 표의 칸
   * 나눔이 달라질 때 엉뚱한 칸을 짚는다.
   */
  let roles: { x0: number; x1: number; role: string }[] = [];
  /* 머리 줄의 그 밖의 이름 칸 (두께(2-Point) · 가로 X 세로) - 그 아래 측정 칸의 이름 */
  let colNames: { x0: number; x1: number; t: string }[] = [];
  let section: Section = null;
  /* 가장 나중 세부공정 머리 줄의 열 뜻 (머리 줄 없이 이어지는 쪽이 돌아갈 자리) */
  let lastStep: { roles: typeof roles; colNames: typeof colNames } | null = null;
  /* 세부공정 칸은 여러 줄에 걸친다 - 그 아래 줄은 위 줄의 세부공정을 이어받는다 */
  let stepGroup = '';
  let equipName = '';
  /* 사람이 적을 수 있는 칸 후보와 서명(작업자 · 일자) 칸. 칸 판정은 시스템 채움이 끝난 뒤에 한다 */
  const cand: {
    cell: FormCell; id: string; role?: string; section: Section; lb: string; row: string; left?: string;
    /** 같은 줄 칸들의 인쇄 글 (빈 수치 칸의 단위를 기준 칸에서 읽는다) */
    sibs: string[];
    /** 그 줄 양식 글자 크기. 빈 칸에 적은 값도 이 크기로 쓴다 */
    sz: number;
  }[] = [];
  const signs: {
    rows: string[]; cell: FormCell; role: 'worker' | 'date'; sz: number; id: string; lb: string;
    /** 확인자 · 확인일자 열 */
    check?: boolean;
  }[] = [];
  /* 자재를 채운 줄 (그 줄의 작업자 칸은 투입한 작업자로) */
  const matRow = new Set<string>();
  /*
   * 시스템이 결과를 채운 줄 (원재료 장입 수 · 투입량 · 고른 양). 그 줄의 작업(검사)자 · 일자도
   * 투입자재 줄처럼 기록한 작업자 · 작업일로 채우고 고칠 수 있게 연다 (사용자 2026-11-20
   * «여기 칸도 입력 활성화가 되어야 할거 같고..오른쪽 작업자 일자»). 전에는 빈 채로 막혀 있었다.
   */
  const resultRow = new Set<string>();
  const entries = d.entries ?? {};
  /* 사람이 적은 칸이 있는 줄 → 그 줄의 서명 칸에 들어갈 적은 사람 · 날짜 */
  const enteredRow = new Map<string, Entry>();
  /* 관리자 정정(forced · 0155)은 그 줄의 작업자 · 일자를 바꾸지 않는다 - 정정한 사람이 작업자로 찍히면 안 된다 */
  const rowEntered = (row: string, e: Entry) => { if (!e.forced) enteredRow.set(row, e); };
  /* 날짜가 적힌 시각 칸이 있는 줄 → 그 줄이 끝난 날 (timeRowDay). 서명 칸의 일자가 이것을 먼저 쓴다 */
  const rowDay = new Map<string, string>();
  /* 그 가운데 종료까지 적힌 줄 → 끝난 날. 아래 줄들의 일자가 이 날까지 따라올 수 있다 */
  const rowEnd = new Map<string, string>();
  /* 시스템 값을 사람이 고친 칸 (서명 · 결과). 칸에는 고친 값만 보이고 내역은 여기로 */
  const changes: SignChange[] = [];
  const flatLabel = (s?: string) => (s ?? '').replace(/\s*\n\s*/g, ' ').trim();
  /*
   * «수량 합계» 칸은 적는 칸이 아니다 (사용자 2026-11-20). 위 줄들의 같은 세로줄 수량을 더해
   * 시스템이 적는다. 칸을 다 채운 뒤(적은 값까지 놓인 뒤)에 더한다.
   */
  const sums: { cell: FormCell; from: FormCell[]; sz: number }[] = [];
  /* 가장 나중 grid 표의 제목 - 그 아래 «확인자 | 빈칸» 줄의 칸 이름 */
  let gridTitle = '';

  /*
   * 시스템이 셈한 결과 칸 - 원재료 장입 수, 투입한 자재의 양 (사용자 2026-11-20 «내가 수정해서
   * 넣었더니 계속 자동으로 셈이 되는데.. 이것도 수정 가능하도록»). 같은 자재를 두 번 넣으면
   * 둘을 더해 적는다 (B261104-01 염화나트륨 292.2 + 293 = 585.2 g). 종이와 다르면 사람이
   * 덮어쓴다. 덮어쓴 값은 그 칸 자리로 br_entry 에 있고, 비우면 시스템 셈으로 돌아간다.
   * 투입 기록(재고 차감) 자체는 바뀌지 않는다 - 그것은 투입 수량 정정(0041)이 고친다.
   */
  const sysResult = (cell: FormCell, id: string, qty: string, uom: string, sz: number, lb: string, row: string) => {
    resultRow.add(row);
    const sys = `${qty} ${uom}`.trim();
    const own = entries[id];
    const val = own && own.value !== '' ? own.value : '';
    Object.assign(cell, {
      t: val ? `${val} ${uom}`.trim() : sys, f: true, a: 'c' as const, b: false, s: sz,
      id, k: 'number' as const, u: uom || undefined, sv: sys, lb, v: val || undefined, ur: true,
    });
    if (own && val && val !== qty) {
      changes.push({
        label: lb, kind: 'result', from: sys, to: `${val} ${uom}`.trim(),
        by: own.by, at: own.at, why: own.why ?? null,
      });
    }
  };

  pages.forEach((page, pi) => {
    page.tables.forEach((tb, ti) => {
      const edge = [tb.x];
      for (const w of tb.cols) edge.push(edge[edge.length - 1] + w);
      const x0Of = (c: FormCell) => edge[c.c];
      const x1Of = (c: FormCell) => edge[Math.min(edge.length - 1, c.c + (c.cs ?? 1))];
      const roleOf = (c: FormCell) =>
        roles.find((r) => x0Of(c) >= r.x0 - 1.5 && x0Of(c) < r.x1 - 1.5)?.role;
      const rowKey = (ri: number) => `${pi}:${ti}:${ri}`;

      /* 제목 한 줄로 시작하고 머리 줄이 없는 표 - grid (Section 설명). 표가 끝나면 앞 열 뜻으로 돌아간다 */
      const r0 = tb.rows[0]?.cells ?? [];
      const grid = r0.length === 1 && (r0[0].cs ?? 1) === tb.cols.length && !!norm(r0[0].t)
        && !tb.rows.some((r) => r.cells.filter((c) => ROLE[norm(c.t)]).length >= 2);
      const kept = { roles, section };
      /* 두께 머리 칸 («□ 0.5-1» · 두 칸 너비) - 아래 칸의 이름에 쓴다 */
      const gridCols: { x0: number; x1: number; t: string }[] = [];
      if (grid) { roles = []; section = 'grid'; gridTitle = flatLabel(r0[0].t); }
      /*
       * 머리 줄 없이 쪽이 바뀐 표가 재단 줄 · 치수 표 뒤에 오면 (확정본 07 마지막 쪽 «완제품 검사 시료 채취»)
       * 그 위의 세부공정 머리 줄 뜻으로 돌아간다. 재단 줄 열 뜻을 물려받으면 서명 칸이 수량 칸이 된다.
       */
      if (ti === 0 && (section === 'cut' || section === 'meas') && lastStep
        && !(tb.rows[0]?.cells ?? []).some((c) => ROLE[norm(c.t)])) {
        roles = lastStep.roles; colNames = lastStep.colNames; section = 'step';
      }
      /* 표 가운데서 시작하는 형명표 (확정본 07 «두께 체크 | □ 0.5-1 …») - 표가 끝나면 앞 뜻으로 돌아간다 */
      let midGrid = false;

      tb.rows.forEach((row, ri) => {
        if (!grid && !midGrid && row.cells.some((c) => norm(c.t).startsWith('□0.5-1'))) {
          midGrid = true;
          roles = []; colNames = []; section = 'grid';
          gridTitle = flatLabel(stepGroup) || '형명표';
        }
        if (grid || midGrid) {
          if (grid && ri === 0) return;
          for (const c of row.cells) {
            if ((c.cs ?? 1) >= 2 && (c.t ?? '').includes('□')) {
              gridCols.push({ x0: x0Of(c), x1: x1Of(c), t: (c.t ?? '').replace('□', '').replace(/\s+/g, ' ').trim() });
            }
          }
        }

        /*
         * 이름 | 빈칸 | 이름 | 빈칸 이 한 줄에 선 줄 (F706-DX2401-07 3쪽 끝 «확인자 | | 확인일자 | »).
         * 머리 줄이 아니라 이름 바로 옆 칸에 적는다 (사용자 2026-11-20 «확인자 확인일자 활성 안되어있다»).
         */
        const inRow = [...row.cells].sort((a, b) => a.c - b.c);
        const named = inRow.filter((c) => ROLE[norm(c.t)]);
        const nextOf = (c: FormCell) => inRow[inRow.indexOf(c) + 1];
        if (named.length && named.every((c) => nextOf(c) && !norm(nextOf(c).t))) {
          const rsz = Math.max(0, ...named.map((c) => c.s ?? 10)) || 10;
          for (const c of named) {
            const role = ROLE[norm(c.t)];
            const signRole = role === 'worker' || role === 'checker' ? 'worker' as const
              : role === 'date' || role === 'checkdate' ? 'date' as const : null;
            const n = nextOf(c);
            if (!signRole) continue;
            signs.push({
              rows: [rowKey(ri)], cell: n, role: signRole, sz: rsz, id: `p${pi}t${ti}r${ri}c${n.c}`,
              lb: gridTitle, check: role === 'checker' || role === 'checkdate',
            });
          }
          return;
        }

        /*
         * 치수 측정표의 머리 줄 «NO. | #1 | #2 | NO. | 가로 | 세로 …» (확정본 07). 위의 열 뜻을 모두 지우고
         * 그 아래 빈 칸은 측정값 칸이다. 이름은 이 줄의 글(#1 · 가로 …)에서 온다.
         */
        if (row.cells.filter((c) => norm(c.t) === 'NO.').length >= 2 && !row.cells.some((c) => ROLE[norm(c.t)])) {
          roles = [];
          colNames = row.cells.filter((c) => norm(c.t)).map((c) => ({ x0: x0Of(c), x1: x1Of(c), t: flatLabel(c.t) }));
          section = 'meas';
          return;
        }

        /*
         * 이름과 적는 칸이 짝으로 선 줄 «제조번호 | GM- | 모델명 | PD | 합격수량 | ea» (확정본 07 치수 쪽 머리).
         * 머리 줄이 아니다 - 이름 바로 옆 칸이 그 이름의 적는 칸이다. 재단 줄(cut)로 세지 않는다.
         */
        if (named.length >= 2 && inRow[0] && ROLE[norm(inRow[0].t)]
          && named.every((c) => nextOf(c) && norm(nextOf(c).t) && !ROLE[norm(nextOf(c).t)])) {
          const rsz = Math.max(0, ...row.cells.map((c) => c.s ?? 10)) || 10;
          const CUT_NAME: Record<string, string> = { cutlot: '제조번호', model: '모델명', qty: '합격수량' };
          for (const c of named) {
            const role = ROLE[norm(c.t)];
            if (!CUT_NAME[role]) continue;
            const n = nextOf(c);
            cand.push({
              cell: n, id: `p${pi}t${ti}r${ri}c${n.c}`, role, section: 'meas',
              lb: `${flatLabel(stepGroup) || '치수'} · ${CUT_NAME[role]}`, row: rowKey(ri),
              sibs: row.cells.filter((o) => o !== n).map((o) => o.t ?? ''), sz: rsz,
            });
          }
          section = 'meas';
          return;
        }

        const hits = row.cells.filter((c) => ROLE[norm(c.t)]);
        if (hits.length >= 2) {
          /* 새 머리 줄이 덮는 가로 자리만 바꾼다 (투입자재 줄은 사용설비 줄 아래 같은 표에 온다) */
          const fresh = hits.map((c) => ({ x0: x0Of(c), x1: x1Of(c), role: ROLE[norm(c.t)] }));
          /*
           * 같은 머리 줄의 다른 이름 칸(«두께(2-Point)» · «가로 X 세로» · «번호»)도 그 아래 열의 옛 뜻을
           * 지운다. 전에는 위 표의 작업(검사)자 · 일자 자리를 물려받아 재단 치수 칸에 작업자 · 날짜가
           * 찍혔다 (사용자 2026-11-20 «여기는 작업자 일자 쓰여질 필요 없다»).
           */
          const named = row.cells.filter((c) => norm(c.t) && !ROLE[norm(c.t)])
            .map((c) => ({ x0: x0Of(c), x1: x1Of(c), t: flatLabel(c.t) }));
          const over = (f: { x0: number; x1: number }, r: { x0: number; x1: number }) =>
            f.x0 < r.x1 - 1.5 && r.x0 < f.x1 - 1.5;
          roles = [
            ...roles.filter((r) => ![...fresh, ...named].some((f) => over(f, r))),
            ...fresh,
          ];
          colNames = [...colNames.filter((r) => ![...fresh, ...named].some((f) => over(f, r))), ...named];
          const set = new Set(hits.map((c) => ROLE[norm(c.t)]));
          section = set.has('equip') ? 'equip'
            : set.has('matname') ? 'mat'
            : set.has('cutlot') ? 'cut'
            : set.has('step') || set.has('inspect') || set.has('stepitem') ? 'step'
            : set.has('batch') || set.has('plot') || set.has('product')
              || set.has('solname') || set.has('mgmtno') ? 'head'
            : section;
          if (section === 'step') lastStep = { roles, colNames };
          return;
        }

        /* 특이사항: 그 낱말 칸 다음 칸이 적는 자리다 */
        const first = row.cells[0];
        if (first && norm(first.t) === '특이사항') {
          const next = row.cells[1];
          if (next && !norm(next.t)) {
            next.n = true; noteCell = next;
            Object.assign(next, { id: `p${pi}t${ti}r${ri}c${next.c}`, k: 'text' as const, lb: '특이사항' });
            /* 특이사항은 있을 때만 적는다 - 빈 칸으로 세지 않는다 (조건부 · 2026-11-11) */
            if (next.op === undefined) next.op = true;
          }
          return;
        }

        /* 수량 합계 줄: 이름 칸 옆 칸마다 위 줄들의 같은 세로줄을 더한다 (sums) */
        if (first && norm(first.t) === '수량합계') {
          const tsz = Math.max(0, ...row.cells.filter((c) => norm(c.t)).map((c) => c.s ?? 10)) || 10;
          for (const c of row.cells) {
            if (c === first) continue;
            const x0 = x0Of(c);
            const x1 = x1Of(c);
            const from = tb.rows.slice(0, ri)
              .flatMap((r) => r.cells.filter((o) => x0Of(o) >= x0 - 1.5 && x1Of(o) <= x1 + 1.5));
            sums.push({ cell: c, from, sz: tsz });
          }
          return;
        }

        const by = (role: string) => row.cells.find((c) => roleOf(c) === role);
        /* 채운 글자는 그 줄 양식 글자와 같은 크기로 - 작게 들어가면 덧붙인 것처럼 보인다 */
        const sz = Math.max(0, ...row.cells.filter((c) => norm(c.t) && !c.f).map((c) => c.s ?? 10)) || 10;

        /* 사람이 적을 칸 후보와 서명 칸 - 모든 구역 */
        if (by('equip')?.t) equipName = by('equip')!.t!;
        /* «□ ___ Page 계속 (…)» 줄은 세부공정 이름이 아니라 적는 칸이다 (확정본 07 · 2026-12-07) */
        if (by('step')?.t && !/^□/.test(by('step')!.t!.trim())) stepGroup = by('step')!.t!;
        /* 공정검사 줄은 첫 칸(이물질 · pH)이 검사 이름이다 */
        if (by('inspect')?.t) stepGroup = `공정검사 · ${by('inspect')!.t!}`;
        const flat = (s?: string) => (s ?? '').replace(/\s*\n\s*/g, ' ').trim();
        const label = section === 'equip'
          ? [equipName, by('precheck')?.t].map(flat).filter(Boolean).join(' · ')
          : [stepGroup || flat(first?.t), by('stepitem')?.t, by('range')?.t].map(flat).filter(Boolean).join(' · ');
        const sorted = [...row.cells].sort((a, b) => a.c - b.c);
        for (const c of row.cells) {
          /* grid 의 첫 세로줄은 크기 이름 (1X1 · 가로X세로) - 적는 칸이 아니다 */
          if (section === 'grid' && c.c === 0) continue;
          const role = roleOf(c);
          /* 서명 칸: 작업(검사)자 · 일자, 확인자 · 확인일자 (확인 칸 · 사용자 2026-11-20) */
          const signRole = role === 'worker' || role === 'checker' ? 'worker' as const
            : role === 'date' || role === 'checkdate' ? 'date' as const : null;
          if (signRole) {
            if (!norm(c.t)) {
              const span: string[] = [];
              for (let k = ri; k < ri + (c.rs ?? 1); k++) span.push(rowKey(k));
              signs.push({
                rows: span, cell: c, role: signRole, sz, id: `p${pi}t${ti}r${ri}c${c.c}`, lb: label,
                check: role === 'checker' || role === 'checkdate',
              });
            }
            continue;
          }
          const left = sorted[sorted.indexOf(c) - 1]?.t?.trim();
          const CUT_COL: Record<string, string> = { cutlot: '제조번호', model: '모델명', qty: '수량' };
          const HEAD_COL: Record<string, string> = { mgmtno: '관리번호', madeon: '제조일자' };
          const lb = section === 'grid'
            ? [flat(first?.t) || '두께', gridCols.find((g) => x0Of(c) >= g.x0 - 1.5 && x0Of(c) < g.x1 - 1.5)?.t]
              .filter(Boolean).join(' · ')
            : role === 'calib' ? [flat(equipName), '검교정일자 확인'].filter(Boolean).join(' · ')
            : section === 'cut' ? `${ri}줄 · ${CUT_COL[role ?? '']
              ?? colNames.find((h) => x0Of(c) >= h.x0 - 1.5 && x0Of(c) < h.x1 - 1.5)?.t ?? '측정'}`
            /* 치수 측정값: 왼쪽 NO 칸의 번호와 열 이름 (#1 · 가로 …) */
            : section === 'meas' ? ['치수', ((n) => (n ? `${n}번` : null))(sorted.slice(0, sorted.indexOf(c)).reverse()
              .find((o) => /^\d+$/.test(norm(o.t)))?.t?.trim()),
              colNames.find((h) => x0Of(c) >= h.x0 - 1.5 && x0Of(c) < h.x1 - 1.5)?.t].filter(Boolean).join(' · ')
            : section === 'head' && role && HEAD_COL[role]
              ? [flat(by('solname')?.t), HEAD_COL[role]].filter(Boolean).join(' · ')
            : label;
          cand.push({
            cell: c, id: `p${pi}t${ti}r${ri}c${c.c}`, role, section, lb, row: rowKey(ri), left,
            sibs: row.cells.filter((o) => o !== c).map((o) => o.t ?? ''),
            sz,
          });
        }

        if (section === 'head') {
          const batch = by('batch');
          if (batch && (!norm(batch.t) || norm(batch.t) === 'B')) {
            Object.assign(batch, { t: d.batchNo, f: true, a: 'c' as const, b: false, s: sz });
          }
          /* 개정안 머리표의 작업지시번호 (인쇄된 앞머리 «WO-» 만 있는 칸) */
          const wo = by('wo');
          if (wo && d.woNo && (!norm(wo.t) || norm(wo.t) === 'WO-')) {
            Object.assign(wo, { t: d.woNo, f: true, a: 'c' as const, b: false, s: sz });
          }
          const plot = by('plot');
          if (plot && !norm(plot.t) && d.productLotNo) Object.assign(plot, { t: d.productLotNo, f: true, a: 'c' as const, s: sz });
          /* 개정안 포장 · 멸균 머리표: «GM- (배치번호 B    )» 가 인쇄된 칸에 제조번호와 배치번호를 넣는다 */
          if (plot && /^GM-/.test(norm(plot.t)) && /배치번호/.test(plot.t ?? '')) {
            Object.assign(plot, { t: `${d.productLotNo ?? 'GM-'}
(배치번호 ${d.batchNo})`, f: true, a: 'c' as const, s: sz });
          }
          const model = by('model');
          /* 확정본 포장 · 멸균 머리표는 모델명 칸에 앞머리 «PD» 가 인쇄돼 있다 */
          if (model && (!norm(model.t) || norm(model.t) === 'PD') && d.productModel) Object.assign(model, { t: d.productModel, f: true, a: 'c' as const, s: sz });
        }

        /*
         * 기기번호 칸 (0133 · 기록서 중심 화면 2026-11-11).
         * 쓴 설비가 여럿이면 그 칸의 □ 를 모두 ■ 로 한다. 칸을 누르면 설비를 고르는
         * 창이 뜨도록 칸 자리(id)와 보기(o = 인쇄된 기기번호)를 붙인다.
         */
        if (section === 'equip') {
          const no = by('equipno');
          const t0 = no?.t ?? '';
          /*
           * 인쇄된 기기번호. 고르는 칸(□ M-012 □ M-013)과 박힌 칸(M-008) 둘 다 칸이 된다.
           * 고르는 칸은 쓴 설비의 □ 를 ■ 로, 박힌 칸은 쓴 설비 번호를 파랗게 한다.
           */
          const codes = t0.match(/[A-Z]{1,3}-\d{2,4}[A-Z]?/g) ?? [];
          if (no && codes.length) {
            /*
             * 원액 로트의 PBS 기록서(별첨이 원액을 따를 때 포함)는 공정 기록이 없다 - 고른 설비 코드를
             * 그 칸에 적은 값으로 읽는다 (사용자 2026-12-15 «기기번호 노란칸 클릭이 안돼»).
             */
            const used = d.solution
              ? (entries[`p${pi}t${ti}r${ri}c${no.c}`]?.value ?? '').split(/\s*·\s*/).filter(Boolean)
              : [d.equipment, ...(d.extraEquipment ?? [])].filter(Boolean) as string[];
            const hit = codes.filter((c) => used.includes(c));
            if (t0.includes('□')) {
              /* 기기번호는 영문 · 숫자 · 붙임표뿐이라 (위 match) 정규식에 그대로 넣는다 */
              for (const h of hit) {
                no.t = no.t!.replace(new RegExp(`□(\\s*)${h}(?=\\s|$)`), `■$1${h}`);
              }
              if (hit.length) no.tk = hit.map((h) => `■ ${h}`);
            } else if (hit.length) {
              no.tk = hit;
            }
            Object.assign(no, {
              id: `p${pi}t${ti}r${ri}c${no.c}`, k: 'equip' as const, o: codes,
              lb: flat(equipName) || '사용설비', v: hit.length ? hit.join(' · ') : undefined,
            });
          }
        }

        if (section === 'mat') {
          const name = by('matname')?.t ?? '';
          /*
           * 자재규격 칸의 품목 코드. 코드 뒤에 덧말이 붙은 양식이 있다 (DX2402 «RM-016 (월령
           * 12개월 이내)»). 코드 모양이 없는 글(«PM-[    ]» · «위탁 멸균처»)이나 자재명 «-»
           * 줄은 재고 자재가 아니다 - 로트를 고르는 칸으로 두지 않는다 (2026-11-12 제안 ·
           * 2026-11-20 반영).
           */
          const spec = by('matcode')?.t ?? '';
          const itemCode = spec.match(/[A-Z]{2,3}-\d{3}/)?.[0];
          const code = itemCode ?? norm(spec);
          const notItem = (!itemCode && !!norm(spec)) || norm(name) === '-';
          const lotCell = by('matlot');
          /* 개정안 08 파우치 라벨: 칸에 «로트 ____ (라벨인쇄기록지 … □)» 가 인쇄돼 있다 - 밑줄 자리에 적는다 */
          const BLANK_LOT = /로트\s*_{3,}/;
          const printedBlank = !!lotCell && BLANK_LOT.test(lotCell.t ?? '');
          if (lotCell && (!norm(lotCell.t) || printedBlank) && (name || code) && !notItem) {
            let text: string | null = null;
            if (code === d.rawItemCode) {
              text = d.rawLotNo;
              rawName = name;
            } else if (!(code && d.noLotCodes.includes(code))) {
              /*
               * 별첨의 «투입» 은 그 원액 로트를 만들 때 차감한 원료다 (부르는 쪽이 넘긴다 · 원액
               * 제조 기록 0119). 본 기록서의 투입이 아니다. 없으면 빈 칸 그대로다.
               */
              const hit = d.issues
                .map((x, k) => ({ x, k }))
                .filter(({ x }) => code
                  ? x.item_code === code
                  : !!norm(name) && (norm(x.item_name).includes(norm(name)) || norm(name).includes(norm(x.item_name))));
              if (hit.length) {
                /* 부여로트번호 칸에는 로트만 (사용자 2026-11-10). 양은 세부공정 결과로 간다 */
                text = [...new Set(hit.map(({ x }) => x.lot_no))].join('\n');
                hit.forEach(({ k }) => { placed.add(k); matOf.set(k, name); });
              }
            }
            if (text && printedBlank) {
              const lots = text.split('\n').join(', ');
              Object.assign(lotCell, { t: (lotCell.t ?? '').replace(BLANK_LOT, `로트 ${lots}`), tk: [lots] });
              matRow.add(rowKey(ri));
            } else if (text) {
              Object.assign(lotCell, { t: text, f: true, a: 'c' as const, b: false, s: sz });
              matRow.add(rowKey(ri));
            }
            /*
             * 원재료(지시서가 정함)와 로트 없는 소모품을 뺀 자재 줄은 칸을 눌러 투입을
             * 적는다 (기록서 중심 화면 2026-11-11). 값은 투입 기록에서 온다.
             */
            if (code !== d.rawItemCode && !(code && d.noLotCodes.includes(code))) {
              const id = `p${pi}t${ti}r${ri}c${lotCell.c}`;
              if (d.appendix) {
                /*
                 * 별첨: 로트 번호를 적기만 한다 (FieldKind lotno 의 설명). 따르는 원액 로트의
                 * 원료 로트가 처음 값이고 (sv), 적은 값이 이긴다.
                 */
                Object.assign(lotCell, {
                  id, k: 'lotno' as const, ic: code || undefined, lb: flat(name) || code || '자재',
                  sv: text ?? undefined,
                });
                const e = entries[id];
                if (e && e.value !== '') {
                  Object.assign(lotCell, { v: e.value, t: e.value, f: true, a: 'c' as const, b: false, s: sz });
                  rowEntered(rowKey(ri), e);
                }
              } else {
                /*
                 * «-» 사용 안 함 (사용자 2026-11-20 «파우치 라벨이랑 인디케이터는 사용 안할수도있어서
                 * - 체크 가능하도록»). 투입이 없을 때만 칸에 «-» 를 찍는다. 투입이 있으면 투입이 이긴다.
                 */
                const e = entries[id];
                const none = !text && e?.value === '-';
                Object.assign(lotCell, {
                  id, k: 'lot' as const,
                  ic: code || undefined, lb: flat(name) || code || '자재',
                  v: text || (none ? '-' : undefined),
                });
                if (none && e) {
                  Object.assign(lotCell, { t: '-', f: true, a: 'c' as const, b: false, s: sz });
                  rowEntered(rowKey(ri), e);
                }
              }
            }
          }
        }

        if (section === 'step') {
          const item = by('stepitem');
          /*
           * 결과 칸. 확정본 별첨은 결과 머리 아래에 «제조배수 X ___» 칸이 먼저 선다 (여러 줄에 걸친 칸) -
           * 그 줄의 양을 적는 칸은 그 오른쪽 칸이다.
           */
          const results = row.cells.filter((c) => roleOf(c) === 'result');
          const mulCell = results.find((c) => /^제조배수/.test(norm(c.t)));
          const result = results.find((c) => c !== mulCell);
          /*
           * 원재료 투입량: 관리항목이 원재료 이름이거나 (2025.10.16 판), 세부공정이
           * "Porcine dermis 투입량" 이고 관리항목이 "수량" 이다 (2026.02.20 판).
           */
          const rawRow = !!rawName && !!item && (
            norm(item.t) === norm(rawName)
            || (norm(item.t) === '수량' && norm(stepGroup).includes(norm(rawName))));
          const resultId = result ? `p${pi}t${ti}r${ri}c${result.c}` : '';
          if (item && result && !d.appendix && norm(item.t) === '관리번호부여') {
            /*
             * 원액 관리번호 (사용자 2026-11-20 «요 칸은 내가 기입할수있게 해줘야 하는데...?? 그리고
             * PBS 제조기록서랑 연동 되어야 하는데..»). 칸에는 «L» 앞머리와 «별첨문서(…) 첨부» 가
             * 인쇄돼 있다. 첫 줄 자리에 원액 로트번호를 적고 나머지는 그대로 둔다. 처음 값은 이
             * 기록에 투입된 원액 로트, 사람이 고르거나 적은 값이 이긴다. 이 값을 별첨이 따른다.
             */
            const lines = (result.t ?? '').split('\n');
            const rest = lines.slice(1).join('\n');
            const sys = (d.solutionLots ?? []).join(', ');
            const own = entries[resultId];
            const val = own && own.value !== '' ? own.value : '';
            const shown = val || sys;
            Object.assign(result, {
              id: resultId, k: 'lotno' as const, sl: true,
              lb: flatLabel(stepGroup).replace(/\s*제조$/, '') || '관리번호',
              u: lines[0]?.trim() || undefined, sv: sys || undefined, v: val || undefined,
            });
            if (shown) {
              Object.assign(result, { t: rest ? `${shown}\n${rest}` : shown, f: true, a: 'c' as const, b: false, s: sz });
              resultRow.add(rowKey(ri));
            }
          } else if (item && result && rawRow && (!norm(result.t) || norm(result.t) === norm(d.loadUnit ?? '장'))) {
            sysResult(result, resultId, String(d.sheets), d.loadUnit ?? '장', sz,
              `${flatLabel(norm(item.t) === '수량' ? stepGroup : item.t)} · 결과`, rowKey(ri));
          } else if (item?.t && result) {
            const tolHit = row.cells.map((c) => c.t ?? '').join(' ').match(/±\s*([\d.]+)\s*(mg|g|kg)/i);
            stepRows.push({ item: item.t, result, sz, id: resultId, row: rowKey(ri),
                            range: by('range')?.t ?? '', group: stepGroup,
                            tol: tolHit ? +tolHit[1] : undefined, mul: mulCell });
          }
        }
      });
      if (grid || midGrid) { roles = kept.roles; section = kept.section; }
    });
  });

  /* -------------------------------------------------------------------------
     투입량 → 세부공정 결과 칸

     같은 자재의 관리항목 줄이 **딱 하나**일 때만 놓는다. 둘 이상이면 어느
     단계에 얼마를 넣었는지 시스템이 모르므로 특이사항에 적는다.
     결과 칸이 비어 있으면 양을 적고, "□ 1 L / □ 2 L" 같은 고르는 칸이면 같은
     양의 □ 를 ■ 로 한다. 같은 양이 없으면 (단위가 다르면) 특이사항으로.
  ------------------------------------------------------------------------- */
  const qtyNotes: string[] = [];
  const byMat = new Map<string, { name: string; qty: number; uom: string; ok: boolean }>();
  for (const [k, name] of matOf) {
    const x = d.issues[k];
    const cur = byMat.get(name) ?? { name, qty: 0, uom: x.usage_uom, ok: true };
    const n = Number(x.qty);
    if (!Number.isFinite(n) || cur.uom !== x.usage_uom) cur.ok = false;
    cur.qty += Number.isFinite(n) ? n : 0;
    byMat.set(name, cur);
  }
  for (const m of byMat.values()) {
    const amount = `${+m.qty.toFixed(6)} ${m.uom}`;
    const rows = stepRows.filter((r) => sameThing(r.item, m.name));
    let done = false;
    if (m.ok && rows.length === 1) {
      const { result, sz, id, row } = rows[0];
      /* 빈 칸이거나 단위만 인쇄된 칸 ("g") - 양을 적는다. 사람이 덮어쓸 수 있다 */
      if (!norm(result.t) || key(result.t) === key(m.uom)) {
        sysResult(result, id, String(+m.qty.toFixed(6)), m.uom, sz, `${flatLabel(m.name)} · 결과`, row);
        done = true;
      } else if (result.t?.includes('□')) {
        const opts = result.t.split('\n');
        const at = opts.findIndex((l) => key(l.replace('□', '')) === key(amount));
        if (at >= 0) {
          opts[at] = opts[at].replace('□', '■');
          Object.assign(result, { t: opts.join('\n'), tk: [opts[at].trim()] });
          resultRow.add(row);
          done = true;
        }
      }
    }
    if (!done) qtyNotes.push(`투입량 ${m.name.replace(/\s*\n\s*/g, '')} ${amount}`);
  }

  /* -------------------------------------------------------------------------
     기준 생산량 (별첨 PBS 제조기록서 · 사용자 2026-11-25)

     시약 양의 허용범위(«800 ~ 801 g»)는 같은 세부공정의 정제수 줄(«5 L»)을 기준으로 인쇄돼 있다.
     몇 L 를 만드느냐에 따라 범위가 달라지므로, 정제수 줄 결과를 기준 생산량 칸으로 삼고 g 단위
     결과 칸에 그 기준과 범위를 붙인다. 화면이 기준을 먼저 묻고 셈한 범위를 보여 준다.
  ------------------------------------------------------------------------- */
  if (d.appendix) {
    const groups = new Map<string, typeof stepRows>();
    for (const r of stepRows) groups.set(r.group, [...(groups.get(r.group) ?? []), r]);
    for (const rows of groups.values()) {
      const water = rows.find((r) => /정제수/.test(norm(r.item)) && /^[\d.]+L$/i.test(norm(r.range)));
      const base = water ? parseFloat(norm(water.range)) : NaN;
      if (!water || !(base > 0)) continue;
      water.result.bb = base;
      /*
       * 확정본 별첨 (2026-12-07 받은 F706-DX2401-03-01 Rev.01): 허용범위가 «160 g» 한 값이고 옆 칸에
       * «1L 기준 허용오차 ± 0.2 g», 결과 머리 아래에 «제조배수 X ___» 가 있다. 범위는 한 값 ± 오차로 읽고
       * (1 L 기준), 제조배수는 정제수 줄에 적은 양 ÷ 기준 L 로 시스템이 적는다 - 같은 사실을 두 번 적지 않는다.
       */
      const tol = rows.map((r) => r.tol).find((x) => x !== undefined);
      for (const r of rows) {
        if (r === water) continue;
        const m = norm(r.range).match(/^([\d.]+)~([\d.]+)(mg|g|kg)$/i);
        const one = norm(r.range).match(/^([\d.]+)(mg|g|kg)$/i);
        if (m) r.result.bs = { id: water.id, base, lo: +m[1], hi: +m[2], u: m[3] };
        else if (one && tol !== undefined) {
          r.result.bs = { id: water.id, base, lo: +(+one[1] - tol).toFixed(6), hi: +(+one[1] + tol).toFixed(6), u: one[2] };
        }
      }
      const mul = rows.map((r) => r.mul).find(Boolean);
      const wv = parseFloat(entries[water.id]?.value ?? '');
      if (mul && wv > 0) {
        const times = String(+(wv / base).toFixed(3));
        Object.assign(mul, { t: (mul.t ?? '').replace(/_{2,}/, times), tk: [times] });
      }
    }
  }

  /* -------------------------------------------------------------------------
     사람이 적는 칸 (0132 · 사용자 2026-11-10 «체크와 적어야 하는 부분들은 모두
     생산자가 체크 하거나 기록 할수 있도록»)

     시스템이 채운 칸은 빼고, 양식 글로 무엇을 적는 칸인지 가른다.
       □ 가 있다              고르기 (보기 = □ 다음 글)
       "시작 … 종료" 가 있다    시각 (날짜 칸 "/" 가 있으면 날짜도)
       제조번호 · 모델명 열     글 (GM · PD 처럼 앞머리가 인쇄됨)
       비었거나 단위만 있다     수치 (단위는 양식 그대로)
     이름표 · 허용범위 · 자재명 · 기기번호 같은 인쇄 글은 칸이 아니다.
     작업(검사)자 · 일자는 적는 칸이 아니라 적은 사람이 들어가는 자리다.
  ------------------------------------------------------------------------- */
  const LABEL_ROLES = new Set(['product', 'batch', 'plot', 'model_head', 'checker', 'checkdate', 'equip',
    'equipno', 'precheck', 'mat', 'matname', 'matcode', 'matlot', 'step', 'stepitem', 'range', 'inspect',
    'solname']);
  const UNIT = /^[A-Za-z℃°%µ²₂/.\s]{1,8}$/;
  /* 줄마다 표시 칸 (합격 · 불합격 …) - 하나만 고르는 묶음 */
  const marks = new Map<string, FormCell[]>();
  /* 재단 표의 적는 줄 차례 (양식 위에서부터). n번째 줄에 n번째 제품 로트가 들어간다 */
  const cutRows = [...new Set(cand.filter((x) => x.section === 'cut').map((x) => x.row))];
  for (const x of cand) {
    const c = x.cell;
    if (c.f || c.tk?.length || c.id) continue;
    const t = (c.t ?? '').trim();
    const cutText = (x.section === 'cut' || x.section === 'meas') && (x.role === 'cutlot' || x.role === 'model');
    /*
     * 확정본 07 치수 쪽의 빈칸 글 (사용자 2026-12-07 «지금 니가 말한곳은 다 칸이 필요해»).
     *   «치수 결과 NO. ___»   빈칸 글 칸(fill) - 밑줄 자리에 번호를 적는다
     *   «□ ___ Page 계속 (제조번호 GM ___ - ___ 모델명 PD ___ )»   보기 하나 + 빈칸 넷 - 이어지는 쪽일 때만
     * 관리항목 · 세부공정 열 자리에 인쇄돼 이름표로 건너뛰던 칸이다.
     */
    if (/^치수\s*결과\s*NO\.?\s*_{2,}\s*$/.test(t)) {
      const pg = x.id.match(/^p(\d+)/)?.[1];
      Object.assign(c, { id: x.id, k: 'fill' as const, bt: c.t, op: c.op ?? true,
        lb: `치수 결과 NO.${pg ? ` (${Number(pg) + 1}쪽)` : ''}` });
      const e = entries[x.id];
      if (e && e.value !== '') { c.v = e.value; applyEntry(c, e.value); rowEntered(x.row, e); }
      continue;
    }
    if (/^□\s*_{2,}\s*Page\s*계속/i.test(t)) {
      Object.assign(c, { id: x.id, k: 'choice' as const, op: c.op ?? true,
        o: [t.replace('□', '').replace(/\s+/g, ' ').trim()], lb: '치수 · 다음 쪽 계속' });
      const e = entries[x.id];
      if (e && e.value !== '') { c.v = e.value; applyEntry(c, e.value); rowEntered(x.row, e); }
      continue;
    }
    /*
     * 밑줄 빈칸이 인쇄된 칸은 모두 적는 칸이다 (DX2402 확정 양식 · 사용자 2026-12-08 «응 당연히»).
     *   □ 가 여럿을 함께 표시하는 글 («□ PC032004 ___ EA □ PC033004 ___ EA» · «1□ 2□ … 종료 시 ___ ℃»)
     *        → 빈칸 글 칸(fill)에 □ 까지 (bx)
     *   □ 가 없는 글 («______ 개  불출 ____ : ____» · «번호 ____») → 빈칸 글 칸(fill)
     *   □ 가 하나를 고르는 글 → 지금처럼 고르기 (보기 앞 빈칸은 pre)
     * 이름표 자리(관리항목 «병 1  PC03___  ___ g  □1 L □2 L» · 사용 전 확인 «CO₂ 봄베 번호 ____»)에 인쇄돼도 적는다.
     */
    /* 별첨 «제조배수 X ___» 는 정제수 양에서 시스템이 적는다 (위) - 적는 칸이 아니다 */
    const blanky = /_{2,}/.test(t) && x.section !== 'head' && !cutText && !/^제조배수/.test(t);
    if (blanky && multiBox(t)) {
      Object.assign(c, { id: x.id, k: 'fill' as const, bt: c.t, bx: true, lb: blankLabel(x.lb, t, !!x.role && LABEL_ROLES.has(x.role)) });
      if (c.op === undefined && blankOptional(t)) c.op = true;
      const e = entries[x.id];
      if (e && e.value !== '') { c.v = e.value; applyEntry(c, e.value); rowEntered(x.row, e); }
      continue;
    }
    if (!cutText && x.role && LABEL_ROLES.has(x.role) && !blanky) continue;
    /*
     * 머리 칸은 시스템이 채운다. 별첨 머리의 관리번호(앞머리 L 이 인쇄된 글) · 제조일자(날짜)만
     * 사람이 적는다 (2026-11-12) - 그 원액 로트를 시스템이 이 기록에서 알 수 없다.
     */
    const headField = x.section === 'head' && (x.role === 'mgmtno' || x.role === 'madeon');
    if (x.section === 'head' && !headField) continue;
    let k: FieldKind | null = null;
    /* "합격 [ ] 불합격 [ ]" 처럼 이름 칸 옆의 빈칸은 표시(✓) 하나를 고르는 칸이다 */
    /*
     * 사용설비 표의 «확인결과» 빈 칸은 확인 표시(✓) 하나다 (사용자 2026-11-20 «체크가 되게 만들어줘야해.
     * 문장을 쓸건 아니고 확인에 대한 부분이니까»). 전에는 빈 칸이라 수치 칸으로 잡혔다.
     * 누르면 바로 ✓, 다시 누르면 지워진다 (보기가 하나인 고르기 칸).
     */
    if (!t && x.role === 'precheck_result') {
      Object.assign(c, { id: x.id, k: 'choice' as const, o: ['✓'], lb: `${x.lb || '사용 전 기기 확인'} · 확인결과` });
      const e = entries[x.id];
      if (e && e.value !== '') { c.v = e.value; Object.assign(c, { t: '✓', f: true, a: 'c' as const }); rowEntered(x.row, e); }
      continue;
    }
    const MARK = /^(합격|불합격|적합|부적합|재포장)$/;
    if (!t && x.left && MARK.test(x.left)) {
      Object.assign(c, { id: x.id, k: 'choice' as const, o: ['✓'], lb: `${x.lb || '칸'} · ${x.left}` });
      const e = entries[x.id];
      if (e && e.value !== '') { c.v = e.value; Object.assign(c, { t: '✓', f: true, a: 'c' as const }); rowEntered(x.row, e); }
      marks.set(x.row, [...(marks.get(x.row) ?? []), c]);
      continue;
    }
    if (headField) k = x.role === 'madeon' ? 'date' : 'text';
    else if (t.includes('□')) k = 'choice';
    else if (/시작/.test(t) && /종료/.test(t)) k = 'time';
    else if (cutText) k = 'text';
    else if (blanky) k = 'fill';
    else if (!t || UNIT.test(t)) k = 'number';
    if (!k) continue;
    Object.assign(c, { id: x.id, k, lb: (x.section === 'grid' && k === 'number' ? `${x.lb} · 수량` : x.lb) || '칸' });
    if (blanky && (k === 'fill' || k === 'choice')) {
      c.lb = blankLabel(x.lb, t, !!x.role && LABEL_ROLES.has(x.role));
      if (k === 'fill') c.bt = c.t;
      if (c.op === undefined && blankOptional(t)) c.op = true;
    }
    /*
     * 재단 줄(제조번호 · 모델명 · 수량)은 나온 제품 로트 수만큼만 적는다 - 조건부 칸
     * (사용자 2026-11-11 «모두 채울 필요 없는 조건» 과 같은 성질). 양식에 따로 적힌 값이 이긴다.
     */
    if ((x.section === 'cut' || x.section === 'meas') && c.op === undefined) c.op = true;
    const chk = k === 'choice' ? choiceCheck(t) : null;
    if (chk) Object.assign(c, { o: chk.o, ax: chk.ax });
    else if (k === 'choice') {
      c.o = t.split('□').slice(1).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
      /* □ 가 글 끝에 붙은 칸 («라벨인쇄기록지 F706-03 첨부 □» · 확정본 07) - 앞 글이 보기 하나다 */
      if (!c.o.length) c.o = [t.replace('□', '').replace(/\s+/g, ' ').trim()].filter(Boolean);
      /* 보기 앞 글에 빈칸이 있으면 그 글도 종이에 남기고 빈칸을 적는다 (확정본 06 생산 두께 범위 · 2026-12-07) */
      const lead = (c.t ?? '').split('□')[0];
      if (c.o.length && t.indexOf('□') > 0 && /_{2,}/.test(lead)) c.pre = lead;
    }
    if (k === 'number' && t) c.u = t;
    /*
     * 단위가 인쇄되지 않은 빈 수치 칸은 같은 줄 기준 칸의 단위를 쓴다 (사용자 2026-11-20
     * «여긴 왜 입력칸에 단위 안붙지??» - 정제수 기준 «5.6 L» 옆 칸에 «5.6» 만 찍혔다).
     * 기준 칸이 단위 하나로 끝날 때만 붙인다. 모르면 붙이지 않는다.
     */
    if (k === 'number' && !t) {
      const u = rowUnit(x.sibs);
      if (u) c.u = u;
    }
    if (k === 'time' && t.includes('/')) c.dt = true;
    /* «시작 : ~ 종료 :» 는 가운데에 (사용자 2026-11-25 «이거 정렬 좀 해주고») */
    if (k === 'time') c.a = 'c';
    /*
     * 세부공정 결과 수치 칸은 단위를 오른쪽에 미리 둔다 (사용자 2026-11-25). 단위가 있는 다른 수치 칸도
     * 같다 - 단위는 오른쪽, 적은 값은 그 바로 앞 (사용자 2026-12-16 «단위가 있으면 오른쪽 정렬»).
     */
    if (k === 'number' && (x.section === 'step' || c.u)) c.ur = true;
    /*
     * 빈 칸은 양식에서 글자 크기 없이 뽑혀 기본 10 으로 그려졌다. 그 칸에 적은 값(«65 rpm»)만 옆 칸
     * («시작 ~ 종료», 양식 글 11)보다 작게 보였다 (사용자 2026-11-25 «RPM 글자크기 왜 달라?»).
     * 적는 값은 그 줄 양식 글자와 같은 크기로 쓴다.
     */
    if (!t && c.s === undefined) c.s = x.sz;
    if (k === 'text' && t) c.u = t;      // 앞머리 (GM · PD)
    /*
     * 별첨 머리의 관리번호 · 제조일자: 따르는 원액 로트의 번호 · 제조일이 처음 값이다
     * (PBS 제조기록서 연동 · 사용자 2026-11-20). 적은 값이 이긴다.
     */
    const headSys = headField && d.solution
      ? (x.role === 'madeon' ? d.solution.made_on : d.solution.lot_no) : null;
    /*
     * 미리 채우지 않는다 (사용자 2026-11-25 «이부분도 내가 써야하지않아??»). 빈 적는 칸으로 두고,
     * 편집기가 따르는 원액 로트의 번호 · 제조일을 한 번에 적는 단추로 내준다 (hint).
     */
    if (headSys) { c.hint = headSys; c.a = 'c'; }
    /*
     * 재단 줄(제조번호 · 모델명 · 수량)의 처음 값은 그 배치의 제품 로트다 (사용자 2026-11-25 «001에
     * 단일 형명으로 20개 제작 … 다른 규격이 생기면 002가 생기고 … 그 밑에 붙여줘야겠지?»). 전에는
     * 손으로 적는 칸이라 시스템의 제조번호 · 형명과 따로 놀았다. n번째 줄 = 제조번호 순 n번째 로트.
     * 적은 값이 이긴다.
     */
    const cutLot = x.section === 'cut' ? d.cutLots?.[cutRows.indexOf(x.row)] : undefined;
    const cutSys = !cutLot ? null
      : x.role === 'cutlot' ? cutLot.lot_no
      : x.role === 'model' ? cutLot.code
      : x.role === 'qty' ? String(cutLot.qty) : null;
    if (cutSys) {
      c.sv = cutSys;
      applyEntry(c, cutSys);
      matRow.add(x.row);
    }
    const e = entries[x.id];
    if (e && e.value !== '') {
      c.v = e.value;
      applyEntry(c, e.value);
      rowEntered(x.row, e);
      /* 시각 칸의 날짜는 종이 값이다 - 관리자 정정(forced)이라도 그 줄의 날로 센다 */
      const t = k === 'time' && c.dt ? timeDays(e.value, d.workDate) : null;
      const day = t ? t.end ?? t.start : null;
      if (day && day > (rowDay.get(x.row) ?? '')) rowDay.set(x.row, day);
      if (t?.end && t.end > (rowEnd.get(x.row) ?? '')) rowEnd.set(x.row, t.end);
    }
  }

  /*
   * 재단 줄의 제조번호 · 모델명 · 수량 (적은 값, 없으면 채운 값). 출고 전 형명 검토가 읽는다
   * (0159 · lib/ship-check.ts). row 는 재단 표의 적는 줄 차례(위에서부터 0).
   */
  const cut: CutRowCell[] = cand
    .filter((x) => x.section === 'cut' && (x.role === 'cutlot' || x.role === 'model' || x.role === 'qty'))
    .map((x) => ({
      row: cutRows.indexOf(x.row), role: x.role as CutRowCell['role'],
      value: (x.cell.v ?? '') || (x.cell.sv ?? ''),
    }));

  /* 수량 합계: 위 줄들의 수량 칸(적은 값 · 시스템 값)을 더한다. 더할 것이 없으면 비워 둔다 */
  for (const s of sums) {
    const nums = s.from.filter((c) => c.k === 'number' && (c.v || c.sv));
    const vals = nums.map((c) => parseFloat(c.v || c.sv || '')).filter(Number.isFinite);
    if (!vals.length) continue;
    const units = new Set(nums.map((c) => c.u ?? ''));
    const u = units.size === 1 ? [...units][0] : '';
    const total = +vals.reduce((a, b) => a + b, 0).toFixed(6);
    Object.assign(s.cell, { t: u ? `${total} ${u}` : String(total), f: true, a: 'c' as const, b: false, s: s.sz });
  }

  /*
   * 같은 줄의 표시 칸 (합격 [ ] 불합격 [ ]) 은 하나만 고른다 (사용자 2026-11-20 «둘중 하나가
   * 체크되면 다른 노란칸도 꺼져야 함»). 서로를 묶음으로 알고, 하나가 골라지면 나머지는
   * 적을 칸이 아니다 (off). 다른 칸을 고르면 현장 화면이 먼저 것을 푼다.
   */
  for (const group of marks.values()) {
    if (group.length < 2) continue;
    const picked = group.some((c) => c.v);
    for (const c of group) {
      c.grp = group.filter((o) => o !== c).map((o) => o.id!);
      if (picked && !c.v) c.off = true;
    }
  }

  /*
   * 서명 칸: 자재를 채운 줄은 투입한 작업자, 사람이 적은 줄은 적은 사람 (모두 파랗다).
   *
   * 고칠 수 있다 (0140 · 사용자 2026-11-20). 고친 값은 그 칸 자리로 br_entry 에 있고
   * 시스템 값을 덮는다. 고친 내역은 칸에 드러내지 않고 changes 로 넘긴다 - 화면이
   * «수정 사항» 안내 하나로 접어 둔다 (사용자 «이렇게까지 대놓고 표기» 하지 말 것).
   */
  for (const s of signs) {
    const e = s.rows.map((r) => enteredRow.get(r)).filter(Boolean)
      .sort((a, b) => (a!.at < b!.at ? 1 : -1))[0];
    const sys = s.rows.some((r) => matRow.has(r) || resultRow.has(r));
    const own = entries[s.id];
    /*
     * 적힌 것이 없는 줄의 서명 칸 · 확인자 칸도 눌러서 적는다 (사용자 2026-11-20 «여기도 마찬가지»).
     * 전에는 그 줄에 값이 없으면 칸이 되지 않아 «재단 · 치수» 처럼 결과가 인쇄 글인 줄은 서명을
     * 적을 수 없었다. 시스템 값이 없으면 처음 값은 비어 있다. 확인자 칸은 미리 채우지 않는다.
     */
    /*
     * 일자는 적은 날과 작업일 가운데 이른 날 (사용자 2026-11-20 «이부분 날짜 11월 5일로»). 종이를 뒤에
     * 옮겨 적으면 적은 날(11-20)이 찍혔다. 일자는 작업일보다 늦을 수 없다. 여러 날 공정을 그날그날 적었으면
     * 그 앞선 날은 그대로 남는다.
     */
    /*
     * 날짜가 적힌 시각 칸이 있는 줄은 그 줄이 끝난 날 (사용자 2026-12-03 «그 줄이 끝난 날»). 밤을 넘기는 줄
     * (정제수 세척 12/02 ~ 12/03)이나 다음 날 시작한 줄(동결 12/03 ~)이 작업일(12-02)로 찍히지 않는다.
     * 종이에 적힌 날이라 옮겨 적은 날과 섞이지 않는다.
     */
    const timed = s.rows.map((r) => rowDay.get(r) ?? '').sort().at(-1) || null;
    /*
     * 시각 칸이 없는 줄은 적은 날과, 작업일 · 앞 줄이 끝난 날 가운데 늦은 날 중 이른 날 (사용자 2026-12-03 «앞선 공정이
     * 종료까지 완전히 입력되면, 종료일을 기점으로 작업자와 일자가»). 세척이 12/03 에 끝난 뒤 적은 pH · 이물질은
     * 12-03 이고, 그 뒤 동결이 12/04 에 끝나도 12-03 에 적은 줄은 12-03 에 머문다. 종료가 안 적힌 줄은 기점이 아니다.
     */
    const top = [...s.rows].sort((a, b) => (rowBefore(a, b) ? -1 : rowBefore(b, a) ? 1 : 0))[0];
    const prevEnd = [...rowEnd].filter(([r]) => !s.rows.includes(r) && rowBefore(r, top))
      .map(([, x]) => x).sort().at(-1);
    const cap = prevEnd && prevEnd > d.workDate ? prevEnd : d.workDate;
    const day = timed ?? (e?.at && cap && e.at > cap ? cap : (e?.at ?? cap));
    const base = s.check || (!e && !sys) ? ''
      : s.role === 'worker' ? (e?.by ?? d.worker) : day;
    const text = own?.value || base;
    const what = s.check ? (s.role === 'worker' ? '확인자' : '확인일자')
      : (s.role === 'worker' ? '작업(검사)자' : '일자');
    Object.assign(s.cell, {
      id: s.id, k: s.role === 'worker' ? 'signer' as const : 'date' as const, sg: s.role, sv: base,
      v: text || undefined, ck: s.check || undefined,
      lb: `${s.lb || '서명'} · ${what}`,
    });
    if (text) Object.assign(s.cell, { t: text, f: true, a: 'c' as const, b: false, s: s.sz });
    if (own?.value && base && own.value !== base) {
      changes.push({
        label: s.lb || '서명', kind: s.role, from: base, to: own.value,
        by: own.by, at: own.at, why: own.why ?? null,
      });
    }
  }

  /* 특이사항: 시스템 기록과 양식에 자리가 없던 투입 */
  const extra = d.issues
    .map((x, k) => ({ x, k }))
    .filter(({ k }) => !placed.has(k))
    .map(({ x }) => `투입 ${x.item_name}(${x.item_code}) · ${x.lot_no} · ${fmtQty(x.qty)} ${x.usage_uom}`);
  const amend = d.issues
    .filter((x) => x.amend_reason)
    .map((x) => `정정 ${x.item_name} ${x.lot_no} · ${x.amend_reason}`);
  /* 반납은 투입에서 뺐다. 무른 사실은 특이사항에 남는다 */
  const back = (given.returns ?? [])
    .map((x) => `반납 ${x.item_name} ${x.lot_no} · ${fmtQty(x.qty)} ${x.usage_uom}`);
  const lines = [...d.notes, ...qtyNotes, ...extra, ...amend, ...back];
  if (noteCell) {
    const nc = noteCell as FormCell;
    /* 현장에서 적은 특이사항이 먼저, 시스템 기록이 뒤에 */
    const mine = nc.id ? entries[nc.id]?.value ?? '' : '';
    if (mine) nc.v = mine;
    const all = [mine, ...lines].filter(Boolean);
    if (all.length) Object.assign(nc, { t: all.join('\n'), f: true, a: 'l' as const, b: false, s: 9 });
  }

  /* 특이사항 칸이 없는 양식이면 부르는 쪽이 장 아래에 적는다 */
  return { pages, placed, lost: noteCell ? [] : lines, changes, cut,
           steps: stepRows.map((r) => ({ item: r.item, cell: r.result })) };
}

/* ---------------------------------------------------------------------------
   기록서대로 투입 (사용자 2026-12-02 «0.8L PBS 쓴다고 기입하는데.. 왜 사용량 정보가 없다고 함?»)

   기록서 칸에 로트를 적었는데 투입이 없으면(0194 br_unissued_lots) 알리기만 했다. 같은 기록서의
   세부공정 줄에서 고른 양이 있으면 그 양으로 한 번에 넣는다. 읽는 모양은 둘뿐이다.
     «0.8 L»          0.8 L
     «0.8 L, 2개»     0.8 L x 2 = 1.6 L
   단위가 자재의 사용 단위와 다르거나 다른 모양이면 읽지 않는다 - 그때는 «자재 기록» 으로 넣는다.
--------------------------------------------------------------------------- */
export interface StepCell { item: string; cell: FormCell }

export function readQty(text: string | undefined, uom: string): number | null {
  const m = (text ?? '').trim().match(/^(\d+(?:\.\d+)?)\s*([A-Za-zµμ]+)(?:\s*,\s*(\d+)\s*개)?$/);
  if (!m || m[2].toLowerCase() !== (uom ?? '').trim().toLowerCase()) return null;
  const q = Number(m[1]) * (m[3] ? Number(m[3]) : 1);
  return Number.isFinite(q) && q > 0 ? +q.toFixed(6) : null;
}

/*
 * 그 자재의 관리항목 줄이 딱 하나이고(투입량 → 결과 칸과 같은 잣대), 그 결과 칸에 고른 값(□ 보기)이나
 * 적은 수치(인쇄된 단위와 함께)가 읽힐 때만 양을 낸다.
 */
export function writtenQty(steps: StepCell[], itemName: string, uom: string):
  { qty: number; text: string; item: string } | null {
  const rows = steps.filter((s) => sameThing(s.item, itemName));
  if (rows.length !== 1) return null;
  const c = rows[0].cell;
  const text = c.k === 'choice' ? (c.v ?? '').split('|')[0]
    : c.k === 'number' && c.v ? `${c.v} ${c.u ?? ''}` : '';
  const qty = readQty(text, uom);
  return qty == null ? null
    : { qty, text: text.trim(), item: rows[0].item.replace(/\s*\n\s*/g, ' ').trim() };
}

/* ---------------------------------------------------------------------------
   적은 값을 칸에 놓는다

   값의 모양
     고르기   "보기"  또는 "보기|덧붙임" (충진시간처럼 보기 안에 빈자리가 있을 때)
              빈자리가 둘 이상이면 "보기|첫 빈칸|둘째 빈칸" - 앞에서부터 차례로 채운다
     시각    "09:20~09:40"  또는 날짜까지 "11/05 15:19~11/06 10:19"
     수치     "45.6"  (단위는 양식의 것)
     글       그대로
--------------------------------------------------------------------------- */
export function applyEntry(c: FormCell, value: string) {
  if (c.k === 'fill') {
    const s = c.bx ? fillSlots(c.bt ?? c.t ?? '', value.split('|')) : fillBlanks(c.bt ?? c.t ?? '', value.split('|'));
    Object.assign(c, { t: s, tk: [s.trim()] });
    return;
  }
  if (c.k === 'choice' && c.ax !== undefined) {
    const [pick = '', flag = ''] = value.split('|');
    const r = markChoice(c.t ?? '', pick, flag === '■');
    c.t = r.t;
    if (r.tk.length) c.tk = r.tk;
    return;
  }
  if (c.k === 'choice') {
    const [pick, ...all] = value.split('|');
    /* 보기 앞 빈칸 글(pre)이 앞쪽 빈칸들을 가져간다. 나머지가 보기 안의 빈칸이다 */
    const nPre = c.pre ? blankCount(c.pre) : 0;
    const extras = all.slice(nPre);
    const extra = extras[0] ?? '';
    const opts = c.o ?? [];
    const body = c.pre ? (c.t ?? '').slice(c.pre.length) : (c.t ?? '');
    const sep = body.includes('\n') ? '\n' : '  ';
    let hit = '';
    const shown = opts.map((o) => {
      if (o !== pick) return `□ ${o}`;
      let s = `■ ${o}`;
      if (extras.some(Boolean)) {
        s = /:\s*~\s*:/.test(s) ? s.replace(/:\s*~\s*:/, extra.replace('~', ' ~ '))
          : /_{2,}/.test(s) ? fillBlanks(s, extras)
          : `${s} ${extras.filter(Boolean).join(' ')}`;
      }
      hit = s;
      return s;
    });
    const lead = c.pre ? fillBlanks(c.pre, all.slice(0, nPre)) : '';
    c.t = lead + shown.join(sep);
    const tk = [hit, c.pre && all.slice(0, nPre).some(Boolean) ? lead.trim() : ''].filter(Boolean);
    if (tk.length) c.tk = tk;
    return;
  }
  if (c.k === 'time') {
    const [s, e] = value.split('~').map((x) => x.trim());
    Object.assign(c, { t: `시작 ${s || '  :  '} ~ 종료 ${e || '  :  '}`, f: true, a: 'c' as const, b: false });
    return;
  }
  if (c.k === 'number') {
    Object.assign(c, { t: c.u ? `${value} ${c.u}` : value, f: true, a: 'c' as const, b: false });
    return;
  }
  if (c.k === 'date' || c.k === 'lotno') {
    Object.assign(c, { t: value, f: true, a: 'c' as const, b: false });
    return;
  }
  Object.assign(c, { t: value, f: true, b: false });
}

/**
 * □ 가 하나를 고르는 보기가 아니라 여럿을 함께 표시하는 빈칸 글인가 (사용자 2026-12-08 «응 당연히»)
 *   «1□ 2□ … 8□» 처럼 □ 가 글 뒤에 붙었다 (회차 표시)
 *   보기가 둘 이상이고 모두 빈칸이 있다 («□ PC032004 ___ EA □ PC033004 ___ EA» · «□ 1 L 병 ___ 개 □ 2 L 병 ___ 개»)
 *   첫 보기가 관리번호를 적는 보관 표 («□ 2ea ___ … 관리번호 B___ □ 냉장보관 □ 품질팀 인계» · DX2401 Rev.01)
 */
export function multiBox(t: string) {
  if (!/_{2,}/.test(t) || !t.includes('□')) return false;
  if (/[0-9A-Za-z가-힣]□/.test(t)) return true;
  const opts = t.split('□').slice(1);
  if (opts.length >= 2 && opts.every((o) => /_{2,}/.test(o))) return true;
  return opts.length >= 2 && /관리번호/.test(opts[0]) && /_{2,}/.test(opts[0]);
}

/**
 * 고르기 보기 줄 아래에 따로 붙은 확인 □ 한 줄인가 (사용자 2026-12-08 «응»).
 *   «□ 적합   □ 부적합\n출력 기록 첨부 □» · «Log-data 확인  □ 적합  □ 부적합\n□ Log-data 첨부»
 * 마지막 줄에 □ 가 하나, 그 위 줄들에 □ 가 둘 이상, 밑줄은 없을 때. 전에는 마지막 줄이 보기 하나로 섞여
 * («부적합 출력 기록 첨부») 첨부를 적합 · 부적합과 함께 표시할 수 없었다.
 */
export function choiceCheck(t: string): { o: string[]; ax: string } | null {
  if (/_{2,}/.test(t)) return null;
  const lines = t.split('\n');
  if (lines.length < 2) return null;
  const last = lines[lines.length - 1];
  const head = lines.slice(0, -1).join('\n');
  if ((last.match(/□/g) ?? []).length !== 1 || (head.match(/□/g) ?? []).length < 2) return null;
  const ax = last.replace('□', '').replace(/\s+/g, ' ').trim();
  const o = head.split('□').slice(1).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return ax && o.length >= 2 ? { o, ax } : null;
}

/** 고르기 + 따로 붙은 확인 □ 를 양식 글 제자리에 찍는다 - 고른 보기의 □ 와, 표시했으면 확인 □ 를 ■ 로 */
function markChoice(tpl: string, pick: string, on: boolean) {
  const lines = tpl.split('\n');
  const last = lines.pop() ?? '';
  const tk: string[] = [];
  const head = lines.join('\n').replace(/□([^□\n]*)/g, (m, rest: string) => {
    if (!pick || rest.replace(/\s+/g, ' ').trim() !== pick) return m;
    tk.push(`■${rest.trimEnd()}`);
    return `■${rest}`;
  });
  const tail = on ? last.replace('□', '■') : last;
  if (on) tk.push(tail.trim());
  return { t: `${head}\n${tail}`, tk };
}

/** 해당할 때만 적는 빈칸 글 - 중단 · 재시작, 둘째 병부터, 형명별 수량 줄 (사용자 2026-12-08) */
const blankOptional = (t: string) =>
  /^\s*중단/.test(t) || /^\s*병\s*[2-9]\s/.test(t) || /□\s*PC0\d{5}\s*_{2,}/.test(t);

/**
 * 빈칸 글 칸의 이름. 줄 이름 가운데 밑줄이 든 조각(이름표 자리에 인쇄된 빈칸 글)은 빼고, 칸 글의 머리
 * («병 2» · «CO₂ 봄베 번호»)를 붙인다 - 같은 줄의 두 칸이 같은 이름이 되지 않게.
 */
function blankLabel(lb: string, t: string, own: boolean) {
  const parts = (lb ?? '').split(' · ');
  const kept = parts.filter((p) => !/_{2,}/.test(p));
  /* «병 1   PC03___» 처럼 넓게 띄운 뒤는 다른 자리의 앞머리다 - 앞 조각만 */
  const head = ((t.split(/_{2,}|□/)[0].split('\n').pop() ?? '').trim().split(/\s{2,}/)[0] ?? '')
    .replace(/[:,]\s*$/, '').replace(/\s+/g, ' ').trim();
  const add = (own || kept.length < parts.length) && head && !kept.includes(head) ? [head] : [];
  return [...kept, ...add].join(' · ') || head || '칸';
}

/** 빈칸 글의 자리 (밑줄 · □) 종류 - 현장 편집기가 칸 모양을 고르고 수치를 가린다 */
export type SlotKind = 'box' | 'hh' | 'mm' | 'y' | 'mo' | 'd' | 'n' | 'x' | 'a';
export interface BlankToken { s?: string; i?: number; k?: SlotKind; b?: string }
const SLOT_UNIT = /^\s*\(?\s*(EA|ea|개|mL|L|℃|bar|kg|g|회|분|곳|단계|rpm|mTorr|단위|%|ppm|ng\/mg|[μµ]g\/g|cm|mm)(?![A-Za-z가-힣])/;
/**
 * 빈칸 글을 글 조각과 자리로 나눈다. 자리 차례(i)가 값 "a|b|c" 의 차례다.
 *   hh · mm   «____ : ____» 시각
 *   y · mo · d «____ . ____ . ____» 날짜
 *   n         뒤에 단위가 붙었거나 «pH ___» · «1: ___» · «___ x ___» - 수치만
 *   x         번호 · 이름 («번호 ___» · «PC03___» · «GM ___ - ___») - 글
 *   a         그 밖 (가리지 않는다)
 *   box       □ (bx 칸만)
 */
export function blankTokens(tpl: string, boxes = false): BlankToken[] {
  const bits = tpl.split(boxes ? /(_{2,}|□)/ : /(_{2,})/);
  const out: BlankToken[] = [];
  let i = 0;
  const isBlank = (b?: string) => !!b && /^_{2,}$/.test(b);
  bits.forEach((b, j) => {
    if (j % 2 === 0) { out.push({ s: b }); return; }
    if (b === '□') { out.push({ i: i++, k: 'box', b }); return; }
    const before = bits[j - 1] ?? '';
    const after = bits[j + 1] ?? '';
    const k: SlotKind =
      /^\s*:\s*$/.test(after) && isBlank(bits[j + 2]) ? 'hh'
      : /^\s*:\s*$/.test(before) && isBlank(bits[j - 2]) ? 'mm'
      : /^\s*\.\s*$/.test(after) && isBlank(bits[j + 2]) && !(/^\s*\.\s*$/.test(before) && isBlank(bits[j - 2])) ? 'y'
      : /^\s*\.\s*$/.test(before) && isBlank(bits[j - 2]) ? (/^\s*\.\s*$/.test(after) && isBlank(bits[j + 2]) ? 'mo' : 'd')
      : /(번호|처명|PC0\d?|확인\s*\d|\bB|GM|PD|\(|-)\s*$/.test(before) || /^\s*-/.test(after) ? 'x'
      : SLOT_UNIT.test(after) || /(pH|NO\.|\d:|[x×]|PC0\d{5})\s*$/.test(before) || /^\s*[x×]\s*$/.test(after) ? 'n'
      : 'a';
    out.push({ i: i++, k, b });
  });
  return out;
}

/** bx 빈칸 글을 채운다 - 밑줄과 □ 를 차례로. 앞에 붙은 □ 는 뒤 글(다음 □ 까지)의 빈칸이 적히면 ■ */
function fillSlots(tpl: string, vals: string[]) {
  const toks = blankTokens(tpl, true);
  const filled = (j: number) => {
    for (let q = j + 1; q < toks.length && toks[q].k !== 'box'; q++) {
      if (toks[q].i !== undefined && vals[toks[q].i!]) return true;
    }
    return false;
  };
  return toks.map((tk, j) => {
    if (tk.s !== undefined) return tk.s;
    const v = vals[tk.i!] ?? '';
    if (tk.k !== 'box') return v || tk.b!;
    const prefix = j === 1 || /(^|\s)$/.test(toks[j - 1]?.s ?? '');
    return v || (prefix && filled(j)) ? '■' : '□';
  }).join('');
}

/** 글 안의 빈칸(밑줄) 수 */
export const blankCount = (s: string) => s.match(/_{2,}/g)?.length ?? 0;

/** 두 빈칸 사이가 쉼표뿐이면 가로 · 세로 짝이다 (샘플링 «____ , ____ cm₂») */
export const pairSep = (s: string) => /^\s*,\s*$/.test(s);

/**
 * 보기의 빈칸(밑줄)을 앞에서부터 차례로 채운다. 비워 둔 빈칸은 밑줄 그대로 - 나중에 마저 적는다.
 * 가로 · 세로 짝이 둘 다 적히면 «1*1» 로 붙인다 (사용자 2026-11-20 «1*1 표기여야되는데 왜 점이야»).
 */
function fillBlanks(s: string, extras: string[]) {
  const bits = s.split(/(_{2,})/);
  let k = 0;
  return bits.map((b, j) => {
    if (j % 2) return extras[k++] || b;
    const before = extras[j / 2 - 1];
    const after = extras[j / 2];
    return j > 0 && j < bits.length - 1 && pairSep(b) && before && after ? '*' : b;
  }).join('');
}

/**
 * 보기 안에 덧붙여 적을 빈자리가 있는가 (충진시간 : ~ : · ____ 분).
 * 빈자리가 둘 이상이면 'fill' - 칸마다 따로 적는다 (완제품 검사 샘플링 «□ 2ea ____ , ____ cm₂»).
 */
export const optionBlank = (o: string): 'time' | 'number' | 'fill' | null =>
  /:\s*~\s*:/.test(o) ? 'time'
    : (o.match(/_{2,}/g)?.length ?? 0) > 1 ? 'fill'
    : /_{2,}/.test(o) ? 'number' : null;

/**
 * 양식에 박혀 인쇄된 기기번호 (고르는 □ 가 없는 칸). 그 공정을 시작할 때 이 설비를
 * 미리 넣는다 - 종이에 이미 박혀 있으니 누를 것이 없다 (기록서 중심 화면 2026-11-11).
 */
export function fixedEquipCodes(form: BrForm): string[] {
  const filled = fillForm(form, {
    batchNo: '', productLotNo: null, productModel: null, rawItemCode: '', rawLotNo: '',
    sheets: 0, loadUnit: null, worker: '', workDate: '', issues: [], noLotCodes: [],
    equipment: null, notes: [],
  });
  const out: string[] = [];
  for (const c of fieldsOf(filled.pages)) {
    if (c.k !== 'equip' || (c.t ?? '').includes('□') || (c.t ?? '').includes('■')) continue;
    for (const code of c.o ?? []) if (!out.includes(code)) out.push(code);
  }
  return out;
}

/** 사람이 적을 칸 목록 (화면이 몇 칸 적었는지 센다). 서명 칸은 적을 칸이 아니다 (0140) */
export function fieldsOf(pages: FormPage[]) {
  /* 시스템이 셈해 덮어쓸 수 있는 결과 칸(sv)은 적을 칸이 아니다 */
  /* 같은 묶음의 다른 칸이 골라진 표시 칸(off)도 적을 칸이 아니다 */
  /*
   * 작업(검사)자 · 일자 서명 칸은 적을 칸이다 (사용자 2026-11-25 «작업자 및 일자는 선택 아냐..
   * 필수로 입력하게 해줘야 함»). 시스템이 미리 채웠으면 적은 것으로 센다 (cellDone). 확인자 ·
   * 확인일자는 확인하는 사람이 있을 때 적는 칸이라 세지 않는다.
   */
  return pages.flatMap((p) => p.tables.flatMap((t) => t.rows.flatMap((r) =>
    r.cells.filter((c) => c.id && !c.off && (c.sg ? !c.ck : c.sv === undefined)))));
}

/** 적힌 칸인가 - 적은 값, 서명 칸이면 시스템이 미리 채운 값도 */
export const cellDone = (c: FormCell) =>
  /* 따로 붙은 확인 □ 가 있는 고르기 칸은 보기를 고르고 확인 □ 도 표시해야 끝 ("적합|■") - 첨부는 필수
     (사용자 2026-12-08 «응 그렇게 해줘»). 적합 · 부적합 어느 쪽이든 같다 */
  !!((c.ax !== undefined ? axDone(c.v) : c.v) || (c.sg && c.sv));
const axDone = (v?: string) => {
  const [pick = '', flag = ''] = (v ?? '').split('|');
  return !!pick && flag === '■';
};

/** 머리 · 꼬리 글 가운데 쪽 번호 ("1 / 2", "1 / __") */
export const isPageLabel = (t: string) => /^\d+\s*\/\s*(\d+|_+)$/.test(t.trim());

/**
 * 서명란이 마지막 표 아래에 들어갈 자리가 있는가 (양식 꼬리글 위까지).
 * 서버(인쇄 화면)가 부르므로 클라이언트 부품 파일에 두지 않는다 - 'use client'
 * 파일의 함수는 서버에서 부를 수 없다 (운영에서 화면이 죽었다, 2026-11-10).
 */
export function formHasSignRoom(page: FormPage) {
  const bottom = Math.max(0, ...page.tables.map((t) => t.y + t.rows.reduce((a, r) => a + r.h, 0)));
  return bottom + 8 + 41 <= 550;
}

/* ---------------------------------------------------------------------------
   원료 차감과 PBS 제조기록서 칸 (정밀 점검 C · 2026-11-27)
--------------------------------------------------------------------------- */
/**
 * 원액 제조 때 차감한 원료와 PBS 제조기록서 칸을 품목마다 견준 줄 (정밀 점검 C · 2026-11-27).
 * 판정하지 않는다 - 같은지 다른지만 알린다. 막지 않는다.
 */
export interface SolutionCheckRow {
  code: string; name: string; uom: string;
  /** 차감한 원료 로트 · 양 (v_solution_input · 반납을 뺀 순량) */
  usedLots: string[]; usedQty: number | null;
  /** 기록서에 적은 부여로트번호 · 결과 */
  writtenLot: string | null; writtenQty: number | null;
  /** same 같음 · diff 다름 · blank 아직 안 적음 */
  state: 'same' | 'diff' | 'blank';
}

/**
 * 원액 제조 때 차감한 원료와 PBS 제조기록서에 적은 칸을 품목마다 견준다 (정밀 점검 C · 2026-11-27).
 *
 * 같은 사실이 두 곳에 있다 - 차감은 원액 제조(stock_movement · v_solution_input), 기록서는 사람이
 * 다시 적은 칸(solution_br_entry, 사용자 2026-11-25 «직접 기입»). 기록서를 적는 것은 그대로 두고,
 * 둘이 갈리면 보이게만 한다.
 *
 * 칸 찾기는 양식 판이 달라도 같게 한다: 부여로트번호 칸(lotno)은 품목 코드(ic)를 갖고, 그 칸의
 * 이름(lb)이 자재명이다. 결과 칸(number · bs)은 이름에 그 자재명이 든다.
 */
export function solutionCheck(pages: FormPage[], inputs: FillIssue[]): SolutionCheckRow[] {
  const cells = pages.flatMap((p) => p.tables.flatMap((t) => t.rows.flatMap((r) => r.cells)));
  const lotCell = new Map<string, FormCell>();
  const codeOf = new Map<string, string>();
  for (const c of cells) {
    if (c.k !== 'lotno' || !c.ic) continue;
    lotCell.set(c.ic, c);
    if (c.lb) codeOf.set(c.lb.trim(), c.ic);
  }
  const qtyCell = new Map<string, FormCell>();
  for (const c of cells) {
    if (c.k !== 'number' || !c.bs || !c.lb) continue;
    const code = c.lb.split('·').map((x) => codeOf.get(x.trim())).find(Boolean);
    if (code && !qtyCell.has(code)) qtyCell.set(code, c);
  }
  const used = new Map<string, { name: string; uom: string; lots: string[]; qty: number }>();
  for (const x of inputs) {
    const u = used.get(x.item_code) ?? { name: x.item_name, uom: x.usage_uom, lots: [], qty: 0 };
    u.lots.push(x.lot_no);
    u.qty += Number(x.qty);
    used.set(x.item_code, u);
  }
  const num = (v?: string) => {
    const s = (v ?? '').replace(/[^0-9.\-]/g, '');
    return s === '' || !Number.isFinite(Number(s)) ? null : Number(s);
  };
  const codes = [...new Set([...used.keys(), ...lotCell.keys()])].sort();
  return codes.map((code) => {
    const u = used.get(code);
    const lc = lotCell.get(code);
    const writtenLot = (lc?.v ?? '').trim() || null;
    const writtenQty = num(qtyCell.get(code)?.v);
    const usedQty = u ? Number(u.qty.toFixed(6)) : null;
    const usedLots = [...new Set(u?.lots ?? [])].sort();
    const wrote = writtenLot ? [...new Set(writtenLot.split(/[,\s]+/).filter(Boolean))].sort() : [];
    const lotDiff = !!writtenLot && wrote.join() !== usedLots.join();
    const qtyDiff = writtenQty !== null && (usedQty === null || Math.abs(writtenQty - usedQty) > 1e-6);
    const state = lotDiff || qtyDiff ? 'diff' : !writtenLot || writtenQty === null ? 'blank' : 'same';
    return {
      code, name: u?.name ?? lc?.lb ?? code, uom: u?.uom ?? qtyCell.get(code)?.u ?? '',
      usedLots, usedQty, writtenLot, writtenQty, state,
    };
  });
}
