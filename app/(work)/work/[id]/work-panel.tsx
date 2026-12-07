'use client';

import { OfflineBanner } from './save-guard';
import { useActionState, useEffect, useMemo, useRef, useState, useId } from 'react';
import Link from 'next/link';
import type { FormState } from '@/lib/forms';
import { daysUntilKST } from '@/lib/kst';
import { fmtDate, num, chem } from '@/lib/fmt';
import { fmtDateTime } from '@/lib/fmt';
import { findModel } from '@/lib/model-find';
import { Msg, Tag } from '@/components/ui';
import NumPad, { PresetPicker } from '@/components/num-pad';
import { Dialog } from '@/components/dialog';
import { SolutionLotForm } from '@/app/(admin)/material/movement/movement-forms';
import {
  BrSheetView, SheetViewer, useBrSheet, emptyOf, formEmpty, type EquipOpt, type SheetCtx,
} from './br-sheet';
import { todayKST, nowLocalKST } from '@/lib/kst';
import { isNoExpiry } from '@/lib/equipment-check';
import { altSuffix } from '@/lib/units';
import { prepStock, prepShort } from '@/lib/prep-stock';
import {
  startRecord, issueMaterial, endRecord, closeDay, cutAtField,
  amendIssue, returnIssue, dayGaps, fixRecord, skipLot, unskipLot, setTimeEquipment, type DayGap,
  recordLabelPrint, deleteLabelPrint,
} from '../actions';


export interface Op {
  id: string; seq: number; code: string; name: string; after_cutting: boolean;
  typical_day: number | null;
  /*
   * 이 공정에서 재작업(재포장) 수량을 적는가 (6차 감사 N6).
   * 전에는 공정 이름에 '포장' 이 들어가는지로 정했다 - 그 공정을 달리
   * 부르는 제조소는 그 칸을 영영 못 봤다. 제품표준서가 정한다.
   */
  takes_rework: boolean;
  /*
   * 이 공정에 자격 관리가 시작됐는가, 그리고 이 사람이 오늘 자격이 있는가
   * (GMP 점검 G3 · 0108). 관리가 없으면 아무것도 묻지 않는다.
   */
  qual_managed: boolean;
  qualified: boolean;
  bom: { item_id: string; item_code: string; item_name: string; usage_uom: string;
         /** 함께 적을 단위 (0143 · 과산화수소 kg 옆 L) */
         alt_uom?: string | null; alt_ratio?: string | number | null;
         basis: string; required: string | null;
         /** 작업표준서가 범위로 준 양의 위쪽 끝 (0128). 범위가 아니면 required 와 같다 */
         required_max?: string | null;
         /** 개당 자재의 개당 수량 (0194). 기록 안에서는 이 값 x 그 기록의 개수(units) */
         per_unit?: string | number | null;
         /** 거짓이면 로트 없이 쓰는 소모품. 투입을 적지 않고 로트 칸은 공란이다 (0129) */
         lot_tracked?: boolean;
         /** 원액(20X PBS). 재고가 없으면 투입 화면에서 만든다 (사용자 2026-11-25) */
         solution?: boolean; shelf_life_months?: number | null }[];
  /** 이 공정에 걸린 설비. 비어 있으면 화면에 칸이 나오지 않는다 */
  equipment: { id: string; code: string; name: string; valid_until: string | null;
               /** 검교정 주기 (0126). NONE 이면 짚지 않는다 */
               check_cycle?: string | null }[];
  /** 이 제품 · 공정에 현행 제조기록서 양식이 있는가. 있으면 시작하자마자 기록서를 연다 */
  has_form?: boolean;
  /** 이 공정에서 출력하는 라벨 (0186). 있으면 진행 중 카드에 «라벨 출력 수량» 칸이 나온다 */
  label_items?: LabelItem[];
}
export interface LabelItem {
  item_id: string; code: string; name: string;
  ribbon_code: string | null; ribbon_name: string | null; ribbon_mm: string | number | null;
  /** 리본 품목의 함께 적을 단위가 m 이라 리본 양을 셀 수 있는가 */
  ribbon_ok: boolean | null;
  /** 출력 수량만큼 그 라벨 재고도 줄이는가 (0187 · 차트 라벨) */
  consumes?: boolean | null;
}
export interface LabelPrint {
  id: string; label_code: string; label_name: string; qty: number; ribbon_m: string | number | null;
  by_id: string; by_name: string; at: string;
}
export interface Rec {
  id: string; operation_id: string; day_no: number; attempt: number;
  work_date: string;
  product_lot_id: string | null; product_lot_no: string | null;
  started_at: Date | null; ended_at: Date | null;
  equipment_id: string | null; rework_qty: number | null; no_material_reason: string | null;
  /** 이 기록의 개당 자재 개수 (0194 expected_units) */
  units?: number | null;
  /** 이 기록에 쓴 설비 (대장 참조). 첫 설비 · 둘째부터 (0133) */
  equipment_ref?: string | null; extra_equipment_refs?: string[] | null;
  worker_id: string; worker_name: string;
  issues: { id: string; item_id: string; item_code: string; item_name: string;
            lot_no: string; qty: string; usage_uom: string;
            amend_reason: string | null; returned: string | null }[];
  /** 라벨 출력 수량 (0186). 기록서에는 나가지 않는다 */
  label_prints?: LabelPrint[];
}
export interface LotOpt {
  id: string; lot_no: string; item_id: string; item_code: string; item_name: string;
  usage_uom: string; qty_available: string; expiry_date: string | null;
  /** 원액 로트인가, 그 PBS 제조기록서에 적은 칸 수 (0 이면 아직) */
  solution?: boolean; sheet_entries?: number | null;
  /**
   * 연구용 시약 로트 (0198). 연구용 샘플 배치에서만 품목마다 하나 나온다. id 는 «rs:품목 id» 이고 투입 액션이
   * research_lot_for 로 바꾼다. 재고에서 빠지지 않아 잔여 한도가 없다
   */
  research?: boolean;
}
/** 잔여 대신 «연구용 · 재고 무제한» */
const lotLeft = (l: LotOpt) => l.research
  ? <>연구용 · 재고 무제한</>
  : <>잔여 <span className="tnum">{num(l.qty_available)}</span> {l.usage_uom}</>;
export interface PersonOpt { id: string; full_name: string }
export interface PlOpt {
  id: string; lot_no: string; item_code: string; item_name: string;
  qty_produced?: number; qty_sample?: number;
}
export interface FinOpt {
  id: string; code: string; name: string;
  /** UDI-DI (GTIN-14 · 0158). 재단에서 형명 대신 넣어도 고른다 */
  udi?: string | null;
  /** «연구용 샘플 (형명 없음)» 품목 - 고르면 크기 메모를 받는다 (0197) */
  research?: boolean;
}
/** 확인해 볼 항목 (review_flags). ref 는 대개 공정 코드다 */
export interface Flag { kind: string; detail: string; day_no: number | null; ref: string }
/** 재단 이후 공정을 건너뛴 제품 로트 (0149) */
export interface Skip {
  id: string; operation_id: string; product_lot_id: string; reason: string; by_name: string; at: string;
}
/** 건너뛰기를 받는 공정 - 지금은 멸균 (사용자 2026-11-20 «멸균 선량 샘플») */
const skippable = (o: { after_cutting: boolean; name: string }) => o.after_cutting && /멸균/.test(o.name);
export interface SampleTier { min_qty: number; max_qty: number | null; sample_qty: number }

/*
 * 정정 · 반납 사유. 현장에는 키보드가 없다 (사용자 지적). 자유 입력 대신
 * 실제로 일어나는 일을 미리 적어 두고 고르게 한다. 목록에 없는 일이 자주
 * 생기면 그때 목록을 늘린다 - 자유 입력으로 돌아가지 않는다.
 */
const AMEND_REASONS = [
  '계량값을 잘못 읽음',
  '단위를 잘못 봄',
  '다른 공정 몫을 함께 적음',
  '기입 중 잘못 눌림',
];

const RETURN_REASONS = [
  '중복 기입',
  '다른 로트로 잘못 적음',
  '실제로 넣지 않음',
  '필요량보다 많이 꺼냄',
];

/*
 * 순환자를 타일로 보여 줄 최대 인원. 없음 타일까지 합해 3열 두 줄이 한계다.
 * 이보다 많아지면 목록으로 바꾼다.
 */
const ROTATION_TILE_MAX = 5;

const REASONS = [
  '해당 공정 미실시',
  '자재 사용 없음',
  '이전 일차에 투입 완료',
  '설비 점검으로 미실시',
];

/* 일차 · 작업일 · 시각을 고치는 흔한 까닭 (0139). 눌러 채우고 고쳐 적을 수 있다 */
const FIX_REASONS = [
  '종이 기록서에 맞춤',
  '일차를 잘못 고름',
  '날짜 · 시각을 잘못 넣음',
];

/*
 * 한국 시각으로 지금. 사람이 칸을 고치기 전까지 30초마다 따라간다 - 열어 둔 화면의
 * 기본값이 낡지 않게 한다 (0139). 고른 공정에서만 그려지므로 서버 렌더와 어긋나지 않는다.
 */
