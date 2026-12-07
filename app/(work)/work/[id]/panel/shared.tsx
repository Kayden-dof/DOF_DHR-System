'use client';

import { useEffect, useState } from 'react';
import { num } from '@/lib/fmt';
import { nowLocalKST } from '@/lib/kst';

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
export const lotLeft = (l: LotOpt) => l.research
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
export const skippable = (o: { after_cutting: boolean; name: string }) => o.after_cutting && /멸균/.test(o.name);
export interface SampleTier { min_qty: number; max_qty: number | null; sample_qty: number }

/*
 * 정정 · 반납 사유. 현장에는 키보드가 없다 (사용자 지적). 자유 입력 대신
 * 실제로 일어나는 일을 미리 적어 두고 고르게 한다. 목록에 없는 일이 자주
 * 생기면 그때 목록을 늘린다 - 자유 입력으로 돌아가지 않는다.
 */
export const AMEND_REASONS = [
  '계량값을 잘못 읽음',
  '단위를 잘못 봄',
  '다른 공정 몫을 함께 적음',
  '기입 중 잘못 눌림',
];

export const RETURN_REASONS = [
  '중복 기입',
  '다른 로트로 잘못 적음',
  '실제로 넣지 않음',
  '필요량보다 많이 꺼냄',
];

/*
 * 순환자를 타일로 보여 줄 최대 인원. 없음 타일까지 합해 3열 두 줄이 한계다.
 * 이보다 많아지면 목록으로 바꾼다.
 */
export const ROTATION_TILE_MAX = 5;

export const REASONS = [
  '해당 공정 미실시',
  '자재 사용 없음',
  '이전 일차에 투입 완료',
  '설비 점검으로 미실시',
];

/* 일차 · 작업일 · 시각을 고치는 흔한 까닭 (0139). 눌러 채우고 고쳐 적을 수 있다 */
export const FIX_REASONS = [
  '종이 기록서에 맞춤',
  '일차를 잘못 고름',
  '날짜 · 시각을 잘못 넣음',
];

/*
 * 한국 시각으로 지금. 사람이 칸을 고치기 전까지 30초마다 따라간다 - 열어 둔 화면의
 * 기본값이 낡지 않게 한다 (0139). 고른 공정에서만 그려지므로 서버 렌더와 어긋나지 않는다.
 */
export function useNowLocal(): string {
  const [now, setNow] = useState(() => nowLocalKST());
  useEffect(() => {
    const t = setInterval(() => setNow(nowLocalKST()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}