function useNowLocal(): string {
  const [now, setNow] = useState(() => nowLocalKST());
  useEffect(() => {
    const t = setInterval(() => setNow(nowLocalKST()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/* ---------------------------------------------------------------------------
   현장 공정 기록

   키보드를 쓰지 않는다. 일차와 공정은 타일로 고르고, 수량은 숫자 패드로 넣고,
   사유는 미리 정한 문구에서 고른다. 되돌릴 수 없는 조작 앞에는 확인을 둔다.
--------------------------------------------------------------------------- */
export default function WorkPanel({
  woId, batchNo, sheets, splitOp, loadUnit, expiryWarnDays,
  ops, records, lots, people, productLots, meId, lockedDays,
  cutOpId, finished, sampleTiers, sampleBasis, band, today, allEquipment = [], skips = [], flags = [],
  canManage = false, woDone = false,
}: {
  /** 생산관리자 · 시스템관리자인가 - 모든 공정을 마치면 배치 종료로 가는 길을 보인다 */
  canManage?: boolean;
  /** 배치가 이미 종료되었는가 */
  woDone?: boolean;
  /** 확인해 볼 항목 - 공정 마감 전에 그 공정 것을 보인다 (사용자 2026-11-20) */
  flags?: Flag[];
  /** 대장의 쓰는 설비 전부. 기록서 기기번호 칸의 «전체 설비 보기» 가 읽는다 */
  allEquipment?: EquipOpt[];
  /** 재단 이후 공정을 건너뛴 제품 로트 (0149) */
  skips?: Skip[];
  woId: string; batchNo: string; sheets: number;
  /** 갈림 공정 이름. 갈림이 없는 품목이면 null (0101) */
  splitOp: string | null;
  /** 장입 수량의 단위. 비면 숫자만 보여 준다 */
  loadUnit: string | null;
  /** 유효기한이 이 날 수 안으로 들어오면 눈에 띄게 적는다. 설정에서 온다 (§2.0) */
  expiryWarnDays: number;
  ops: Op[]; records: Rec[]; lots: LotOpt[]; people: PersonOpt[];
  productLots: PlOpt[]; meId: string; lockedDays: number[];
  /** 재단 공정. 이 공정 카드에서 형명별 수량을 적는다 */
  cutOpId: string | null;
  finished: FinOpt[];
  sampleTiers: SampleTier[];
  sampleBasis: string | null;
  band: string | null;
  /** 오늘 (한국 날짜). 고른 일차가 오늘이 아니면 알린다 */
  today: string;
}) {
  const myRecords = useMemo(() => records.filter((r) => r.worker_id === meId), [records, meId]);

  /*
   * 일차는 배치 전체가 공유하는 번호다 (§11 "지시서별 실작업일 순번").
   * 내 기록만 보고 세면, 남이 2일차까지 해 둔 배치에 오늘 합류한 사람 화면에
   * 1일차가 떠 버린다. 그대로 기록하면 제조기록서에 잘못된 일차가 찍히고,
   * 인쇄하고 나면 고칠 방법이 없다 (S04).
   *
   * 그래서 일차 목록은 배치의 모든 기록에서 뽑는다. 어느 일차에 내 기록이
   * 있는지는 따로 표시한다.
   */
  const days = useMemo(() => {
    const s = [...new Set(records.map((r) => r.day_no))].sort((a, b) => a - b);
    /*
     * 여러 날 공정이 지나간 날도 일차다 (0147 · 사용자 2026-11-20 «4일차까지 한 제조기록서에서
     * 쓰게 되면 이부분도 반영»). 11-05 에 시작해 11-07 에 끝난 세척이 4일차로 가면 3일차(11-06)에는
     * 따로 적힌 기록이 없다 - 그래도 카드를 세운다.
     */
    const out: number[] = [];
    for (let d = s[0] ?? 1; d <= (s.at(-1) ?? 0); d++) out.push(d);
    return out;
  }, [records]);
  const lastDay = days.at(-1) ?? 0;
  /*
   * 일차 건너뛰기 (사용자 2026-11-20 «일차 건너뛰기 버튼도 만들어줘»). 누를 때마다 새 일차를
   * 하루씩 뒤에 연다. 그 일차에 기록을 남기기 전까지는 화면에만 있다 - 기록이 생기면 그 사이
   * 일차는 위 days 가 «이어진 공정» 으로 세운다.
   */
  const [skip, setSkip] = useState(0);
  useEffect(() => { setSkip(0); }, [lastDay]);
  const nextDay = lastDay + 1 + skip;
  const skippedDays = Array.from({ length: skip }, (_, i) => lastDay + 1 + i);

  const myDays = useMemo(
    () => new Set(myRecords.map((r) => r.day_no)), [myRecords]);

  const [day, setDay] = useState(
    // 내가 마지막으로 손댄 일차를 연다. 없으면 배치의 마지막 일차.
    [...myDays].sort((a, b) => a - b).at(-1) ?? days.at(-1) ?? 1);
  const [opId, setOpId] = useState<string | null>(null);
  /* 공정 마감 뒤 다음 공정으로 넘어왔는가 - 그때만 그 카드로 화면을 옮긴다 */
  const [advanced, setAdvanced] = useState(false);
  const pickOp = (id: string | null) => { setAdvanced(false); setOpId(id); };
  const [showEarlier, setShowEarlier] = useState(false);

  /*
   * 일차마다 그 날짜. 한 일차에 여러 날이 섞이면 가장 이른 날을 쓴다 -
   * 제조기록서 머리가 그렇게 찍기 때문이다 (lib/print-payload).
   */
  const dayDate = new Map<number, string>();
  for (const r of records) {
    const cur = dayDate.get(r.day_no);
    if (!cur || r.work_date < cur) dayDate.set(r.day_no, r.work_date);
  }
  /* 기록이 없는 일차(여러 날 공정이 지나간 날)의 날짜: 앞 일차의 날짜에서 그만큼 뒤 (0147) */
  const gapDate = (n: number) => {
    for (let p = n - 1; p >= 1; p--) {
      const d = dayDate.get(p);
      if (d) return plusDays(d, n - p);
    }
    return '';
  };
  /*
   * 기록이 없는 일차(건너뛴 날)에 이어진 공정 (사용자 2026-11-20 «건너뛴날 어떤 작업이 이어진
   * 공정인지 나오게»). 그 날보다 앞서 시작해 그 날 이후에 끝났거나 아직 진행 중인 공정이다.
   */
  const kstDay = (t: Date | string | null) => (t ? nowLocalKST(t).slice(0, 10) : today);
  const runningOn = (g: string) => g ? [...new Set(records
    .filter((r) => r.started_at && kstDay(r.started_at) < g && (!r.ended_at || kstDay(r.ended_at) >= g))
    .map((r) => ops.find((o) => o.id === r.operation_id)?.name ?? ''))].filter(Boolean) : [];
  const gapLabel = (n: number) => {
    const names = runningOn(dayDate.get(n) ?? gapDate(n));
    return names.length ? `${names.join(' · ')} 이어짐` : '건너뜀';
  };
  const isGap = (n: number) => !records.some((r) => r.day_no === n);

  /*
   * 오늘 것을 적는다면 어느 일차인가.
   *
   * 오늘 날짜로 이미 열린 일차가 있으면 그것이고, 없으면 새 일차다. 준비
   * 카드가 이 값으로 사람을 데려간다 - 카드는 "오늘 할 것" 을 적는데 화면이
   * 여는 일차는 내가 마지막으로 손댄 일차라, 둘이 어긋날 수 있다.
   */
  const dayToday = [...dayDate.entries()]
    .filter(([, d]) => d === today).map(([n]) => n).sort((a, b) => a - b)[0] ?? nextDay;

  /* 고른 일차가 오늘이 아닌가. 막지 않고 사실만 알린다 (§8.5) */
  const pickedDate = dayDate.get(day);
  const notToday = !!pickedDate && pickedDate !== today;

  const locked = lockedDays.includes(day);
  const dayRecords = myRecords.filter((r) => r.day_no === day);
  const op = ops.find((o) => o.id === opId) ?? null;
  const rec = op ? dayRecords.find((r) => r.operation_id === op.id && !r.ended_at)
                 ?? dayRecords.filter((r) => r.operation_id === op.id).at(-1) ?? null
                 : null;

  /* -------------------------------------------------------------------------
     재단 이후 공정은 제품 로트마다 따로 흐른다 (4차 감사 E2)

     전에는 operation_id 만 보고 상태를 정했다. 그래서 **첫 로트 포장을
     마감하면 타일이 초록 "마감" 이 되고**, 두 번째 형명을 시작하면 "재작업이나
     재세척일 때만 쓰십시오" 경고와 함께 틀린 회차가 안내됐다. 날이 바뀌면
     접힘 안으로 들어가 남은 로트가 오늘 할 일에서 사라졌다.

     DB 와 종이는 옳았다 (0055 가 로트를 포함해 센다). 틀린 것은 화면 안내다.
  ------------------------------------------------------------------------- */
  const lotsDone = (o: Op) => {
    const mine = dayRecords.filter((r) => r.operation_id === o.id);
    const all = records.filter((r) => r.operation_id === o.id);
    /* 건너뛴 로트(0149)도 끝난 로트로 센다 - 그 공정을 거치지 않는다 */
    const skipped = new Set(skips.filter((s) => s.operation_id === o.id).map((s) => s.product_lot_id));
    const done = new Set([...all.filter((r) => r.ended_at && r.product_lot_id)
      .map((r) => r.product_lot_id as string), ...skipped]);
    return { mine, done, total: productLots.length, skipped };
  };

  const stateOf = (o: Op) => {
    const rs = dayRecords.filter((r) => r.operation_id === o.id);
    if (rs.length === 0) return 'none';
    if (rs.some((r) => !r.ended_at)) return 'open';
    if (o.after_cutting) {
      /* 로트가 다 끝나야 마감이다. 하나만 끝난 것을 마감이라 하지 않는다 */
      const { done, total } = lotsDone(o);
      return total > 0 && done.size < total ? 'partial' : 'done';
    }
    return 'done';
  };

  /*
   * 기록지는 작업자별로 나온다. 그래서 내 기록만 내 화면에 뜬다.
   * 그런데 같은 배치를 두 사람이 나눠 하면 남이 이미 끝낸 공정이 내 화면에서는
   * 빈칸으로 보여 그대로 다시 하게 된다. 누가 언제 했는지는 판정이 아니라
   * 사실이므로 표시만 한다. 그 사람의 기록을 내가 고칠 수는 없다.
   */
  const othersOf = (o: Op) => {
    const rs = records.filter((r) => r.operation_id === o.id && r.worker_id !== meId);
    if (rs.length === 0) return null;
    const names = [...new Set(rs.map((r) => r.worker_name))].join(' · ');
    return { names, days: [...new Set(rs.map((r) => r.day_no))].sort((a, b) => a - b) };
  };

  /*
   * 한 배치에서 같은 공정을 두 번 하지 않는다. 그래서 다른 일차에 이미 마감된
   * 공정은 오늘 할 일 목록에서 빼고 아래로 내린다.
   *
   * 지우지는 않는다. 재세척처럼 회차를 다시 기록해야 하는 경우가 실제로 있고
   * (WS-05 pH 8 초과), 공정 순서를 강제하지 않는 것이 §10 이다. 접어 둘 뿐이라
   * 필요하면 한 번 눌러 펼치고 그 자리에서 다음 회차로 기록한다.
   */
  const closedElsewhere = (o: Op) => {
    /*
     * 재단 이후 공정은 로트가 다 끝나야 지난 것이다 (4차 감사 E2).
     * 하나만 끝났는데 접어 두면 남은 로트가 오늘 할 일에서 사라진다.
     */
    let allSkipped = false;
    if (o.after_cutting) {
      const { done, total, skipped } = lotsDone(o);
      if (total > 0 && done.size < total) return null;
      allSkipped = total > 0 && skipped.size > 0;
    }
    const rs = records.filter(
      (r) => r.operation_id === o.id && r.ended_at && r.day_no !== day);
    /* 로트를 모두 건너뛰었으면(0149) 기록이 없어도 지난 공정이다 */
    if (rs.length === 0 && !(allSkipped && !records.some((r) => r.operation_id === o.id))) return null;
    return {
      days: [...new Set(rs.map((r) => r.day_no))].sort((a, b) => a - b),
      names: [...new Set(rs.map((r) => r.worker_name))].join(' · '),
    };
  };

  const todo = ops.filter((o) => stateOf(o) !== 'none' || !closedElsewhere(o));
  const earlier = ops.filter((o) => stateOf(o) === 'none' && closedElsewhere(o));

  const mine = ops.filter((o) => stateOf(o) === 'done').length;

  /*
   * 공정 마감 뒤 다음 공정으로 (UI/UX 검수 2026-11-11).
   *
   * 전에는 마감해도 같은 공정 판이 그대로 있고 그 자리에 «다시 시작하면 2회차» 시작
   * 양식이 떴다. 다음 손이 재작업 시작 단추로 갔다. 이제 오늘 할 일에서 아직 안 끝난
   * 다음 공정을 고른 채로 둔다. 재단 이후 공정은 남은 제품 로트가 있으면 그 공정에 남는다.
   */
  const goNext = (cur: Op, endDay?: number) => {
    /*
     * 여러 날 공정은 마감이 끝나는 일차로 옮긴다 (0148). 화면도 그 일차로 간다 - 그대로 두면
     * 다음 공정(재단)이 시작한 일차에 들어간다 (사용자 2026-11-20 «재단은 11월 10일날»).
     */
    if (endDay && endDay !== day) setDay(endDay);
    if (cur.after_cutting) {
      const { done, total } = lotsDone(cur);
      if (total > 0 && done.size + 1 < total) return;
    }
    const at = todo.findIndex((o) => o.id === cur.id);
    const next = todo.slice(at + 1).find((o) => stateOf(o) !== 'done') ?? null;
    setAdvanced(true);
    setOpId(next?.id ?? null);
  };

  return (
    <div className="space-y-5">
      {/* 연결이 끊기면 맨 위에 알린다 - 적는 값이 저장되지 않는다 (사용자 2026-12-07 · 개선 2 · save-guard.tsx) */}
      <OfflineBanner />
      {/*
        * 준비 카드가 가리키는 곳으로 갈 수 있게 한다 (사용자 지적 2026-09-11).
        *
        * 카드는 "오늘 할 것" 을 적는데, 화면이 여는 일차는 **내가 마지막으로
        * 손댄 일차**다 (위 useState). 그 둘이 다르면 - 지난달 일차가 열린 채
        * 오늘 할 일을 읽게 된다 - 카드와 화면이 서로 다른 데를 가리킨다.
        *
        * 오늘 날짜인 일차가 있으면 그리로, 없으면 새 일차로 보낸다. 옮기기만
        * 하고 아무것도 적지 않는다.
        */}
      <PrepCard ops={ops} records={records} lots={lots}
                productLots={productLots} skips={skips} woId={woId}
                canManage={canManage} woDone={woDone}
                sheets={sheets} loadUnit={loadUnit}
                onGo={dayToday !== null && dayToday !== day
                  ? () => { setDay(dayToday); setOpId(null); }
                  : null}
                goLabel={dayToday !== null && dayToday !== day
                  ? `${dayToday}일차로 가기`
                  : null} />

      {/* 일차 --------------------------------------------------------------- */}
      <section className="card py-5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-base font-semibold text-ink">일차</h2>
          <span className="text-sm text-muted">지시서별 실작업일 순번</span>
        </div>
        <div className="mt-3.5 flex flex-wrap gap-2">
          {days.map((n) => {
            const mineHere = myRecords.filter((r) => r.day_no === n).length;
            return (
              <button key={n} onClick={() => { setDay(n); setOpId(null); }}
                      data-on={day === n}
                      className="tile no-select w-[6.5rem] items-center gap-0.5 px-2 text-center">
                <span className="text-xl font-semibold tnum">{n}일차</span>
                {/*
                  * 그 일차가 언제였는지 붙인다 (4차 감사 E1).
                  *
                  * 전에는 날짜가 없었다. 화면이 여는 것은 "내가 마지막으로
                  * 손댄 일차" 인데, 어제 마감하지 않고 오늘 열면 어제 일차가
                  * 선택된 채 뜨고 그것이 어제라는 표시가 없었다. 그대로 적으면
                  * 종이에 앞선 날짜만 찍히고 오늘 작업이 시각만 남은 채 들어간다.
                  */}
                {/* 날짜가 «2026-11-» / «20» 으로 갈라지지 않게 (사용자 2026-11-20 «줄바꿈 저게 맞니») */}
                <span className="whitespace-nowrap text-xs tnum text-faint">{dayDate.get(n) ?? gapDate(n)}</span>
                {/* 기록이 없는 일차는 그 날 이어진 공정 이름 (사용자 2026-11-20 «어떤 작업이 이어진 공정인지») */}
                <span title={isGap(n) ? gapLabel(n) : undefined} className={`max-w-full truncate text-xs ${
                  lockedDays.includes(n) ? 'text-ok' : mineHere > 0 ? 'text-muted' : 'text-faint'
                }`}>
                  {lockedDays.includes(n)
                    ? '내 기록 마감'
                    : mineHere > 0
                      ? `내 기록 ${mineHere}건`
                      : isGap(n) ? gapLabel(n) : '다른 작업자'}
                </span>
              </button>
            );
          })}
          {/* 건너뛴 일차 - 새 일차에 기록을 남기면 그대로 선다 */}
          {skippedDays.map((n) => (
            <button key={n} onClick={() => { setDay(n); setOpId(null); }}
                    data-on={day === n}
                    className="tile no-select w-[6.5rem] items-center gap-0.5 border-dashed px-2 text-center">
              <span className="text-xl font-semibold tnum text-muted">{n}일차</span>
              <span className="whitespace-nowrap text-xs tnum text-faint">{gapDate(n)}</span>
              <span title={gapLabel(n)} className="max-w-full truncate text-xs text-faint">{gapLabel(n)}</span>
            </button>
          ))}
          {!days.includes(nextDay) && (
            <button onClick={() => { setDay(nextDay); setOpId(null); }}
                    data-on={day === nextDay}
                    className="tile no-select w-[6.5rem] items-center gap-0.5 border-dashed text-center">
              <span className="text-xl font-semibold tnum">{nextDay}일차</span>
              {skip > 0 && <span className="whitespace-nowrap text-xs tnum text-faint">{gapDate(nextDay)}</span>}
              <span className="text-xs text-muted">새로 시작</span>
            </button>
          )}
          {/* 일차 건너뛰기 - 누를 때마다 새 일차가 하루씩 뒤로 간다 (사용자 2026-11-20) */}
          <button type="button" onClick={() => { setSkip((s) => s + 1); setDay(nextDay + 1); setOpId(null); }}
                  className="tile no-select w-[6.5rem] items-center justify-center gap-0.5 border-dashed px-2 text-center">
            <span className="text-sm font-semibold">일차 건너뛰기</span>
            <span className="text-xs text-muted">하루 넘김</span>
          </button>
          {skip > 0 && (
            <button type="button" onClick={() => { setSkip(0); setDay(lastDay + 1); setOpId(null); }}
                    className="btn-ghost self-center">건너뛰기 취소</button>
          )}
        </div>

        {/* 건너뛴 날을 고르면 그 날 이어진 공정을 알린다 */}
        {isGap(day) && day < nextDay && (dayDate.get(day) ?? gapDate(day)) && (
          <p className="mt-3 rounded-md bg-canvas px-3 py-2 text-sm leading-relaxed text-ink">
            <b>{day}일차</b>(<span className="tnum">{dayDate.get(day) ?? gapDate(day)}</span>)는{' '}
            {runningOn(dayDate.get(day) ?? gapDate(day)).length
              ? <><b>{runningOn(dayDate.get(day) ?? gapDate(day)).join(' · ')}</b> 공정이 이어진 날입니다.</>
              : '건너뛴 날입니다.'}{' '}
            따로 적을 기록이 없습니다.
          </p>
        )}
        {skip > 0 && (
          <p className="mt-3 text-sm leading-relaxed text-muted">
            <b className="text-ink">{nextDay}일차</b>에 공정을 시작하면 {lastDay + 1}
            {skip > 1 ? `~${nextDay - 1}` : ''}일차는 건너뛴 날로 남습니다.
          </p>
        )}

        {/*
          * 고른 일차가 오늘이 아니면 알린다 (4차 감사 E1).
          *
          * 막지 않는다. 차단은 다섯 개뿐이고 (§1) 어제 일차에 오늘 정정을
          * 붙이는 것은 정상 작업이다. 다만 **모르고 그러는 것**은 막아야 한다 -
          * 종이에는 그 일차의 가장 이른 날짜 하나만 찍히므로, 오늘 작업이
          * 어제 날짜의 종이에 시각만 남은 채 들어간다.
          *
          * 사실만 적는다. 판정 문구를 쓰지 않는다 (§8.5).
          */}
        {notToday && !locked && (
          <p className="mt-3 rounded-md border border-warn/40 bg-warn-bg px-3 py-2
                        text-sm leading-relaxed text-ink">
            고른 <b>{day}일차</b>의 작업일은 <b className="tnum">{pickedDate}</b>이고
            오늘은 <b className="tnum">{today}</b>입니다.
            여기에 적으면 제조기록서에는 <b className="tnum">{pickedDate}</b>로 찍힙니다.
            {!days.includes(nextDay) && ' 오늘 것이면 새 일차를 여십시오.'}
          </p>
        )}

        {locked && (
          <p className="mt-3 rounded-md border border-ok/30 bg-ok-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
            <b>{day}일차는 마감되었습니다.</b> 기록서를 인쇄했으므로 더 이상 수정할 수 없습니다.
            누락된 것은 다음 일차에 정정 기록으로 남기십시오.
          </p>
        )}
      </section>

      {/* 공정 --------------------------------------------------------------- */}
      <section className="card py-5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-base font-semibold text-ink">{day}일차 공정</h2>
          <span className="text-sm text-muted">
            마감 <b className="tnum text-ink">{mine}</b> / {ops.length}
            {dayRecords.some((r) => !r.ended_at) && (
              <span className="ml-2 font-semibold text-warn">진행 중 {
                dayRecords.filter((r) => !r.ended_at).length
              }</span>
            )}
          </span>
        </div>

        <div className="mt-3.5 grid gap-2 sm:grid-cols-2">
          {todo.map((o) => (
            <OpTile key={o.id} o={o} state={stateOf(o)} others={othersOf(o)}
                    lots={o.after_cutting
                      ? { done: lotsDone(o).done.size, total: lotsDone(o).total }
                      : null}
                    selected={o.id === opId}
                    onPick={() => pickOp(o.id === opId ? null : o.id)} />
          ))}
        </div>

        {todo.length === 0 && (
          <p className="mt-3.5 rounded-md bg-surface-sub px-4 py-6 text-center text-sm text-muted">
            이 일차에 남은 공정이 없습니다.
          </p>
        )}

        {earlier.length > 0 && (
          <div className="mt-4 border-t border-line-soft pt-4">
            <button type="button" onClick={() => setShowEarlier((v) => !v)}
                    aria-expanded={showEarlier}
                    className="flex w-full items-center justify-between rounded-md px-1 py-2 text-left">
              <span className="text-sm font-semibold text-muted">
                앞 일차에 마감한 공정 <b className="tnum text-ink">{earlier.length}</b>
              </span>
              <span className="text-xs text-faint">
                {showEarlier ? '접기' : '기록 보기 · 재작업은 펼치십시오'}
              </span>
            </button>

            {showEarlier && (
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {earlier.map((o) => (
                  <OpTile key={o.id} o={o} state="closed" others={closedElsewhere(o)}
                          selected={o.id === opId}
                          onPick={() => pickOp(o.id === opId ? null : o.id)} />
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 선택한 공정 --------------------------------------------------------- */}
      {/*
        * 회차는 배치 전체에서 센다. 일차와 작업자로 가리면, 어제 한 공정을
        * 오늘 다시 할 때 회차가 1 로 돌아간다 (2차 검수 결함 7).
        * 실제 값은 넣을 때 DB 가 정한다 (0055). 여기 값은 미리 보여 주는 것이다.
        */}
      {op && (
        <OperationCard
          key={op.id}
          allEquipment={allEquipment}
          onEnded={(d) => goNext(op, d)}
          scrollOnMount={advanced}
          doneLotIds={op.after_cutting ? [...lotsDone(op).done] : []}
          skips={skips.filter((s) => s.operation_id === op.id)}
          flags={flags.filter((f) => f.ref === op.code)}
          recordedLotIds={records.filter((r) => r.operation_id === op.id && r.product_lot_id)
            .map((r) => r.product_lot_id as string)}
          lotsLeft={op.after_cutting
            && lotsDone(op).total > 0 && lotsDone(op).done.size < lotsDone(op).total}
          /* 이 화면의 내 일차 기록(rec 쪽) 밖에서 마감한 기록 - 다른 일차 · 다른 사람 */
          pastRecs={records
            .filter((r) => r.operation_id === op.id && r.ended_at && !dayRecords.includes(r))
            .sort((a, b) => b.day_no - a.day_no || b.attempt - a.attempt)}
          woId={woId} day={day} op={op} rec={rec} lots={lots} people={people}
          productLots={productLots} locked={locked} sheets={sheets}
          splitOp={splitOp} loadUnit={loadUnit} expiryWarnDays={expiryWarnDays}
          cutDate={pickedDate ?? today}
          dayDate={pickedDate ?? null}
          suggestDate={day > lastDay + 1 ? gapDate(day) : null}
          /* 고치기에서 고를 일차: 지금 있는 일차와 그다음 하나. 마감한 내 일차는 뺀다 */
          dayChoices={[...days, nextDay].filter((n, i, a) => a.indexOf(n) === i
            && (n === day || !lockedDays.includes(n)))}
          onMoved={(n) => { if (n !== day) setDay(n); }}
          /*
           * 회차는 (공정, 제품 로트) 로 센다 (4차 감사 E2 · 0055 와 같은 기준).
           * 로트를 가리지 않고 세면 두 번째 형명을 시작할 때 2회차라고 안내한다.
           */
          attemptCount={op.after_cutting
            ? 0
            : records.filter((r) => r.operation_id === op.id).length}
          isCut={op.id === cutOpId} finished={finished}
          sampleTiers={sampleTiers} sampleBasis={sampleBasis} band={band}
        />
      )}

      {/* 일차 마감 ----------------------------------------------------------- */}
      {!locked && dayRecords.length > 0 && (
        <CloseDayCard woId={woId} day={day} batchNo={batchNo} dayDate={dayDate.get(day) ?? ''}
                      openOps={dayRecords
                        .filter((r) => !r.ended_at)
                        .map((r) => {
                          const o = ops.find((x) => x.id === r.operation_id);
                          return (o?.name ?? '공정')
                            + (r.attempt > 1 ? ` ${r.attempt}회차` : '');
                        })} />
      )}

      {locked && (
        <div className="flex justify-end">
          <Link href={`/print/day-record/${woId}/${day}/${meId}`}
                className="btn-ghost">
            {day}일차 기록서 다시 보기
          </Link>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/** 공정 하나. 왼쪽 띠가 상태를 먼저 말한다. */
function OpTile({
  o, state, others, selected, onPick, lots,
}: {
  o: Op;
  state: 'none' | 'open' | 'done' | 'partial' | 'closed';
  /** 재단 이후 공정일 때 몇 로트가 끝났는가 */
  lots?: { done: number; total: number } | null;
  others: { names: string; days: number[] } | null;
  selected: boolean;
  onPick: () => void;
}) {
  const bar = state === 'open' ? 'bg-warn'
    /* 로트가 남았으면 초록으로 칠하지 않는다. 다 끝난 것처럼 보인다 */
    : state === 'partial' ? 'bg-warn'
    : state === 'done' ? 'bg-ok'
    : state === 'closed' ? 'bg-line-strong'
    : others ? 'bg-line-strong' : 'bg-transparent';

  return (
    <button onClick={onPick} data-on={selected}
            className={`tile no-select relative gap-1 pl-6 ${
              state === 'closed' ? 'opacity-70' : ''}`}>
      <span aria-hidden className={`absolute inset-y-2 left-2 w-1 rounded-full ${bar}`} />

      <div className="flex items-center gap-2">
        <span className="w-5 text-center text-sm font-semibold tnum text-faint">{o.seq}</span>
        <span className="flex-1 text-base font-semibold text-ink">{chem(o.name)}</span>
        {state === 'open' && <Tag tone="warn">진행 중</Tag>}
        {state === 'done' && <Tag tone="ok">마감</Tag>}
        {state === 'closed' && others && (
          <Tag tone="quiet">{others.days.length ? `${others.days.join(' · ')}일차 마감` : '건너뜀'}</Tag>
        )}
      </div>

      <div className="pl-7 text-xs text-muted">
        {o.code}
        {/*
          * 보통 몇 일차에 하는 공정인가. 오늘 어디까지 하는지 가늠하라고 적는
          * 참고값이다. 다른 일차에 기록해도 막지 않는다.
          */}
        {o.typical_day !== null && ` · 보통 ${o.typical_day}일차`}
        {o.after_cutting && (lots
          ? ` · 제품 로트 ${lots.done}/${lots.total} 마감`
          : ' · 제품 로트별')}
        {/*
          * 착수 전에도 무엇이 들어가는지 이름으로 보인다. "자재 3종" 만으로는
          * 준비를 못 한다 - 무엇 셋인지 알아야 미리 꺼내 온다 (사용자 요청).
          */}
        {o.bom.length > 0 && ` · 자재 ${o.bom.map((b) => b.item_name).join(' · ')}`}
      </div>

      {/*
        * 자격 (GMP 점검 G3 · 2026-09-11).
        *
        * **고르기 전에 보여야 한다.** 공정을 열고 나서 알려 주면 이미 손이
        * 움직인 뒤다. 목표는 사람 실수를 줄이는 것이다 (사용자 2026-09-11).
        *
        * 막지 않는다 - 누르면 열리고 기록도 남는다 (§1 - 차단은 S01~S05 뿐).
        * 자격 관리를 시작하지 않은 공정에는 아무것도 내지 않는다.
        */}
      {o.qual_managed && !o.qualified && (
        <div className="pl-7 text-xs font-semibold text-warn">
          이 공정의 유효한 자격이 없습니다
        </div>
      )}

      {others && state === 'none' && (
        <div className="pl-7 text-xs text-faint">
          {others.names} 님이 {others.days.join(' · ')}일차에 기록
        </div>
      )}
      {others && state === 'closed' && (
        <div className="pl-7 text-xs text-faint">{others.names}</div>
      )}
    </button>
  );
}

/* ---------------------------------------------------------------------------
   공정 판의 기록서 단추 - 양식마다 하나 (본 기록서가 처음 · 2026-11-12)

   한 공정에 양식이 둘 이상이면(본 기록서 + 별첨) 별첨 단추가 아래에 붙는다.
   안 적은 별첨은 «해당할 때만» 이고 빈 칸으로 세지 않는다 (lib/br-sheet 머리말).
--------------------------------------------------------------------------- */
function FormOpeners({ br, first, primary, onOpen, view = false }: {
  br: ReturnType<typeof useBrSheet>; first: string; primary: boolean; onOpen: () => void;
  /** 보기만 - 적은 것이 있는 양식만 내고 빈 칸을 세지 않는다 (마감된 일차) */
  view?: boolean;
}) {
  const forms = (br.sheet?.forms ?? []).filter((f) => !view || f.inUse);
  return (
    <>
      {forms.map((f, i) => {
        const left = formEmpty(f);
        const lead = i === 0 && primary;
        return (
          <button key={f.docId} type="button" disabled={br.pending}
                  onClick={() => br.pick(f.docId, onOpen)}
                  className={`${lead ? 'btn-primary' : 'btn-ghost'} w-full`}>
            {i === 0 ? first : `${f.label} ${view ? '보기' : '열기'}`}
            {view ? null
              : !f.inUse ? <span className="chip bg-surface-sub text-muted">해당할 때만</span>
              : left > 0 ? <span className={`chip ${lead ? 'bg-white/90' : 'bg-warn-bg'} text-warn`}>빈 칸 {left}</span>
              : null}
          </button>
        );
      })}
      {br.error && <p role="alert" className="text-sm font-semibold text-danger">{br.error}</p>}
    </>
  );
}

/* -------------------------------------------------------------------------- */

function OperationCard({
  woId, day, op, rec, lots, people, productLots, locked, sheets, splitOp, loadUnit,
  expiryWarnDays,
  attemptCount,
  isCut, finished, sampleTiers, sampleBasis, band, cutDate, dayDate, suggestDate, dayChoices, onMoved,
  allEquipment, onEnded, scrollOnMount, doneLotIds, lotsLeft, pastRecs,
  skips = [], recordedLotIds = [], flags = [],
}: {
  /** 이 공정의 확인해 볼 항목 */
  flags?: Flag[];
  /** 이 공정을 건너뛴 제품 로트 (0149) */
  skips?: Skip[];
  /** 이 공정을 기록한(진행 중 포함) 제품 로트 - 건너뛸 수 없다 */
  recordedLotIds?: string[];
  /** 건너뛰어 연 새 일차의 날짜 - 시작 칸의 작업일을 이 날로 채운다 */
  suggestDate?: string | null;
  allEquipment: EquipOpt[];
  /** 이 공정을 다른 일차 · 다른 사람이 마감한 기록 (최근 것부터). 기록서를 보기만으로 연다 */
  pastRecs: Rec[];
  /** 공정을 마감했다. 현장 판이 다음 공정으로 넘긴다 (day: 끝나는 일차로 갔으면 그 일차 · 0148) */
  onEnded: (day?: number) => void;
  scrollOnMount: boolean;
  /** 재단 이후 공정에서 이미 마감한 제품 로트 */
  doneLotIds: string[];
  /** 재단 이후 공정에 아직 남은 제품 로트가 있는가 */
  lotsLeft: boolean;
  woId: string; day: number; op: Op; rec: Rec | null; lots: LotOpt[];
  people: PersonOpt[]; productLots: PlOpt[]; locked: boolean; sheets: number;
  splitOp: string | null; loadUnit: string | null; expiryWarnDays: number;
  attemptCount: number;
  isCut: boolean; finished: FinOpt[]; band: string | null;
  sampleTiers: SampleTier[]; sampleBasis: string | null;
  /** 이 일차의 작업일. 재단이면 제조일 기본값이 된다 */
  cutDate: string;
  /** 이 일차에 이미 적힌 작업일 (없으면 null). 시작 칸이 다른 날을 고르면 알린다 */
  dayDate: string | null;
  /** 기록을 옮길 수 있는 일차 */
  dayChoices: number[];
  /** 기록을 다른 일차로 옮겼다. 현장 판이 그 일차를 연다 */
  onMoved: (day: number) => void;
}) {
  const running = !!rec && !rec.ended_at;
  /* 일차 · 작업일 · 시각 고치기 (0139). 마감 전 기록만 */
  const [fixing, setFixing] = useState(false);
  /* 마감된 일차여도 읽는다 - 적은 것을 보기만으로 연다 (사용자 2026-11-12) */
  const br = useBrSheet(op.has_form && rec ? rec.id : null);
  const hasForm = !!op.has_form && !br.noForm;
  const [open, setOpen] = useState(false);
  /* «앞서 마감한 기록» 에서 고른 기록 - 보기만 */
  const [viewId, setViewId] = useState<string | null>(null);
  /* 시작하면 기록서를 바로 연다 (사용자 2026-11-11 «작업 시작하면 제조기록서가 바로 뜨고») */
  const [wantOpen, setWantOpen] = useState(false);
  const [restart, setRestart] = useState(false);
  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    if (scrollOnMount) top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, []);
  useEffect(() => {
    if (wantOpen && running && br.sheet) { setOpen(true); setWantOpen(false); }
    if (wantOpen && br.noForm) setWantOpen(false);
  }, [wantOpen, running, br.sheet, br.noForm]);

  const ctx: SheetCtx = {
    woId, linked: op.equipment, allEquipment, bom: op.bom, lots,
    issues: rec?.issues ?? [], expiryWarnDays, sheets, loadUnit,
  };
  /*
   * 시각 줄에 고를 설비 (0179) - 그 공정에 걸린 설비와 이 기록에 쓴 설비. 겹치면 하나로
   */
  const timeOpts: EquipOpt[] = [
    ...op.equipment,
    ...allEquipment.filter((e) => (br.sheet?.equipRefs ?? []).includes(e.id)),
  ].filter((e, i, all) => all.findIndex((x) => x.id === e.id) === i);
  const recorded = new Set((rec?.issues ?? []).map((x) => x.item_id));
  /*
   * 기록서 자재 칸에 «-»(사용 안 함)로 적은 자재 (사용자 2026-11-20 «파우치 라벨이랑 인디케이터는
   * 사용 안할수도»). 빠진 자재로 세지 않고, 공정 마감 때 사유(«사용 안 함 · 파우치 라벨»)로 남긴다.
   */
  const unusedCodes = new Set((br.sheet?.pages ?? [])
    .flatMap((p) => p.tables.flatMap((t) => t.rows.flatMap((r) => r.cells)))
    .filter((c) => c.k === 'lot' && c.v === '-' && c.ic).map((c) => c.ic as string));
  const unused = op.bom.filter((b) => unusedCodes.has(b.item_code) && !recorded.has(b.item_id))
    .map((b) => b.item_name);
  const missing = op.bom.filter((b) =>
    b.lot_tracked !== false && !recorded.has(b.item_id) && !unusedCodes.has(b.item_code));
  /* 마감한 공정이면 시작 양식을 곧장 내지 않는다. 재단 이후 공정에 남은 로트가 있으면 낸다 */
  const showStart = !rec || (!!rec.ended_at && (restart || lotsLeft));

  /*
   * 앞서 마감한 기록 (사용자 2026-11-12 «마감된 공정을 누르면 제조기록서를 다시 한번 살펴
   * 볼수 있도록. 수정은 당연히 안돼지만 적은 내용은 볼수있게»). 다른 일차 · 다른 사람의
   * 기록이라 여기서는 보기만이다. 재단 이후 공정은 로트마다 기록이 있어 셋이 넘으면 접는다.
   */
  const pastButton = (r: Rec) => (
    <button key={r.id} type="button" onClick={() => setViewId(r.id)} className="btn-ghost w-full">
      {r.day_no}일차 · {r.worker_name}
      {r.attempt > 1 && ` · ${r.attempt}회차`}
      {r.product_lot_no && <> · <span className="font-mono">{r.product_lot_no}</span></>}
      {' '}제조기록서 보기
    </button>
  );
  const pastBlock = op.has_form && pastRecs.length > 0 ? (
    <div className={`space-y-2 ${rec ? 'border-t border-line-soft pt-3' : 'pt-4'}`}>
      <p className="text-xs text-muted">앞서 마감한 기록</p>
      {pastRecs.slice(0, 3).map(pastButton)}
      {pastRecs.length > 3 && (
        <details>
          <summary className="cursor-pointer py-1 text-sm font-semibold text-muted">
            나머지 <b className="tnum">{pastRecs.length - 3}</b>건
          </summary>
          <div className="mt-2 space-y-2">{pastRecs.slice(3).map(pastButton)}</div>
        </details>
      )}
    </div>
  ) : null;

  return (
    <section ref={top} className="card scroll-mt-4 overflow-hidden">
      <header className="section-head bg-brand-soft">
        <div>
          <h2 className="text-base font-semibold text-ink">{chem(op.name)}</h2>
          <p className="text-xs text-muted">{op.code}</p>
        </div>
        {rec && (
          <div className="ml-auto text-right text-xs text-muted">
            <div>{rec.day_no}일차 · <span className="tnum">{fmtDate(rec.work_date)}</span></div>
            <div>시작 <span className="tnum">{fmtDateTime(rec.started_at)}</span></div>
            {rec.ended_at && <div>종료 <span className="tnum">{fmtDateTime(rec.ended_at)}</span></div>}
            {rec.attempt > 1 && <div className="text-warn">{rec.attempt}회차</div>}
          </div>
        )}
      </header>

      {/*
        * 일차 · 작업일 · 시각 고치기 (0139 · 사용자 2026-11-20 «작성 일차(작업일)를 고칠 수
        * 있는 권한»). 마감 전 내 기록만 - 잠긴 묶음은 열지 않는다. 남의 기록은 배치 화면에서
        * 생산관리자가 고친다. 누가 고칠 수 있는지는 DB 가 본다.
        */}
      {rec && !locked && (fixing ? (
        <RecordFixForm woId={woId} rec={rec} dayChoices={dayChoices}
                       onCancel={() => setFixing(false)}
                       onDone={(n) => { setFixing(false); onMoved(n); }} />
      ) : (
        <div className="border-b border-line-soft py-2 text-right">
          <button type="button" onClick={() => setFixing(true)} className="btn-quiet">
            일차 · 작업일 · 시각 고치기
          </button>
        </div>
      ))}

      {!rec && pastBlock}

      {skippable(op) && !locked && (
        <SkipCard woId={woId} op={op} productLots={productLots} skips={skips} recordedLotIds={recordedLotIds} />
      )}

      {locked ? (
        <div className="space-y-3 py-4">
          <p className="text-sm text-muted">마감된 일차입니다.</p>
          {rec && hasForm && (br.sheet ? (
            <FormOpeners br={br} first="제조기록서 보기" primary={false} view onOpen={() => setOpen(true)} />
          ) : (
            <button type="button" disabled className="btn-ghost w-full">기록서를 읽는 중</button>
          ))}
        </div>
      ) : showStart ? (
        <StartCard woId={woId} day={day} dayDate={dayDate} suggestDate={suggestDate} op={op} people={people}
                   productLots={productLots} attempt={attemptCount + 1}
                   done={!!rec?.ended_at && !op.after_cutting} splitOp={splitOp}
                   doneLotIds={doneLotIds} skippedLotIds={skips.map((s) => s.product_lot_id)}
                   onStarted={() => { setRestart(false); if (op.has_form) setWantOpen(true); }} />
      ) : rec && rec.ended_at ? (
        /*
         * 마감한 공정 (UI/UX 검수 2026-11-11). 전에는 같은 자리에 시작 양식이 다시 떠
         * 다음 손이 «2회차 시작» 으로 갔다. 재작업은 한 번 더 눌러야 열린다.
         */
        <div className="space-y-3 py-4">
          <p className="rounded-md bg-ok-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
            <b>{chem(op.name)}</b>을 마감했습니다.
            {' '}시작 <span className="tnum">{fmtDateTime(rec.started_at)}</span>
            {' '}· 종료 <span className="tnum">{fmtDateTime(rec.ended_at)}</span>
          </p>
          {hasForm && br.sheet && (
            <FormOpeners br={br} first="제조기록서 보기 · 고치기" primary={false} onOpen={() => setOpen(true)} />
          )}
          <button type="button" onClick={() => setRestart(true)} className="btn-quiet w-full">
            재작업으로 다시 시작 ({attemptCount + 1}회차)
          </button>
        </div>
      ) : rec && hasForm ? (
        /*
         * 기록서가 있는 공정 (기록서 중심 화면 2026-11-11). 설비 · 자재 · 확인 · 마감을
         * 기록서 창에서 한다. 양식에 칸이 없는 자재만 아래 접힘에서 넣는다.
         */
        <div className="space-y-3 py-4">
          {op.qual_managed && !op.qualified && (
            <p className="rounded-md border border-warn/40 bg-warn-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
              이 공정의 <b>유효한 자격이 없습니다.</b> 기록은 남길 수 있으나 검토에서 짚힙니다.
              생산관리자에게 알리십시오.
            </p>
          )}
          {br.sheet ? (
            <FormOpeners br={br} first="제조기록서 열기" primary onOpen={() => setOpen(true)} />
          ) : (
            <button type="button" disabled className="btn-primary w-full">기록서를 읽는 중</button>
          )}
          <details className="rounded-md border border-line-soft px-3 py-2">
            <summary className="cursor-pointer py-1 text-sm font-semibold text-muted">
              기록서에 칸이 없는 자재 넣기
            </summary>
            <MaterialForm woId={woId} rec={rec} op={op} lots={lots} sheets={sheets}
                          loadUnit={loadUnit} expiryWarnDays={expiryWarnDays} />
          </details>
          <EndForm woId={woId} rec={rec} op={op} missing={missing} unused={unused} flags={flags}
                   empty={br.sheet ? emptyOf(br.sheet) : 0} onEnded={onEnded} />
        </div>
      ) : rec ? (
        <RunningCard woId={woId} op={op} rec={rec} lots={lots} sheets={sheets}
                     loadUnit={loadUnit} expiryWarnDays={expiryWarnDays} onEnded={onEnded} />
      ) : null}

      {rec && pastBlock}

      {open && br.sheet && (
        <BrSheetView sheet={br.sheet} onSheet={br.setSheet} onClose={() => setOpen(false)}
                     busy={br.pending} ctx={ctx} readOnly={locked}
                     timeEquip={{ opts: timeOpts, save: (docId, field, ids) => setTimeEquipment(br.sheet!.recordId, docId, field, ids) }}
                     endSlot={running && rec ? (cancel) => (
                       <EndForm woId={woId} rec={rec} op={op} missing={missing} unused={unused} flags={flags} compact
                                empty={emptyOf(br.sheet!)} onCancel={cancel}
                                onEnded={(d) => { setOpen(false); onEnded(d); }} />
                     ) : undefined} />
      )}
      {viewId && <SheetViewer recordId={viewId} ctx={ctx} onClose={() => setViewId(null)} />}

      {/*
        * 재단 결과는 재단한 사람이 재단한 자리에서 적는다 (사용자 지적).
        * 공정을 시작해야 칸이 열린다 - 시작하지 않은 사람이 결과부터 적는 일을
        * 막는 건 DB 가 하지만, 화면에서도 순서를 보여 준다.
        */}
      {isCut && rec && (
        <CutPanel woId={woId} finished={finished} lots={productLots}
                  sampleTiers={sampleTiers} sampleBasis={sampleBasis} band={band}
                  splitOp={splitOp} cutDate={cutDate} />
      )}

      {rec && rec.issues.length > 0 && (
        <div className="border-t border-line">
          {/*
            * 투입한 줄. 잘못 적었으면 눌러서 고친다 (§1 지우지는 않는다).
            * 인쇄해서 잠긴 뒤에는 열리지 않는다 - 그때는 다음 일차에 정정
            * 기록으로 남긴다.
            */}
          {rec.issues.map((x) => (
            <IssueRow key={x.id} woId={woId} x={x} locked={locked} />
          ))}

          {/*
            * 반납은 로트로 돌아간다. 어느 줄에서 돌아왔는지는 자료에 없으므로
            * 줄마다 붙이지 않고 로트별로 한 번만 적는다. 같은 로트를 두 줄에
            * 넣었을 때 줄마다 "반납 2통" 이 뜨면 4통이 돌아간 것처럼 읽힌다.
            */}
          {[...new Map(
            rec.issues
              .filter((x) => x.returned && Number(x.returned) > 0)
              .map((x) => [x.lot_no, x]),
          ).values()].map((x) => (
            <p key={x.lot_no}
               className="border-t border-line-soft bg-warn-bg px-4 py-2 text-xs leading-relaxed text-ink">
              <b className="font-mono">{x.lot_no}</b> 반납{' '}
              <b className="tnum">{num(x.returned)}</b> {x.usage_uom} · 이 배치에서 원 로트로 되돌림
            </p>
          ))}
        </div>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------------------
   제품 로트의 공정 건너뛰기 (0149 · 사용자 2026-11-20 «멸균 선량 샘플같은건 멸균을 따로
   안하니까 멸균 제조기록은 스킵 가능하도록»). 아직 기록하지 않은 로트만 건너뛴다. 건너뛴
   로트에는 그 공정 기록이 생기지 않는다. 잘못 건너뛰었으면 취소하고 기록한다.
--------------------------------------------------------------------------- */
const SKIP_WHY = ['멸균 선량 샘플', '멸균하지 않는 시험 샘플'];
const UNSKIP_WHY = ['잘못 건너뜀', '멸균하기로 함'];

function SkipCard({ woId, op, productLots, skips, recordedLotIds }: {
  woId: string; op: Op; productLots: PlOpt[]; skips: Skip[]; recordedLotIds: string[];
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(skipLot, {});
  const [undoState, undoAction, undoPending] = useActionState<FormState, FormData>(unskipLot, {});
  const [pick, setPick] = useState<string | null>(null);
  const [undo, setUndo] = useState<string | null>(null);
  useEffect(() => { if (state.ok) setPick(null); }, [state]);
  useEffect(() => { if (undoState.ok) setUndo(null); }, [undoState]);
  const open = productLots.filter((p) =>
    !recordedLotIds.includes(p.id) && !skips.some((s) => s.product_lot_id === p.id));
  if (open.length === 0 && skips.length === 0) return null;
  const lotNo = (id: string) => productLots.find((p) => p.id === id)?.lot_no ?? '';

  return (
    <div className="space-y-3 border-b border-line-soft py-4">
      <div>
        <p className="text-sm font-semibold text-ink">{chem(op.name)} 건너뛰기</p>
        <p className="mt-0.5 text-sm leading-relaxed text-muted">
          멸균 선량 샘플처럼 {chem(op.name)}을 거치지 않는 제품 로트는 건너뜁니다.
          건너뛴 로트에는 {chem(op.name)} 제조기록이 생기지 않습니다.
        </p>
      </div>

      {skips.map((s) => (
        <div key={s.id} className="rounded-md bg-canvas px-3 py-2.5 text-sm text-ink">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono font-semibold">{lotNo(s.product_lot_id)}</span>
            <Tag tone="quiet">건너뜀</Tag>
            <span className="text-muted">{s.reason} · {s.by_name} · <span className="tnum">{s.at}</span></span>
            {undo !== s.id && (
              <button type="button" onClick={() => setUndo(s.id)} className="btn-quiet ml-auto">취소</button>
            )}
          </div>
          {undo === s.id && (
            <form action={undoAction} className="mt-2 space-y-2">
              <input type="hidden" name="work_order_id" value={woId} />
              <input type="hidden" name="skip_id" value={s.id} />
              <PresetPicker name="reason" label="취소하는 까닭" presets={UNSKIP_WHY} allowNone={false} />
              <Msg state={undoState} />
              <div className="flex gap-2">
                <button type="button" onClick={() => setUndo(null)} className="btn-ghost">닫기</button>
                <button type="submit" disabled={undoPending} className="btn-primary flex-1">건너뛰기 취소</button>
              </div>
            </form>
          )}
        </div>
      ))}

      {open.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {open.map((p) => (
            <button key={p.id} type="button" onClick={() => setPick(pick === p.id ? null : p.id)}
                    data-on={pick === p.id} className="tile">
              <span className="font-mono text-base font-semibold">{p.lot_no}</span>
              <span className="text-xs text-muted">건너뛰기</span>
            </button>
          ))}
        </div>
      )}
      {pick && (
        <form action={action} className="space-y-2">
          <input type="hidden" name="work_order_id" value={woId} />
          <input type="hidden" name="operation_id" value={op.id} />
          <input type="hidden" name="product_lot_id" value={pick} />
          <PresetPicker name="reason" label="건너뛰는 까닭" presets={SKIP_WHY} allowNone={false} />
          <Msg state={state} />
          <button type="submit" disabled={pending} className="btn-primary w-full">
            <span className="font-mono">{lotNo(pick)}</span> {chem(op.name)} 건너뛰기
          </button>
        </form>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function StartCard({ woId, day, dayDate, suggestDate, op, people, productLots, attempt, done, splitOp, doneLotIds = [], skippedLotIds = [], onStarted }: {
  woId: string; day: number; op: Op; people: PersonOpt[]; productLots: PlOpt[];
  /** 이 일차에 이미 적힌 작업일 (없으면 null) */
  dayDate: string | null;
  /** 건너뛰어 연 새 일차의 날짜 (일차 건너뛰기) */
  suggestDate?: string | null;
  attempt: number; done: boolean; splitOp: string | null;
  /** 재단 이후 공정에서 이미 마감한 제품 로트 */
  doneLotIds?: string[];
  /** 이 공정을 건너뛴 제품 로트 (0149) - 고를 수 없다 */
  skippedLotIds?: string[];
  /** 시작했다. 기록서가 있는 공정이면 카드가 기록서를 연다 */
  onStarted?: () => void;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(startRecord, {});
  useEffect(() => { if (state.ok) onStarted?.(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [state]);
  const [rotation, setRotation] = useState('');
  /* 남은 제품 로트가 하나면 미리 고른다 */
  const leftLots = productLots.filter((p) => !doneLotIds.includes(p.id));
  const [lot, setLot] = useState(leftLots.length === 1 ? leftLots[0].id : '');
  /*
   * 설비를 하나만 걸어 둔 공정이면 눌러야 할 것이 하나뿐이라 미리 골라 둔다.
   * 장갑 낀 손으로 답이 정해진 타일을 한 번 더 누르게 만들 이유가 없다.
   *
   * 여럿을 고를 수 있다 (0133 · 사용자 2026-11-11 «설비 여러개를 한번에 쓰는 경우»).
   * 첫 설비가 equipment_ref, 나머지가 extra_equipment_refs 로 간다.
   */
  // 대장을 가리키는 참조를 보낸다. 코드는 DB 가 그 시점 대장에서 떠 온다
  const [equip, setEquip] = useState<string[]>(
    op.equipment.length === 1 ? [op.equipment[0].id] : []);
  /*
   * 작업일 · 시작 시각은 사람이 적는다 (0139 · 사용자 2026-11-20 «일자가 자동으로 들어가면
   * 안 됩니다»). 지금으로 채워 두고, 손대기 전까지는 지금을 따라간다. 종이를 옮겨 적는
   * 날에는 종이의 날짜와 시각으로 바꾼다.
   */
  const now = useNowLocal();
  const [wd, setWd] = useState<string | null>(null);
  const [tm, setTm] = useState<string | null>(null);
  /* 일차를 건너뛰어 연 새 일차는 그 날짜로 (오늘보다 뒤면 오늘) */
  const dateVal = wd ?? (suggestDate && suggestDate < now.slice(0, 10) ? suggestDate : now.slice(0, 10));
  const timeVal = tm ?? now.slice(11, 16);
  const uid = useId();

  return (
    <form action={action} className="space-y-4 py-4">
      <input type="hidden" name="work_order_id" value={woId} />
      <input type="hidden" name="operation_id" value={op.id} />
      <input type="hidden" name="day_no" value={day} />
      <input type="hidden" name="attempt" value={attempt} />
      <input type="hidden" name="rotation_worker_id" value={rotation} />
      <input type="hidden" name="product_lot_id" value={lot} />
      <input type="hidden" name="equipment_ref" value={equip[0] ?? ''} />
      <input type="hidden" name="extra_equipment_refs" value={equip.slice(1).join(',')} />

      {done && (
        <p className="rounded-md bg-warn-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
          이 공정은 이미 마감했습니다. 다시 시작하면 <b>{attempt}회차</b>로 기록됩니다.
          재작업이나 재세척일 때만 쓰십시오.
        </p>
      )}

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="label" htmlFor={`${uid}-wd`}>{day}일차 작업일</label>
          <input id={`${uid}-wd`} name="work_date" type="date" required value={dateVal}
                 max={now.slice(0, 10)} onChange={(e) => setWd(e.target.value)}
                 className="input tnum text-base" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-tm`}>시작 시각</label>
          <input id={`${uid}-tm`} name="start_time" type="time" required value={timeVal}
                 onChange={(e) => setTm(e.target.value)} className="input tnum text-base" />
        </div>
      </div>
      {dayDate && dateVal !== dayDate && (
        <p className="rounded-md bg-warn-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
          {day}일차의 다른 기록은 <b className="tnum">{dayDate}</b>에 했습니다.
          다른 날 한 작업이면 위에서 새 일차를 고르십시오.
        </p>
      )}

      {op.after_cutting && (
        <div>
          <span className="label">제품 로트{splitOp ? ` (${splitOp} 이후 공정)` : ''}</span>
          {productLots.length === 0 ? (
            <p className="rounded-md bg-danger-bg px-3 py-2.5 text-sm text-danger">
              아직 제조번호가 붙지 않았습니다.
              {splitOp ? ` ${splitOp} 전에는 ` : ' 그 전에는 '}이 공정을 기록할 수 없습니다.
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {productLots.map((p) => (
                <button key={p.id} type="button" onClick={() => setLot(p.id)}
                        disabled={skippedLotIds.includes(p.id)}
                        data-on={lot === p.id} className="tile">
                  <span className="flex items-center gap-2 font-mono text-base font-semibold">
                    {p.lot_no}
                    {skippedLotIds.includes(p.id) ? <Tag tone="quiet">건너뜀</Tag>
                      : doneLotIds.includes(p.id) && <Tag tone="ok">마감함</Tag>}
                  </span>
                  <span className="text-xs text-muted">{p.item_name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/*
        * 설비.
        *
        * 강제하지 않는다. 고르지 않아도 공정은 시작된다 - 차단은 S01~S05 뿐이고
        * 설비 미기록은 그중에 없다. 이 공정에 걸린 설비가 없으면 칸 자체가
        * 나오지 않는다.
        */}
      {/*
        * 기록서가 있는 공정은 설비를 기록서의 기기번호 칸에서 고른다 (기록서 중심 화면).
        * 여기서는 걸린 설비가 하나면 미리 고른 것을 그대로 보낸다 - 누를 것이 없다.
        */}
      {op.has_form && op.equipment.length > 0 && (
        <p className="text-sm text-muted">
          설비는 시작하면 뜨는 제조기록서의 <b className="text-ink">기기번호 칸</b>에서 고릅니다.
          {op.equipment.length === 1 && <> 이 공정에 걸린 설비 <b className="font-mono text-ink">{op.equipment[0].code}</b> 를 미리 골라 둡니다.</>}
        </p>
      )}
      {!op.has_form && op.equipment.length > 0 && (
        <div>
          <span className="label">설비 (여럿 고를 수 있음)</span>
          <div className="grid gap-2 sm:grid-cols-2">
            {/*
              * 밸리데이션 기한이 지난 설비는 타일에 그 사실이 붙는다. 골라도
              * 기록은 진행된다 - 차단은 S01~S05 뿐이고, 검토 지원이 사용일
              * 기준으로 다시 짚는다 (§8.5). 현장에서 판단을 요구하지 않고
              * 사실을 보여 준다.
              */}
            {op.equipment.map((q) => {
              const exempt = q.check_cycle === 'NONE';
              const gone = !exempt && (!q.valid_until || q.valid_until < todayKST());
              return (
                <button key={q.code} type="button"
                        onClick={() => setEquip((v) => (v.includes(q.id) ? v.filter((x) => x !== q.id) : [...v, q.id]))}
                        data-on={equip.includes(q.id)} className="tile">
                  <span className="flex items-center gap-2 font-mono text-base font-semibold">
                    {q.code}
                    {gone && (
                      <span className="chip bg-danger-bg text-danger">
                        {q.valid_until ? '밸리데이션 기한 경과' : '밸리데이션 기록 없음'}
                      </span>
                    )}
                  </span>
                  <span className="text-xs text-muted">
                    {q.name}
                    {exempt && <> · 검교정 대상 아님</>}
                    {!exempt && q.valid_until && !gone && (
                      <> · {isNoExpiry(q.valid_until) ? '최초 1회 검교정' : <>밸리데이션 만료 {q.valid_until}</>}</>
                    )}
                    {q.valid_until && gone && <> · 만료 {q.valid_until}</>}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/*
        * 순환자.
        *
        * 사람이 몇 안 되면 타일이 낫다. 한 번 눌러 고르고 무엇이 골라졌는지
        * 한눈에 보인다. 그런데 사람이 늘면 타일이 화면을 덮어 정작 아래의
        * 시작 단추가 밀려 내려간다 (사용자 지적).
        *
        * 그래서 넘어가면 목록으로 바꾼다. 태블릿에서 목록을 누르면 전체 화면
        * 고르개가 떠서 손가락으로도 고르기 쉽다. 어느 쪽이든 고르지 않으면
        * 없음이다 - 순환자는 원래 없을 수 있는 자리다 (§11 "공정당 0~1명").
        */}
      <div>
        <span className="label">순환자 (고르지 않으면 없음)</span>
        {people.length > ROTATION_TILE_MAX ? (
          <select
            value={rotation}
            onChange={(e) => setRotation(e.target.value)}
            className="input text-base"
            aria-label="순환자"
          >
            <option value="">없음</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>{p.full_name}</option>
            ))}
          </select>
        ) : (
          <div className="grid gap-2 sm:grid-cols-3">
            <button type="button" onClick={() => setRotation('')}
                    data-on={rotation === ''} className="tile items-center text-center">
              <span className="text-sm font-semibold">없음</span>
            </button>
            {people.map((p) => (
              <button key={p.id} type="button" onClick={() => setRotation(p.id)}
                      data-on={rotation === p.id} className="tile items-center text-center">
                <span className="text-sm font-semibold">{p.full_name}</span>
              </button>
            ))}
          </div>
        )}
        <p className="mt-2 text-xs text-muted">
          순환자는 서명하지 않습니다. 이름만 기록서에 나옵니다.
        </p>
      </div>

      <Msg state={state} />

      <button type="submit" disabled={pending || (op.after_cutting && !lot)}
              className="btn-primary w-full">
        {pending ? '시작하는 중' : `${chem(op.name)} 시작`}
      </button>
      {op.has_form && (
        <p className="text-center text-xs text-muted">시작하면 이 공정의 제조기록서가 바로 뜹니다.</p>
      )}
    </form>
  );
}

/* -------------------------------------------------------------------------- */

function RunningCard({ woId, op, rec, lots, sheets, loadUnit, expiryWarnDays, onEnded }: {
  woId: string; op: Op; rec: Rec; lots: LotOpt[]; sheets: number;
  loadUnit: string | null; expiryWarnDays: number; onEnded?: (day?: number) => void;
}) {
  const recorded = new Set(rec.issues.map((x) => x.item_id));
  /* 로트 없이 쓰는 소모품은 적을 것이 없다. 남은 자재로 세지 않는다 (0129 · S05 와 같은 규칙) */
  const missing = op.bom.filter((b) => b.lot_tracked !== false && !recorded.has(b.item_id));

  return (
    <div>
      {/*
        * 자격 (GMP 점검 G3 · 2026-09-11).
        *
        * **막지 않는다.** 이미 하고 있는 작업을 시스템이 없던 일로 만들 수는
        * 없다 (§1 - 차단은 S01~S05 뿐). 목표는 사람 실수를 줄이는 것이지
        * 사람을 막는 것이 아니다 (사용자 2026-09-11).
        *
        * 자격 관리를 시작하지 않은 공정에는 아무것도 내지 않는다.
        */}
      {op.qual_managed && !op.qualified && (
        <p className="border-b border-warn/40 bg-warn-bg px-4 py-2.5 text-sm leading-relaxed text-ink">
          이 공정의 <b>유효한 자격이 없습니다.</b> 기록은 남길 수 있으나
          검토에서 짚힙니다. 생산관리자에게 알리십시오.
        </p>
      )}
      {/*
        * 자재 투입과 공정 마감을 위아래로 둔다 (UI/UX 검수 2026-11-11). 전에는 탭으로
        * 갈려 마감하려면 탭을 한 번 더 눌렀다.
        */}
      <MaterialForm woId={woId} rec={rec} op={op} lots={lots} sheets={sheets}
                    loadUnit={loadUnit} expiryWarnDays={expiryWarnDays} />
      {(op.label_items?.length ?? 0) > 0 && (
        <div className="border-t border-line">
          <LabelPrintCard woId={woId} rec={rec} items={op.label_items ?? []} />
        </div>
      )}
      <div className="border-t border-line">
        <EndForm woId={woId} rec={rec} op={op} missing={missing} onEnded={onEnded} />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   라벨 출력 수량 (0186 · 사용자 2026-11-30 «매번 라벨 프린트 수량을 적을수 있도록»)

   출력할 때마다 장수를 적는다. 리본은 DB 가 그 장수로 재고에서 줄인다. 제조기록서에는 나가지
   않는다. 잘못 적은 줄은 지우면 리본이 돌아간다.
--------------------------------------------------------------------------- */
function LabelPrintCard({ woId, rec, items }: { woId: string; rec: Rec; items: LabelItem[] }) {
  const [state, action, pending] = useActionState<FormState, FormData>(recordLabelPrint, {});
  const [pick, setPick] = useState(items[0]?.item_id ?? '');
  const [gen, setGen] = useState(0);
  useEffect(() => { if (state.ok) setGen((g) => g + 1); }, [state]);
  const item = items.find((x) => x.item_id === pick) ?? items[0];
  const prints = rec.label_prints ?? [];
  const totals = new Map<string, { qty: number; m: number }>();
  for (const p of prints) {
    const t = totals.get(p.label_code) ?? { qty: 0, m: 0 };
    totals.set(p.label_code, { qty: t.qty + p.qty, m: t.m + Number(p.ribbon_m ?? 0) });
  }

  return (
    <div className="space-y-4 p-4">
      <div>
        <h3 className="text-base font-semibold text-ink">라벨 출력 수량</h3>
        <p className="mt-0.5 text-sm leading-relaxed text-muted">
          출력할 때마다 장수를 적습니다. 리본 재고가 이 장수만큼 줄고, 제조기록서에는 나가지 않습니다.
          {item?.consumes && <> {item.name} 재고도 같은 장수만큼 줄어듭니다.</>}
        </p>
      </div>

      <form key={gen} action={action} className="space-y-4">
        <input type="hidden" name="work_order_id" value={woId} />
        <input type="hidden" name="process_record_id" value={rec.id} />
        <input type="hidden" name="label_item_id" value={item?.item_id ?? ''} />
        {items.length > 1 && (
          <div className="grid grid-cols-2 gap-2">
            {items.map((x) => (
              <button key={x.item_id} type="button" onClick={() => setPick(x.item_id)} data-on={x.item_id === item?.item_id}
                      className="tile items-center py-3 text-center">
                <span className="text-base font-semibold">{x.name}</span>
                <span className="font-mono text-xs text-muted">{x.code}</span>
              </button>
            ))}
          </div>
        )}
        <NumPad name="qty" label={`${item?.name ?? '라벨'} 출력 장수`} unit="장" allowDecimal={false}
                hint={item?.ribbon_ok
                  ? <>1장에 리본 {num(item.ribbon_mm ?? 0)} mm · {item.ribbon_name}</>
                  : <span className="text-warn">리본 양을 셀 수 없어 리본 재고는 줄지 않습니다. 관리자에게 알리십시오.</span>} />
        <Msg state={state} />
        <button type="submit" disabled={pending || !item} className="btn-primary w-full">출력 수량 적기</button>
      </form>

      {prints.length > 0 && (
        <div>
          <p className="text-sm font-semibold text-ink">
            이 기록의 출력
            {[...totals.entries()].map(([code, t]) => (
              <span key={code} className="ml-2 text-sm font-normal text-muted">
                <span className="font-mono">{code}</span> <b className="tnum text-ink">{t.qty.toLocaleString('ko-KR')}</b>장
                {t.m > 0 && <> · 리본 <span className="tnum">{num(Math.round(t.m * 100) / 100)}</span> m</>}
              </span>
            ))}
          </p>
          <ul className="mt-2 divide-y divide-line rounded-md border border-line">
            {prints.map((p) => <LabelPrintRow key={p.id} woId={woId} p={p} />)}
          </ul>
        </div>
      )}
    </div>
  );
}

function LabelPrintRow({ woId, p }: { woId: string; p: LabelPrint }) {
  const [state, action, pending] = useActionState<FormState, FormData>(deleteLabelPrint, {});
  const [ask, setAsk] = useState(false);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
      <span>{p.label_name}</span>
      <b className="tnum text-ink">{p.qty.toLocaleString('ko-KR')}장</b>
      {p.ribbon_m != null && <span className="tnum text-muted">리본 {num(Math.round(Number(p.ribbon_m) * 100) / 100)} m</span>}
      <span className="tnum text-xs text-faint">{p.at} · {p.by_name}</span>
      <span className="ml-auto flex items-center gap-2">
        {!ask ? (
          <button type="button" onClick={() => setAsk(true)} className="qd-text-action qd-text-action--danger">지우기</button>
        ) : (
          <form action={action} className="flex items-center gap-2">
            <input type="hidden" name="work_order_id" value={woId} />
            <input type="hidden" name="id" value={p.id} />
            <span className="text-xs text-muted">지우면 줄인 재고가 돌아갑니다</span>
            <button type="submit" disabled={pending} className="btn-danger">지우기</button>
            <button type="button" onClick={() => setAsk(false)} className="btn-ghost">취소</button>
          </form>
        )}
      </span>
      {state.error && <span className="w-full text-xs text-danger">{state.error}</span>}
    </li>
  );
}

function MaterialForm({ woId, rec, op, lots, sheets, loadUnit, expiryWarnDays }: {
  woId: string; rec: Rec; op: Op; lots: LotOpt[]; sheets: number;
  loadUnit: string | null; expiryWarnDays: number;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(issueMaterial, {});
  const [lotId, setLotId] = useState('');
  /*
   * 구성표 밖 로트도 고를 수 있게 한다 (사용자 2026-11-11 «기록에 없는 경우라면 버튼
   * 한번 더 눌러서 전체 리스트»). 전에는 구성표에 자재가 있으면 그 밖의 로트는 고를
   * 길이 없었다. 고른 것은 그대로 기록되고 검토가 «표준서 밖» 으로 짚는다 (0135).
   */
  const [all, setAll] = useState(false);

  const bomItems = new Set(op.bom.map((b) => b.item_id));
  const listed = lots.filter((l) => bomItems.size === 0 || bomItems.has(l.item_id));
  const pool = all ? lots : listed;
  const lot = pool.find((l) => l.id === lotId);
  const bom = op.bom.find((b) => b.item_id === lot?.item_id);
  /* 개당 자재는 이 기록의 개수로 (0194 expected_units). 공정 단위 값(required)은 그 배치의 개수다 */
  const reqOf = (b: Op['bom'][number]): string | null =>
    b.per_unit != null && rec.units != null ? String(Number(b.per_unit) * rec.units) : b.required;
  const needRaw = bom ? reqOf(bom) : null;
  const need = needRaw ? Number(needRaw) : null;

  /*
   * 이 공정에 무엇이 들어가는지 먼저 보인다 (사용자 요청 2026-09-01).
   *
   * 전에는 머리줄에 "자재 3종" 이라는 숫자만 있었다. 무엇 셋인지는 공정 마감을
   * 눌러 막혀야 알았다. 작업자가 종이 제조기록서를 따로 펴 놓고 대조하고 있었던
   * 셈이다.
   *
   * 기록된 것과 아직인 것을 함께 표시하되 **판정하지 않는다** (§1). "빠졌다"
   * 가 아니라 "아직 기록되지 않았다" 이고, S05 는 해당없음 사유를 적으면
   * 넘어간다 - 정말 안 쓰는 경우가 있기 때문이다.
   *
   * 원재료는 여기 없다. 지시서에 이미 지정되어 있어 자재 구성표에 넣지 않는다 (§5).
   */
  const recordedItems = new Set(rec.issues.map((x) => x.item_id));

  const guide = op.bom.length === 0 ? (
    <p className="rounded-lg border border-line bg-surface-sub px-3.5 py-3 text-sm leading-relaxed text-muted">
      이 공정은 자재 구성표에 등록된 자재가 없습니다. 원재료는 작업 지시서에
      이미 지정되어 있습니다.
    </p>
  ) : (
    <div className="rounded-lg border border-line bg-surface-sub p-3">
      <p className="text-xs font-semibold tracking-wide text-muted">이 공정에 들어가는 자재</p>
      <ul className="mt-2 space-y-1.5">
        {op.bom.map((b) => {
          const done = recordedItems.has(b.item_id);
          const noLot = b.lot_tracked === false;
          return (
            <li key={b.item_id} className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className={done || noLot ? 'text-muted' : 'font-semibold text-ink'}>
                  <span className={done ? 'line-through' : ''}>{b.item_name}</span>
                </span>
                <span className="ml-1.5 font-mono text-xs text-faint">{b.item_code}</span>
              </span>
              <span className="shrink-0 text-xs tnum">
                {reqOf(b) !== null && reqOf(b) !== undefined && (
                  <span className="text-muted">
                    예상 {num(reqOf(b))}
                    {b.per_unit == null && b.required_max != null && Number(b.required_max) > Number(b.required)
                      ? `~${num(b.required_max)}` : ''} {b.usage_uom}{altSuffix(reqOf(b), b)}
                  </span>
                )}
                {noLot ? (
                  <span className="ml-2 text-muted">로트 없음</span>
                ) : (
                  <span className={`ml-2 font-semibold ${done ? 'text-brand' : 'text-warn'}`}>
                    {done ? '기록함' : '아직'}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs leading-relaxed text-faint">
        예상 수량은 자재 구성표와 장입 {sheets}{loadUnit ?? ''}으로 계산한 값입니다. 실제로 넣은
        양이 다르면 그대로 적으십시오.
      </p>
    </div>
  );

  /*
   * 원액(20X PBS)은 재고부터 보인다 (사용자 2026-11-25 «최초로 20X PBS 를 입력할때 재고가 있으면
   * 재고번호를 띄우는걸로 하고, 없으면 제조기록서를 작성하는쪽으로»). 이 기록에 아직 넣지 않은 원액만
   * 본다. 재고가 없으면 그 자리에서 만든다 - 원료가 차감되고 원액 로트가 서며, 서면 이 자리에 재고로
   * 나온다. 그 로트의 PBS 제조기록서는 현장 원액 화면(/work/solution/[id])에서 적는다.
   */
  const solutionNeeds = op.bom.filter((b) => b.solution && !recordedItems.has(b.item_id));
  const solutionBlock = solutionNeeds.length === 0 ? null : (
    <div className="space-y-3">
      {solutionNeeds.map((b) => {
        const stock = lots.filter((l) => l.item_id === b.item_id && (Number(l.qty_available) > 0 || l.research));
        return stock.length > 0 ? (
          <div key={b.item_id}
               className="rounded-lg border border-line bg-surface-sub px-3.5 py-3 text-sm leading-relaxed text-ink">
            <p><b>{b.item_name}</b> 재고가 있습니다. 쓸 로트를 고르십시오.</p>
            <ul className="mt-2 space-y-2">
              {stock.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <button type="button" onClick={() => setLotId(l.id)} data-on={lotId === l.id}
                          className="tile font-mono text-base font-semibold">
                    {l.lot_no}
                  </button>
                  <span className="text-xs text-muted">
                    {lotLeft(l)}
                    {l.expiry_date && <> · 기한 <span className="tnum">{fmtDate(l.expiry_date)}</span></>}
                  </span>
                  {!l.research && (
                    <Link href={`/work/solution/${l.id}?wo=${woId}`}
                          className="text-xs font-semibold text-brand underline">
                      {l.sheet_entries ? '제조기록서 보기' : '제조기록서 아직 · 적기'}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div key={b.item_id}
               className="rounded-lg border border-warn/40 bg-warn-bg px-3.5 py-3 text-sm leading-relaxed text-ink">
            <p><b>{b.item_name}</b> 재고가 없습니다. 지금 만들고 그 로트의 제조기록서를 적으십시오.</p>
            <p className="mt-1 text-xs text-muted">
              만들면 원료가 차감되고 원액 로트가 섭니다. 그 로트가 이 자리에 재고로 나오고, 거기서
              제조기록서로 갑니다.
            </p>
            <div className="mt-2 rounded-lg border border-line bg-surface">
              <SolutionLotForm fixed lots={lots.filter((l) => !l.solution && !l.research)}
                               items={[{ id: b.item_id, code: b.item_code, name: b.item_name,
                                         usage_uom: b.usage_uom, shelf_life_months: b.shelf_life_months ?? null }]} />
            </div>
          </div>
        );
      })}
    </div>
  );

  const widen = !all && lots.length > listed.length && (
    <button type="button" onClick={() => setAll(true)} className="btn-ghost w-full">
      전체 자재 로트 보기 ({lots.length - listed.length})
    </button>
  );

  if (pool.length === 0) {
    /* 로트 없이 쓰는 소모품만 걸린 공정이면 적을 것이 없다. 입고를 요청할 일도 아니다 */
    const allNoLot = op.bom.length > 0 && op.bom.every((b) => b.lot_tracked === false);
    return (
      <div className="space-y-4 py-4">
        {solutionBlock}
        {guide}
        <p className="text-sm leading-relaxed text-muted">
          {allNoLot
            ? '이 공정의 자재는 로트 없이 쓰는 소모품이라 적을 것이 없습니다. 공정 마감으로 넘어가십시오.'
            : '이 공정에 넣을 수 있는 자재 로트가 없습니다. 관리자에게 입고를 요청하십시오.'}
        </p>
        {widen}
      </div>
    );
  }

  return (
    <>
    {/* 원액 제조 폼은 그 자체가 폼이라 투입 폼 밖에 둔다 */}
    {solutionBlock && <div className="pt-4">{solutionBlock}</div>}
    <form action={action} className="space-y-4 py-4">
      <input type="hidden" name="work_order_id" value={woId} />
      <input type="hidden" name="process_record_id" value={rec.id} />
      <input type="hidden" name="material_lot_id" value={lotId} />

      {guide}

      <div>
        <span className="label">자재 로트</span>
        <div className="grid gap-2 sm:grid-cols-2">
          {/*
            * 로트는 유효기한 순으로 온다 (work/[id]/page.tsx 의 order by).
            * 그런데 기한을 그리지 않아, 왜 그 차례인지도 무엇이 임박했는지도
            * 화면에 없었다. 임박 경고는 관리자 현황 화면에만 있었고 정작
            * 로트를 집는 사람은 못 봤다 (사용자 지적 2026-09-10).
            *
            * 표시일 뿐 막지 않는다. 기한이 지난 로트라도 고를 수 있다 -
            * 차단은 S01~S05 뿐이다 (§2).
            */}
          {pool.map((l) => {
            /* 날짜는 글자다. Date 산술은 자정 언저리에서 하루 밀린다 (lib/kst) */
            const left = daysUntilKST(l.expiry_date);
            const over = left !== null && left < 0;
            const soon = left !== null && left >= 0 && left < expiryWarnDays;
            return (
              <button key={l.id} type="button" onClick={() => setLotId(l.id)}
                      data-on={lotId === l.id} className="tile">
                <span className="flex flex-wrap items-center gap-2 font-mono text-base font-semibold">
                  {l.lot_no}
                  {bomItems.size > 0 && !bomItems.has(l.item_id) && (
                    <span className="chip bg-warn-bg text-warn">구성표 밖</span>
                  )}
                </span>
                <span className="text-xs text-muted">
                  {l.item_name} · {lotLeft(l)}
                </span>
                {l.expiry_date && (
                  <span className={`tnum text-xs ${
                    over ? 'font-semibold text-danger'
                    : soon ? 'font-semibold text-warn' : 'text-faint'}`}>
                    {fmtDate(l.expiry_date)}
                    {over ? ' · 기한 지남' : soon ? ` · ${left}일 남음` : ''}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {widen && <div className="mt-2">{widen}</div>}
        {all && bomItems.size > 0 && (
          <p className="mt-2 text-xs leading-relaxed text-muted">
            «구성표 밖» 로트는 이 공정의 자재 구성표에 없는 품목입니다. 넣으면 그대로 기록되고,
            제품표준서는 바뀌지 않으며, 검토에서 짚습니다.
          </p>
        )}
      </div>

      {lot && (
        <NumPad
          /*
           * 로트를 고를 때마다 패드를 새로 만든다. key 가 없으면 앞 로트의
           * 예상값이 그대로 남아 다음 자재에 딸려 들어간다.
           */
          key={lot.id}
          name="qty"
          label={`투입 수량 (${lot.usage_uom})`}
          unit={lot.usage_uom}
          max={lot.research ? undefined : Number(lot.qty_available)}
          /*
           * 자재 구성표에서 계산한 예상 소요량을 미리 채운다. 장갑 낀 손으로
           * 같은 숫자를 매번 찍는 일을 없앤다.
           *
           * 채워 넣은 값이지 확인된 값이 아니다. 그래서 아래에 예상값임을 그대로
           * 적어 두고, 다르면 지우고 실제 넣은 양을 적게 한다. 시스템은 둘을
           * 비교해 판정하지 않는다 (§7 "예정과 실제가 달라도 고쳐주지 않는다").
           */
          initial={need !== null ? String(need) : ''}
          hint={
            need !== null ? (
              <>
                자재 구성표 기준 장입 {sheets}{loadUnit ?? ''}의 <b className="text-ink">예상</b> 소요량{' '}
                <b className="text-ink tnum">{need} {lot.usage_uom}</b>을 미리 채웠습니다.
                실제로 넣은 양이 다르면 고쳐 입력하십시오.
              </>
            ) : null
          }
        />
      )}

      <Msg state={state} />

      <button type="submit" disabled={pending || !lotId} className="btn-primary w-full">
        {pending ? '기록하는 중' : '자재 기록'}
      </button>
    </form>
    </>
  );
}

function EndForm({ woId, rec, op, missing, unused = [], flags = [], compact = false, empty = 0, onCancel, onEnded }: {
  woId: string; rec: Rec; op: Op;
  missing: { item_code: string; item_name: string }[];
  /** 이 공정의 확인해 볼 항목 - 이 일차 것만 보인다 */
  flags?: Flag[];
  /** 기록서에 «-»(사용 안 함)로 적은 자재 이름. 다른 빠진 자재가 없으면 이것이 사유가 된다 */
  unused?: string[];
  /** 기록서 창 아래 막대에서 연 것. 막대의 «공정 마감» 이 첫 누름이라 곧장 확인을 보인다 */
  compact?: boolean;
  /** 기록서 빈 노란 칸 수. 막지 않고 확인 문구에 적는다 */
  empty?: number;
  onCancel?: () => void;
  onEnded?: (day?: number) => void;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(endRecord, {});
  const [confirm, setConfirm] = useState(compact);
  useEffect(() => { if (state.ok) onEnded?.(state.day); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [state]);
  /* 종료 시각도 사람이 적는다 (0139). 지금으로 채워 두고 손대기 전까지 따라간다 */
  const now = useNowLocal();
  const [end, setEnd] = useState<string | null>(null);
  const uid = useId();

  return (
    <form action={action} className="space-y-4 py-4">
      <input type="hidden" name="work_order_id" value={woId} />
      <input type="hidden" name="process_record_id" value={rec.id} />

      {/*
        * 확인해 볼 항목 - 배치 화면에 뜨는 것과 같은 판정을 마감 전에 보인다 (사용자 2026-11-20 «생산자가
        * 쓸때도 공정 마감하기전에 떠줘야»). 막지 않는다. 고칠 것이면 마감 전에 고친다.
        */}
      {flags.filter((f) => f.day_no === null || f.day_no === rec.day_no).length > 0 && (
        <div className="rounded-md border border-warn/30 bg-warn-bg p-3">
          <p className="text-sm font-semibold text-ink">확인해 볼 항목이 있습니다</p>
          <ul className="mt-1.5 space-y-1 text-sm text-ink">
            {flags.filter((f) => f.day_no === null || f.day_no === rec.day_no).map((f, i) => (
              <li key={i}><Tag tone="warn">{f.kind}</Tag> {f.detail}</li>
            ))}
          </ul>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            틀린 값이면 마감 전에 기록서에서 고치십시오. 맞는 값이면 그대로 마감해도 됩니다.
          </p>
        </div>
      )}

      {missing.length > 0 && (
        <div className="rounded-md border border-warn/30 bg-warn-bg p-3">
          <p className="text-sm font-semibold text-ink">아직 기록하지 않은 자재가 있습니다</p>
          <ul className="mt-1.5 space-y-0.5 text-sm text-ink">
            {missing.map((m) => (
              <li key={m.item_code}>· {m.item_name} ({m.item_code})</li>
            ))}
          </ul>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            자재를 기록하거나, 아래에서 해당 없음 사유를 선택하십시오. 둘 다 없으면 마감되지 않습니다.
          </p>
        </div>
      )}

      {missing.length > 0 && (
        <PresetPicker name="no_material_reason" label="해당 없음 사유" presets={REASONS} />
      )}

      {/* «-» 로 적은 자재 - 다른 빠진 자재가 없으면 그대로 사유로 남긴다 (사용자 2026-11-20) */}
      {unused.length > 0 && (
        <p className="text-sm leading-relaxed text-muted">
          기록서에 «-» 로 적은 <b className="text-ink">{unused.join(' · ')}</b>은 사용 안 함으로 남깁니다.
        </p>
      )}
      {unused.length > 0 && missing.length === 0 && (
        <input type="hidden" name="no_material_reason" value={`사용 안 함 · ${unused.join(' · ')}`} />
      )}

      {op.takes_rework && (
        <NumPad name="rework_qty" label="재포장 수량 (없으면 비워 둡니다)"
                allowDecimal={false} />
      )}

      <Msg state={state} />

      {!confirm ? (
        <button type="button" onClick={() => setConfirm(true)}
                className="btn-primary w-full">
          공정 마감
        </button>
      ) : (
        <div className="space-y-3">
          <div>
            <label className="label" htmlFor={`${uid}-end`}>종료 일시</label>
            <input id={`${uid}-end`} name="ended_at" type="datetime-local" required
                   value={end ?? now} max={now} onChange={(e) => setEnd(e.target.value)}
                   className="input tnum text-base" />
          </div>
          {/*
            * 종료 날이 작업일보다 뒤면 마감이 끝나는 일차로 옮긴다 (0148). 종이를 뒤에 옮겨 적을 때
            * 종료 칸이 «지금» 인 채로 마감하면 엉뚱한 일차로 간다 (사용자 2026-11-20 포장 11-20 → 17일차).
            */}
          {(end ?? now).slice(0, 10) > rec.work_date && (
            <p className="rounded-md border border-warn/40 bg-warn-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
              종료 날(<b className="tnum">{(end ?? now).slice(0, 10)}</b>)이 작업일(<b className="tnum">{rec.work_date}</b>)보다
              뒤입니다. 마감하면 <b>끝난 날의 일차</b>로 옮겨집니다. 종이를 옮겨 적는 중이면 종료 일시를 종이대로 고치십시오.
            </p>
          )}
          <p className="rounded-md bg-canvas px-3 py-2.5 text-sm leading-relaxed text-ink">
            <b>{chem(op.name)}</b>을 위 종료 일시로 마감합니다.
            마감 후에도 일차를 마감하기 전이면 기록서 칸과 자재를 더 적을 수 있습니다.
            {empty > 0 && (
              <span className="mt-1 block font-semibold text-warn">
                기록서 빈 노란 칸이 {empty}곳 남아 있습니다. 해당 없는 칸이면 그대로 마감해도 됩니다.
              </span>
            )}
          </p>
          <div className="flex gap-2">
            <button type="submit" disabled={pending} className="btn-primary flex-1">
              {pending ? '마감하는 중' : '마감한다'}
            </button>
            <button type="button" onClick={() => (onCancel ? onCancel() : setConfirm(false))}
                    className="btn-ghost flex-1">
              그만
            </button>
          </div>
        </div>
      )}
    </form>
  );
}

/* ---------------------------------------------------------------------------
   일차 · 작업일 · 시각 고치기 (0139 · 사용자 2026-11-20)

   마감 전 기록의 일차와 작업일 · 시작 · 종료를 사유와 함께 고친다. 손댄 칸만
   보낸다 - 손대지 않은 시각을 분 단위로 다시 보내면 초가 지워져 고친 것으로 남는다.
   마감한 일차로는 옮기지 못하고, 발행일 앞 · 미래 날짜는 DB 가 거부한다.
--------------------------------------------------------------------------- */
function RecordFixForm({ woId, rec, dayChoices, onCancel, onDone }: {
  woId: string; rec: Rec; dayChoices: number[];
  onCancel: () => void;
  onDone: (day: number) => void;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(fixRecord, {});
  const uid = useId();
  const st0 = rec.started_at ? nowLocalKST(rec.started_at) : '';
  const en0 = rec.ended_at ? nowLocalKST(rec.ended_at) : '';
  const [day, setDay] = useState(rec.day_no);
  const [wd, setWd] = useState(rec.work_date);
  const [st, setSt] = useState(st0);
  const [en, setEn] = useState(en0);
  const [why, setWhy] = useState('');
  useEffect(() => { if (state.ok) onDone(day); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [state]);
  const max = todayKST();
  const changed = day !== rec.day_no || wd !== rec.work_date || st !== st0 || en !== en0;

  return (
    <form action={action} className="space-y-3 border-b border-line-soft bg-surface-sub px-4 py-4">
      <input type="hidden" name="process_record_id" value={rec.id} />
      <input type="hidden" name="work_order_id" value={woId} />
      <input type="hidden" name="day_no" value={day !== rec.day_no ? day : ''} />
      <input type="hidden" name="work_date" value={wd !== rec.work_date ? wd : ''} />
      <input type="hidden" name="started_at" value={st !== st0 ? st : ''} />
      <input type="hidden" name="ended_at" value={en !== en0 ? en : ''} />
      <input type="hidden" name="why" value={why} />

      <div>
        <span className="label">일차</span>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {dayChoices.map((n) => (
            <button key={n} type="button" onClick={() => setDay(n)}
                    data-on={day === n} className="tile items-center text-center">
              <span className="text-base font-semibold tnum">{n}일차</span>
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor={`${uid}-wd`}>작업일</label>
          <input id={`${uid}-wd`} type="date" value={wd} max={max} required
                 onChange={(e) => setWd(e.target.value)} className="input tnum text-base" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-st`}>시작</label>
          <input id={`${uid}-st`} type="datetime-local" value={st}
                 onChange={(e) => setSt(e.target.value)} className="input tnum text-base" />
        </div>
        {rec.ended_at && (
          <div>
            <label className="label" htmlFor={`${uid}-en`}>종료</label>
            <input id={`${uid}-en`} type="datetime-local" value={en}
                   onChange={(e) => setEn(e.target.value)} className="input tnum text-base" />
          </div>
        )}
      </div>
      <div>
        <label className="label" htmlFor={`${uid}-why`}>고치는 사유</label>
        <div className="mb-2 grid gap-2 sm:grid-cols-3">
          {FIX_REASONS.map((r) => (
            <button key={r} type="button" onClick={() => setWhy(r)}
                    data-on={why === r} className="tile">
              <span className="text-sm font-semibold">{r}</span>
            </button>
          ))}
        </div>
        <input id={`${uid}-why`} value={why} onChange={(e) => setWhy(e.target.value)}
               autoComplete="off" placeholder="눌러 고르거나 적으십시오" className="input text-base" />
      </div>
      <p className="text-sm leading-relaxed text-muted">
        바꾼 칸마다 이전 값 · 새 값 · 사유가 남고 지워지지 않습니다. 마감한 일차로는 옮길 수 없습니다.
      </p>
      <Msg state={state} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending || !changed || !why.trim()} className="btn-primary flex-1">
          {pending ? '고치는 중' : '고친다'}
        </button>
        <button type="button" onClick={onCancel} className="btn-ghost flex-1">그만</button>
      </div>
    </form>
  );
}

/* -------------------------------------------------------------------------- */

/* YYYY-MM-DD 에 n 일을 더한다 (달력 날짜 그대로, 시간대 없이) */
const plusDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

function CloseDayCard({ woId, day, batchNo, openOps, dayDate }: {
  woId: string; day: number; batchNo: string; openOps: string[];
  /** 이 일차의 작업일. 다음 일차로 넘길 때 작업일의 처음 값(다음 날)을 셈한다 */
  dayDate: string;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(closeDay, {});
  const [confirm, setConfirm] = useState(false);
  /*
   * 여러 날 공정 (0146 · 사용자 2026-11-20 «끝나는 일차로»). 진행 중 공정은 다음 일차로 넘기고
   * 이 일차를 마감한다. 다음 일차의 작업일은 처음에 다음 날, 오늘을 넘지 않는다.
   */
  const today = todayKST();
  const nextDefault = dayDate ? (plusDays(dayDate, 1) > today ? today : plusDays(dayDate, 1)) : today;
  const [carryDate, setCarryDate] = useState(nextDefault);
  /*
   * 기록서 빈 노란 칸 (UI/UX 검수 2026-11-11). 막지 않는다 - 마감 전에 알린다.
   * 마감하면 그 칸은 영영 빈 채로 종이에 나간다.
   */
  const [gaps, setGaps] = useState<DayGap[]>([]);
  useEffect(() => {
    let alive = true;
    dayGaps(woId, day).then((g) => { if (alive) setGaps(g); });
    return () => { alive = false; };
  }, [woId, day, openOps.length]);
  /*
   * 열린 공정을 그대로 잠그지 않는다 (사용자 결정 2026-09-02 · DB 0085). 잠금 해제가 없어
   * 그 종료 칸이 영구히 빈다 - 실제로 그렇게 나간 종이가 하나 있다.
   *
   * 대신 다음 일차로 넘기고 마감한다 (0146 · 사용자 2026-11-20 «끝나는 일차로»). 여러 날에
   * 걸친 공정(세척 · 동결)은 끝나는 일차에 기록서가 다 채워진 채로 한 번 발행된다.
   */
  const blocked = openOps.length > 0;

  return (
    <section className="card border-brand-line py-4">
      <h2 className="text-base font-semibold text-ink">{day}일차 마감</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted">
        마감하면 제조기록서가 발행되고 <b className="text-ink">이 묶음은 더 이상 수정할 수 없습니다.</b>
        {' '}잠금을 푸는 방법은 없습니다. 누락된 것은 다음 일차에 정정 기록으로 남겨야 합니다.
      </p>

      {blocked && (
        <div className="mt-3 rounded-md border border-warn/40 bg-warn-bg px-3 py-3 text-sm leading-relaxed text-ink">
          <b>아직 끝나지 않은 공정이 {openOps.length}건 있습니다.</b>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
            {openOps.map((n, i) => <li key={i}>{n}</li>)}
          </ul>
          <p className="mt-2">
            오늘 끝난 공정이면 위 공정 판의 <b>공정 마감</b>을 먼저 누르십시오.
            다음 날까지 이어지는 공정이면 <b>{day + 1}일차로 넘기고</b> {day}일차를 마감합니다.
            넘긴 공정은 끝나는 일차에 기록서가 다 채워진 채로 발행됩니다.
          </p>
          <label className="label mt-2" htmlFor={`carry-${day}`}>{day + 1}일차 작업일</label>
          <input id={`carry-${day}`} type="date" value={carryDate} max={today}
                 onChange={(e) => setCarryDate(e.target.value)} className="input w-44 tnum" />
        </div>
      )}

      {!blocked && gaps.length > 0 && (
        <div className="mt-3 rounded-md border border-warn/40 bg-warn-bg px-3 py-3 text-sm leading-relaxed text-ink">
          <b>제조기록서에 아직 적지 않은 칸이 있습니다.</b>
          {/* 공정 · 양식마다 어느 칸인지 (사용자 2026-11-20 «어디가 작성이 안되었는지도 알려줬어야») */}
          <ul className="mt-1.5 space-y-1.5">
            {gaps.flatMap((g) => g.forms.map((f) => (
              <li key={`${g.op}-${f.label}`}>
                <b>{g.op}</b> · {f.label} · <span className="tnum">{f.missing.length}</span>곳
                <span className="block text-xs text-muted">
                  {f.missing.slice(0, 4).join(' / ')}{f.missing.length > 4 ? ` 외 ${f.missing.length - 4}곳` : ''}
                </span>
                {f.lot && (
                  <span className="block text-xs">
                    이 별첨은 원액 로트 <b className="font-mono">{f.lot.no}</b> 의 제조기록서입니다.{' '}
                    <a href={`/work/solution/${f.lot.id}?wo=${woId}`} className="font-semibold text-brand underline">
                      원액 로트 제조기록서
                    </a>
                    에서 적습니다.
                  </span>
                )}
              </li>
            )))}
          </ul>
          <p className="mt-1.5 text-muted">해당 없는 칸이면 그대로 마감해도 됩니다. 마감하면 빈 칸은 빈 채로 종이에 나갑니다.</p>
        </div>
      )}

      <Msg state={state} />

      {/*
        * 막힌 동안에도 단추는 보이되 누를 수 없게 둔다 (사용자 2026-11-11 «빨간 글귀가 있다면
        * 마감 버튼은 비활성화»). 전에는 단추를 아예 숨겨, 바로 위 공정 판의 «공정 마감» 이
        * 일차 마감 단추처럼 읽혔다.
        */}
      {!confirm ? (
        <button onClick={() => setConfirm(true)} disabled={blocked && !carryDate}
                className="btn-ghost mt-4 w-full">
          {blocked ? `${day + 1}일차로 넘기고 ${day}일차 마감` : `${day}일차 마감하고 기록서 발행`}
        </button>
      ) : (
        <form action={action} className="mt-4 space-y-3">
          <input type="hidden" name="work_order_id" value={woId} />
          <input type="hidden" name="day_no" value={day} />
          {blocked && <input type="hidden" name="carry_date" value={carryDate} />}
          <p className="rounded-md border border-danger/25 bg-danger-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
            {blocked && (
              <>끝나지 않은 공정 {openOps.length}건을 <b>{day + 1}일차({carryDate})</b>로 넘기고{' '}</>
            )}
            배치 <b className="font-mono">{batchNo}</b>의 <b>{day}일차</b>를 마감합니다.
            되돌릴 수 없습니다.
          </p>
          <div className="flex gap-2">
            <button type="submit" disabled={pending} className="btn-primary flex-1">
              {pending ? '마감하는 중' : '마감한다'}
            </button>
            <button type="button" onClick={() => setConfirm(false)}
                    className="btn-ghost flex-1">
              취소
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------------------
   재단 결과 (현장)

   여기가 배치가 갈라지는 자리다. 재단 전에는 배치 하나가 통째로 흐르고, 재단
   뒤에는 형명별 제품 로트가 각각 흐른다 (§3 ①). 그 갈라짐을 만드는 사람이
   잘라 낸 작업자이므로, 세어 본 수를 그 자리에서 적는다.

   ── 화면이 답해 주는 것 ───────────────────────────────────────────────────
   · 고를 형명은 이 배치의 두께 구간 것뿐이다 - 두께는 원재료가 정한다 (§3 ③)
   · 샘플을 몇 개 빼야 하는지는 제품표준서에 적힌 값을 그대로 보여 준다
   · 출하 가능 수량이 몇 개가 되는지 적는 동안 계속 보인다
   · 이미 부여한 제조번호와 그 수량이 위에 쌓인다

   샘플 수를 시스템이 정하지 않는다. 검사 기준이 정하고 제품표준서에 옮겨 적힌
   값을 읽어 올 뿐이다. 등록된 값이 없으면 아무것도 안내하지 않는다 (§1).
--------------------------------------------------------------------------- */
function CutPanel({
  woId, finished, lots, sampleTiers, sampleBasis, band, splitOp, cutDate,
}: {
  woId: string; finished: FinOpt[]; lots: PlOpt[];
  sampleTiers: SampleTier[]; sampleBasis: string | null; band: string | null;
  splitOp: string | null;
  /** 지금 열려 있는 일차의 작업일. 제조일 기본값이 된다 */
  cutDate: string;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(cutAtField, {});
  const [item, setItem] = useState('');
  const [produced, setProduced] = useState('');
  const [sample, setSample] = useState('');
  /*
   * 형명 · UDI 를 넣으면 그 형명을 고른다 (사용자 2026-11-25 «형명은 입력하면 자동으로 배치되게 해줘. 재단할때»).
   * 형명 코드(PD10182025), UDI-DI(08809911220697), 라벨 바코드를 읽은 GS1 글((01)08809911220697…) 모두 받는다.
   * 넣는 동안 아래 형명 칸을 좁혀 보이고, 하나로 맞으면 바로 고른다.
   */
  const [find, setFind] = useState('');
  const key = find.replace(/\s/g, '').toUpperCase();
  /* GS1 글 · UDI-DI · 형명 코드 셈은 재단 관리 화면 · 수주 등록 폼과 한 벌 (lib/model-find.ts) */
  const exact = findModel(find, finished);
  const shownModels = key && !exact
    ? finished.filter((f) => f.code.toUpperCase().includes(key) || (f.udi ?? '').includes(key))
    : finished;
  useEffect(() => { if (exact) setItem(exact.id); }, [exact]);

  /* -------------------------------------------------------------------------
     제출이 끝나면 칸을 비운다 (4차 감사 E3)

     제어 입력이라 폼 자동 초기화가 듣지 않고, 부모가 계속 마운트되어 있어
     값이 그대로 남았다. 형명만 바꾸고 다시 누르면 **앞 형명의 수량이 두 번째
     제품 로트에 들어간다.**

     qty_produced 는 0052 가 UPDATE 를 거부하므로 사후 정정이 불가능하고,
     그 숫자가 라벨요청서와 편철 표지에 찍힌다.
  ------------------------------------------------------------------------- */
  useEffect(() => {
    if (state.ok) { setItem(''); setProduced(''); setSample(''); setFind(''); }
  }, [state]);
  /* 사람이 직접 시료 수를 고쳤는가. 고쳤으면 그 값을 덮어쓰지 않는다 */
  const [touched, setTouched] = useState(false);

  const made = lots.reduce((a, l) => a + (l.qty_produced ?? 0), 0);
  const picked = finished.find((f) => f.id === item);

  /*
   * 생산 수량이 드는 구간을 찾는다. DB 의 required_sample() 과 같은 규칙이다 -
   * 겹치는 구간이 있어도 시작값이 큰 쪽이 이겨 답이 하나로 정해진다.
   * 여기 값은 안내와 미리 채우기에만 쓰고, 기록되는 건 사람이 적은 값이다.
   */
  const n = Number(produced || 0);
  const needTier = n > 0
    ? [...sampleTiers]
        .sort((a, b) => b.min_qty - a.min_qty)
        .find((t) => n >= t.min_qty && (t.max_qty === null || n <= t.max_qty)) ?? null
    : null;
  const need = needTier?.sample_qty ?? null;

  // 사람이 손대기 전까지는 구간이 정한 수를 따라간다
  const shown = touched ? sample : (need === null ? '' : String(need));
  const avail = Math.max(0, n - Number(shown || 0));

  return (
    <div className="border-t border-line bg-canvas py-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-base font-semibold text-ink">{splitOp ?? '제조번호 부여'} 결과</h3>
        <p className="text-xs leading-relaxed text-muted">
          형명별로 몇 장이 나왔는지 적으면 제조번호가 붙습니다.
          {band && <> 이 배치의 두께 구간은 <b className="text-ink">{band}</b> 입니다.</>}
        </p>
      </div>

      {/* 이미 부여한 것부터 보여 준다. 같은 형명을 두 번 적지 않게 한다 */}
      {lots.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {lots.map((l) => (
            <li key={l.id}
                className="flex flex-wrap items-baseline gap-x-3 rounded-md border border-line bg-surface px-3 py-2">
              <span className="font-mono text-base font-semibold text-ink">{l.lot_no}</span>
              <span className="text-sm text-body">{l.item_code}</span>
              <span className="ml-auto text-sm text-muted">
                생산 <b className="tnum text-ink">{l.qty_produced ?? 0}</b>
                {(l.qty_sample ?? 0) > 0 && <> · 샘플 <b className="tnum text-ink">{num(l.qty_sample)}</b></>}
              </span>
            </li>
          ))}
          <li className="px-3 pt-1 text-sm text-muted">
            지금까지 <b className="tnum text-ink">{made}</b>개를 재단했습니다.
          </li>
        </ul>
      )}

      {finished.length === 0 ? (
        <p className="mt-3 rounded-md bg-warn-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
          이 두께 구간({band ?? '미기재'})에 해당하는 형명이 없습니다.
          관리자 화면에서 형명을 확인하십시오.
        </p>
      ) : (
        <form action={action} className="mt-3 space-y-3">
          <input type="hidden" name="work_order_id" value={woId} />
          <input type="hidden" name="item_id" value={item} />

          <div>
            <label className="label" htmlFor={`${uid}-find`}>형명 · UDI</label>
            <input id={`${uid}-find`} value={find} onChange={(e) => setFind(e.target.value)}
                   placeholder="형명(PD10182025)이나 UDI를 넣거나 라벨 바코드를 읽으십시오"
                   autoComplete="off" className="input font-mono text-base" />
            {key && !exact && shownModels.length === 0 && (
              <p className="mt-1.5 text-sm text-danger">
                이 제품의 형명이 아닙니다. 표준코드 등록대장에 있는 형명 · UDI 인지 확인하십시오.
              </p>
            )}
            {exact && (
              <p className="mt-1.5 text-sm text-ok">
                <b className="font-mono">{exact.code}</b> {exact.name}
                {exact.udi && <> · UDI <span className="font-mono">{exact.udi}</span></>} 를 골랐습니다.
              </p>
            )}
          </div>

          <div>
            <span className="label">형명</span>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {shownModels.map((f) => {
                const already = lots.some((l) => l.item_code === f.code);
                return (
                  <button key={f.id} type="button" onClick={() => setItem(f.id)}
                          data-on={item === f.id} className="tile">
                    <span className="font-mono text-base font-semibold">{f.code}</span>
                    <span className="text-xs text-muted">
                      {f.name}{already && ' · 이미 부여함'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 연구용 샘플 (형명 없음) - 허가 형명 밖 크기를 이 로트 하나에 적는다 (0197) */}
          {picked?.research && (
            <div>
              <label className="label" htmlFor={`${uid}-size_note`}>크기 · 개수 메모</label>
              <input id={`${uid}-size_note`} name="size_note" required autoComplete="off"
                     placeholder="예: 3x3 2개, 4x6 1개" className="input text-base" />
              <p className="mt-1 text-xs leading-relaxed text-muted">
                형명이 없는 크기를 이 로트 하나에 적습니다. 허가 형명과 같은 크기는 그 형명으로 적으십시오.
              </p>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label" htmlFor={`${uid}-qty_produced`}>생산 수량</label>
              <input id={`${uid}-qty_produced`} name="qty_produced" type="number" min={1} required inputMode="numeric"
                     value={produced} onChange={(e) => setProduced(e.target.value)}
                     className="input tnum text-lg" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-qty_sample`}>샘플 수량</label>
              <input id={`${uid}-qty_sample`} name="qty_sample" type="number" min={0} inputMode="numeric"
                     value={shown}
                     onChange={(e) => { setTouched(true); setSample(e.target.value); }}
                     className="input tnum text-lg" />
            </div>
            <div>
              <label className="label">제조일</label>
              {/*
                * **오늘이 아니라 이 일차의 작업일이다** (사용자 지시 2026-09-11).
                *
                * 제조일과 유효기한은 붙고 나면 고칠 수 없고 (0052 · §2.1),
                * 제조번호도 이 날짜로 채번된다 (§4.10). 그런데 기본값이 오늘
                * 이었다 - 어제 재단한 것을 오늘 적으면 틀린 날짜가 그대로 굳고
                * 되돌릴 자리가 없다.
                *
                * 화면은 그 날짜를 이미 알고 있었다. 고른 일차의 작업일이
                * 그것이고, 같은 값으로 위쪽 경고문도 그린다. 알고 있는 것을
                * 기본값으로 쓴다.
                *
                * 날짜는 글자로 다룬다. toISOString() 은 UTC 라 아침 9시 이전
                * 재단이 전날로 들어간다 (§10 · 2차 검수 결함 8).
                */}
              <input name="manufactured_on" type="date"
                     defaultValue={cutDate}
                     className="input tnum" />
              {cutDate !== todayKST() && (
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  이 일차의 작업일로 채웠습니다. 오늘은 <span className="tnum">{todayKST()}</span>
                  입니다.
                </p>
              )}
            </div>
          </div>

          {/*
            * 뽑아야 할 시료 수는 검사기준서의 구간표가 정한다. 여기서는 지금 적은
            * 생산 수량이 드는 구간을 찾아 그 수와 근거를 그대로 읽어 준다.
            * 드는 구간이 없으면 아무것도 적지 않는다 - 잘못된 수를 안내하는 것보다
            * 안내하지 않는 편이 낫다 (§1).
            */}
          {need !== null ? (
            <p className="text-sm leading-relaxed text-muted">
              생산 <b className="tnum text-ink">{num(produced)}</b>개는{' '}
              <b className="tnum text-ink">{needTier!.min_qty}~{needTier!.max_qty ?? ''}</b> 구간이라
              시료 <b className="tnum text-ink">{need}</b>개를 출력합니다.
              {sampleBasis && <span className="text-faint"> ({sampleBasis})</span>}
              {touched && Number(sample || 0) !== need && (
                <b className="text-warn"> 지금 적은 값은 {num(sample || 0)}개입니다.</b>
              )}
            </p>
          ) : sampleTiers.length > 0 && Number(produced || 0) > 0 ? (
            <p className="text-sm leading-relaxed text-muted">
              생산 {num(produced)}개가 드는 시료 구간이 등록되어 있지 않습니다.
              시료 수는 검사기준서를 보고 입력하십시오.
            </p>
          ) : null}

          <p className="text-sm leading-relaxed text-muted">
            {picked && <><b className="font-mono text-ink">{picked.code}</b> · </>}
            출하 가능 수량은 <b className="tnum text-ink">{avail}</b>개가 됩니다.
            샘플은 생산 수량에서 빠지며 회수되어도 복귀하지 않습니다.
            유효기한은 지금 시점의 사용기간으로 고정됩니다.
          </p>

          <Msg state={state} />
          <button type="submit" disabled={pending || !item} className="btn-primary w-full sm:w-auto">
            {pending ? '부여하는 중' : '제조번호 부여'}
          </button>
        </form>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------------------
   투입한 자재 한 줄

   평소에는 그냥 읽는 줄이다. 잘못 적었을 때만 눌러서 편다.

   ── 왜 지우지 않는가 ──────────────────────────────────────────────────────
   이 시스템에는 삭제가 없다 (§1). 종이가 정본이고, 종이에서는 잘못 적은 줄을
   지우지 않고 한 줄 긋고 정정자와 사유를 적는다. 여기서도 같다 - 원래 값은
   감사추적에 남고 정정 사유는 기록지에 함께 찍힌다.

   두 가지 길을 준다. 무엇이 잘못됐는지가 다르기 때문이다.

     수량이 틀림      그 줄의 수량을 고친다. 재고가 차액만큼 움직인다
     넣지 말았어야 함 원 로트로 반납한다. 줄은 남고 재고가 돌아온다

   수량을 0 으로 만들어 없앤 셈 치지 않는다. 0 인 투입 줄은 "안 넣었다"와
   "넣었다가 물렀다"를 구분하지 못한다.
--------------------------------------------------------------------------- */
function IssueRow({ woId, x, locked }: {
  woId: string;
  x: Rec['issues'][number];
  locked: boolean;
}) {
  const [mode, setMode] = useState<null | 'amend' | 'return'>(null);
  const [aState, aAction, aPending] = useActionState<FormState, FormData>(amendIssue, {});
  const [rState, rAction, rPending] = useActionState<FormState, FormData>(returnIssue, {});

  /* 고쳐지면 스스로 닫힌다. 열린 채로 두면 한 번 더 눌러 두 번 움직인다 */
  const done = aState.ok || rState.ok;
  useEffect(() => { if (done) setMode(null); }, [done]);

  return (
    <div className="border-b border-line-soft last:border-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
        <span className="min-w-0 flex-1 text-sm font-semibold text-ink">{x.item_name}</span>
        <span className="font-mono text-sm text-muted">{x.lot_no}</span>
        <span className="tnum text-base font-semibold text-ink">
          {num(x.qty)} {x.usage_uom}
        </span>
        {!locked && (
          <button type="button" onClick={() => setMode(mode ? null : 'amend')}
                  className="btn-quiet">
            {mode ? '닫기' : '정정'}
          </button>
        )}
      </div>

      {/* 이미 고친 줄이면 그 사실을 적는다. 기록지에도 같이 나간다 */}
      {x.amend_reason && (
        <p className="px-4 pb-2 text-xs leading-relaxed text-warn">
          정정함 · {x.amend_reason}
        </p>
      )}

      <Dialog
        open={!!mode}
        onClose={() => setMode(null)}
        wide
        title="투입 정정"
        note={<>{x.item_name} · <span className="font-mono">{x.lot_no}</span> ·{' '}
          <span className="tnum">지금 {num(x.qty)} {x.usage_uom}</span></>}
      >
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setMode('amend')} data-on={mode === 'amend'}
                  className="tile w-auto flex-1 items-center py-3 text-center">
            <span className="text-base font-semibold">수량을 잘못 적음</span>
            <span className="text-xs text-muted">수량을 고칩니다</span>
          </button>
          <button type="button" onClick={() => setMode('return')} data-on={mode === 'return'}
                  className="tile w-auto flex-1 items-center py-3 text-center">
            <span className="text-base font-semibold">넣지 말았어야 함</span>
            <span className="text-xs text-muted">원 로트로 반납합니다</span>
          </button>
        </div>

        {/* 숫자는 숫자판으로, 사유는 목록에서 고른다. 현장에는 키보드가 없다 */}
        {mode === 'return' ? (
          <form action={rAction} className="mt-4 space-y-4">
            <input type="hidden" name="id" value={x.id} />
            <input type="hidden" name="work_order_id" value={woId} />
            <NumPad name="qty" label="반납 수량" unit={x.usage_uom}
                    initial={String(Number(x.qty))} max={Number(x.qty)} />
            <PresetPicker name="reason" label="반납 사유"
                          presets={RETURN_REASONS} allowNone={false} />
            <p className="text-sm leading-relaxed text-muted">
              투입 기록은 그대로 남고 반납이 따로 적힙니다. 개봉해서 되돌릴 수
              없는 자재는 반납이 아니라 폐기로 처리해야 합니다.
            </p>
            <Msg state={rState} />
            <button type="submit" disabled={rPending} className="btn-primary w-full">
              {rPending ? '반납하는 중' : '반납한다'}
            </button>
          </form>
        ) : (
          <form action={aAction} className="mt-4 space-y-4">
            <input type="hidden" name="id" value={x.id} />
            <input type="hidden" name="work_order_id" value={woId} />
            <NumPad name="qty" label="맞는 수량" unit={x.usage_uom}
                    initial={String(Number(x.qty))} />
            <PresetPicker name="reason" label="정정 사유"
                          presets={AMEND_REASONS} allowNone={false} />
            <Msg state={aState} />
            <button type="submit" disabled={aPending} className="btn-primary w-full">
              {aPending ? '정정하는 중' : '정정한다'}
            </button>
          </form>
        )}
      </Dialog>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   오늘 할 것 · 챙길 것 (사용자 요청 2026-09-11)

   준비실에 서서 손에 든 종이를 찍으면 이 화면이 열린다. 그때 알아야 하는
   것은 셋이다 - 어제까지 어디까지 갔나, 오늘 무엇을 하나, 무엇을 챙기나.

   ── 오늘이 몇 일차인지 묻지 않는다 ──────────────────────────────────────
   사람에게 묻거나 날짜로 맞히지 않는다. **아직 끝나지 않은 공정 중 제품표준서가
   가장 이르다고 적은 것**이 오늘 할 일이다. 일이 끝나면 저절로 다음으로 넘어간다.
   `typical_day` 는 참고값이므로 다른 날에 해도 막지 않는다 (§3).

   ── 새 질의를 만들지 않는다 ────────────────────────────────────────────
   공정 · 기록 · 자재 로트가 이미 이 화면에 다 와 있다. 같은 것을 또 물으면
   두 값이 갈라질 자리가 생긴다 (§10 과 같은 이유).

   ── 판정하지 않는다 ────────────────────────────────────────────────────
   소요량은 제품표준서와 장입 장수로 계산한 **예정값**이다. 재고가 모자라 보이면
   짚되 막지 않는다 (§2 "경고만") - 통에 실제로 얼마나 남았는지는 사람이 본다.
--------------------------------------------------------------------------- */
function PrepCard(
  { ops, records, lots, productLots, skips, woId, canManage, woDone, sheets, loadUnit, onGo, goLabel }: {
    ops: Op[]; records: Rec[]; lots: LotOpt[];
    productLots: PlOpt[]; skips: Skip[]; woId: string; canManage: boolean; woDone: boolean;
    sheets: number; loadUnit: string | null;
    /** 오늘 적을 일차가 지금 열린 일차와 다를 때만 온다 */
    onGo: (() => void) | null;
    goLabel: string | null;
  },
) {
  /*
   * 끝난 공정. 재단 이후 공정은 제품 로트마다 기록이 갈리므로 **하나라도
   * 안 끝났으면 안 끝난 것**으로 본다 - 준비물은 남은 것 기준으로 챙긴다.
   */
  const doneOf = (o: Op) => {
    const mine = records.filter((r) => r.operation_id === o.id);
    /*
     * 재단 이후 공정은 제품 로트마다 - 마감했거나 건너뛰었으면(0149 · 멸균 선량 샘플) 그 로트는 끝났다
     * (사용자 2026-11-25 «남은 공정이 0개 여야 하는데..? 멸균 스킵이라고 했잖아?»).
     */
    if (o.after_cutting && productLots.length > 0) {
      return productLots.every((p) =>
        mine.some((r) => r.product_lot_id === p.id && !!r.ended_at)
        || skips.some((s) => s.operation_id === o.id && s.product_lot_id === p.id));
    }
    return mine.length > 0 && mine.every((r) => !!r.ended_at);
  };
  const left = ops.filter((o) => !doneOf(o));
  /*
   * 모든 공정을 마쳤으면 다음 할 일 - 배치 종료 (사용자 2026-11-25 «공정 종료 버튼은 어디에?? 관리자가
   * 공정 종료 할수있는건가?»). 배치 종료는 되돌릴 수 없어 생산관리자 · 시스템관리자가 배치 화면에서 한다.
   */
  if (left.length === 0) {
    if (woDone) return null;
    return (
      <section className="card py-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold text-ink">모든 공정을 마쳤습니다</h2>
          <span className="text-sm text-muted">남은 공정 0개</span>
        </div>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">
          다음은 배치 종료입니다. 생산관리자 · 시스템관리자가 배치 화면에서 합니다. 종료하면 되돌릴 수 없고,
          그다음 편철 표지를 인쇄합니다.
        </p>
        {canManage && (
          <Link href={`/production/${woId}`} className="btn-primary mt-3 w-full justify-center">
            배치 화면에서 배치 종료
          </Link>
        )}
      </section>
    );
  }

  const todayDay = Math.min(...left.map((o) => o.typical_day ?? 99));
  const today = left.filter((o) => (o.typical_day ?? 99) === todayDay);

  /* 오늘 할 공정의 자재를 품목별로 모은다. 같은 자재가 두 공정에 걸리면 더한다 */
  const need = new Map<string, {
    name: string; uom: string; qty: number; known: boolean;
    alt_uom?: string | null; alt_ratio?: string | number | null;
  }>();
  for (const o of today) {
    for (const b of o.bom) {
      const cur = need.get(b.item_id)
        ?? { name: b.item_name, uom: b.usage_uom, qty: 0, known: true, alt_uom: b.alt_uom, alt_ratio: b.alt_ratio };
      if (b.required === null) cur.known = false;
      else cur.qty += Number(b.required);
      need.set(b.item_id, cur);
    }
  }

  /* 재고는 이미 이 화면에 온 로트를 더해 낸다. 연구용 줄이 있는 품목은 재고 무제한 (lib/prep-stock) */
  const stock = prepStock(lots);

  const unit = loadUnit ?? '';

  return (
    <section className="card py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-ink">
          오늘 할 것{todayDay !== 99 ? ` · 보통 ${todayDay}일차` : ''}
        </h2>
        <span className="text-sm text-muted">남은 공정 {left.length}개</span>
      </div>

      {/*
        * 카드가 가리키는 일차가 지금 열린 일차와 다를 때만 나온다. 같으면
        * 누를 것이 없으므로 그리지 않는다 - 늘 있는 단추는 안 보인다.
        */}
      {onGo && goLabel && (
        <button type="button" onClick={onGo}
                className="btn-primary mt-3 w-full">
          {goLabel}
        </button>
      )}

      <ul className="mt-3 space-y-1">
        {today.map((o) => (
          <li key={o.id} className="flex items-baseline gap-3">
            <span className="font-mono text-xs text-faint">{o.code}</span>
            <span className="text-lg font-semibold text-ink">{chem(o.name)}</span>
            {o.qual_managed && !o.qualified && (
              <span className="text-xs font-semibold text-warn">자격 없음</span>
            )}
          </li>
        ))}
      </ul>

      {need.size > 0 && (
        <>
          <p className="label mb-1 mt-4">챙길 것</p>
          <ul className="divide-y divide-line-soft border-y border-line-soft">
            {[...need.entries()].map(([id, n]) => {
              const s = stock.get(id);
              const have = s?.have ?? 0;
              const short = prepShort(s, n);
              return (
                <li key={id} className="flex flex-wrap items-baseline gap-x-4 py-2">
                  <span className="min-w-0 flex-1 text-base text-ink">{n.name}</span>
                  <span className="tnum text-lg font-semibold text-ink">
                    {n.known ? +n.qty.toFixed(6) : '—'} {n.uom}
                    {n.known && altSuffix(n.qty, n) && (
                      <span className="ml-1 text-sm font-normal text-muted">{altSuffix(n.qty, n).trim()}</span>
                    )}
                  </span>
                  {/* 재고도 단위를 붙인다 (사용자 2026-11-20 «왜 재고가 Kg 단위로 나와?» - 단위가 없어 무엇인지 몰랐다) */}
                  {s?.research ? (
                    <span className="text-sm text-muted">연구용 · 재고 무제한</span>
                  ) : (
                    <span className={`tnum text-sm ${short ? 'font-semibold text-warn' : 'text-muted'}`}>
                      재고 {+have.toFixed(6)} {n.uom}{altSuffix(have, n)}{short ? ' · 모자람' : ''}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-1.5 text-xs leading-relaxed text-faint">
            제품표준서와 장입 {sheets}{unit} 으로 계산한 예정값입니다.
            실제로 넣은 양은 공정마다 그대로 적으십시오.
          </p>
        </>
      )}
    </section>
  );
}
