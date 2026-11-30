/* ---------------------------------------------------------------------------
   배치 제안에 넣을 판의 값 읽기 (정밀 점검 E · 2026-11-27). 서버만 부른다.

   «주문에서 계획» (생산 › 일정) · 계획 올리기 (addPlansFromOrder) · 출고 마감일 제안
   (estimateShipBy) 이 같은 판에서 같은 값을 읽어 lib/order-plan.ts proposeBatches 에 넣는다.
   전에는 셋이 따로 읽어 출고 마감일 제안만 시료 구간을 형명이 하나일 때만 읽고, 시간표 없는 판의
   배치 간격 기본값을 몰라 같은 주문에 다른 배치 수 · 날짜를 냈다.

     tiers      판의 시료 구간 (sample_plan)
     steps      판의 공정 시간표 (없으면 null)
     startMin   첫 단계 시각
     defaultGap 시간표 없는 판의 배치 간격 기본값 - 그 제품 가장 최근 종료 지시의 첫 ~ 마지막 기록일 근무일 수
     sized      판에 유효 크기가 적혀 있는가
--------------------------------------------------------------------------- */
import type { Db } from './db';
import { tidySteps } from './timeline-db';
import { addDays, isOff, type Step, type WorkCalendar } from './timeline';
import { firstStepMin, type ProposedBatch, type SampleTier } from './order-plan';

/** 형명이 드는 시행 중인 판. 판이 없으면 dm 이 null, 장당 개수를 모르면 per_sheet 가 null */
export interface ItemPlate {
  item_id: string; code: string; dm: string | null; dm_label: string | null;
  per_sheet: number | null; sheet_min: number | null; sheet_max: number | null;
}

/** 형명마다 그 형명이 드는 시행 중인 판 - order_plan_lines 와 같은 고르기 (형명 코드 차례) */
export async function pickPlates(db: Db, itemIds: string[]): Promise<ItemPlate[]> {
  const ids = [...new Set(itemIds.filter(Boolean))];
  if (ids.length === 0) return [];
  return db.rows<ItemPlate>(
    `select i.id::text as item_id, i.code, d.id::text as dm,
            coalesce(d.product_code, di.code) || ' ' || d.revision as dm_label,
            model_per_sheet(d.id, i.id) as per_sheet, d.sheet_min, d.sheet_max
       from item i
       left join lateral (
         select dm.* from device_master dm
          where dm_effective(dm.id) and exists (select 1 from dm_models(dm.id) m where m.id = i.id)
          order by dm.effective_from desc, (model_per_sheet(dm.id, i.id) is not null) desc, dm.id
          limit 1) d on true
       left join item di on di.id = d.item_id
      where i.id = any($1::uuid[])
      order by i.code`, [ids]);
}

/* ---------------------------------------------------------------------------
   수주를 넣을 때 모자라는 자재 (0182 · 사용자 2026-11-30 «수주를 진행한다고 예측했을때 부족한 재고 수량이
   있는지 수주 입력시에 알려주면»)

   제안 배치(proposeBatches)를 같은 장수끼리 묶어 order_material_check 에 넘긴다. 같은 장수 배치는 구성표 ·
   원료 소요가 같으므로 묶어도 셈이 같고, 필요일은 그 가운데 첫 배치의 시작일이다.
--------------------------------------------------------------------------- */
export interface VirtualBatch { dm: string; item: string; sheets: number; n: number; on: string; kind: 'THIS' | 'OTHER' }

export function virtualBatches(dm: string, item: string, batches: ProposedBatch[], kind: VirtualBatch['kind']): VirtualBatch[] {
  const out = new Map<number, VirtualBatch>();
  for (const b of batches) {
    const v = out.get(b.sheets);
    if (v) { v.n += 1; if (b.startOn < v.on) v.on = b.startOn; }
    else out.set(b.sheets, { dm, item, sheets: b.sheets, n: 1, on: b.startOn, kind });
  }
  return [...out.values()];
}

export interface StockRow {
  item_id: string; code: string; name: string; type: string; uom: string; band: string | null;
  /** 이 주문 · 이미 잡힌(일정의 계획 · 진행 중 지시 · 다른 주문) · 원액 제조분 */
  this_qty: number; other_qty: number; via_qty: number; via: string | null;
  need: number; unknown: boolean; first_need_on: string | null;
  stock: number; on_order: number; next_expected_on: string | null;
  short: number; lead_days: number | null; order_by: string | null;
}

export async function orderMaterialCheck(db: Db, batches: VirtualBatch[]): Promise<StockRow[]> {
  const rows = await db.rows<{
    item_id: string; item_code: string; item_name: string; item_type: string; usage_uom: string; band: string | null;
    this_qty: string; other_qty: string; via_qty: string; via: string | null; need_qty: string; unknown: boolean;
    first_need_on: string | null; stock_qty: string; on_order_qty: string; next_expected_on: string | null;
    short_qty: string; lead_days: number | null; order_by: string | null;
  }>(`select * from order_material_check($1::jsonb)`, [JSON.stringify(batches)]);
  return rows.map((r) => ({
    item_id: r.item_id, code: r.item_code, name: r.item_name, type: r.item_type, uom: r.usage_uom, band: r.band,
    this_qty: Number(r.this_qty), other_qty: Number(r.other_qty), via_qty: Number(r.via_qty), via: r.via,
    need: Number(r.need_qty), unknown: r.unknown, first_need_on: r.first_need_on,
    stock: Number(r.stock_qty), on_order: Number(r.on_order_qty), next_expected_on: r.next_expected_on,
    short: Number(r.short_qty), lead_days: r.lead_days, order_by: r.order_by,
  }));
}

export interface DmPlanInputs {
  sized: boolean;
  tiers: SampleTier[];
  steps: Step[] | null;
  startMin: number;
  defaultGap: number | null;
}

export async function loadDmPlanInputs(db: Db, dmIds: string[], cal: WorkCalendar): Promise<Map<string, DmPlanInputs>> {
  const ids = [...new Set(dmIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  const rows = await db.rows<{
    dm: string; sized: boolean; tiers: { min: number; max: number | null; samples: number }[];
    gap_from: string | null; gap_to: string | null; steps: Step[] | null;
  }>(
    `select dm.id::text as dm, dm.usable_w is not null as sized,
            coalesce((select json_agg(json_build_object('min', sp.min_qty, 'max', sp.max_qty, 'samples', sp.sample_qty)
                                      order by sp.min_qty)
                        from sample_plan sp where sp.device_master_id = dm.id), '[]'::json) as tiers,
            to_char(g.f, 'YYYY-MM-DD') as gap_from, to_char(g.l, 'YYYY-MM-DD') as gap_to,
            (select t.steps from dmr_timeline t where t.device_master_id = dm.id) as steps
       from device_master dm
       left join lateral (
         select min(pr.work_date) as f, max(pr.work_date) as l from process_record pr
          where pr.work_order_id = (select wo.id from work_order wo
                                     where wo.status = 'DONE'
                                       and wo.device_master_id in (select d2.id from device_master d2 where d2.item_id = dm.item_id)
                                     order by wo.issued_at desc limit 1)) g on true
      where dm.id = any($1::uuid[])`, [ids]);
  const out = new Map<string, DmPlanInputs>();
  for (const r of rows) {
    const steps = r.steps?.length ? tidySteps(r.steps) : null;
    let defaultGap: number | null = null;
    if (r.gap_from && r.gap_to) {
      defaultGap = 0;
      for (let day = r.gap_from; day <= r.gap_to; day = addDays(day, 1)) if (!isOff(day, cal)) defaultGap++;
    }
    out.set(r.dm, { sized: r.sized, tiers: r.tiers, steps, startMin: firstStepMin(steps), defaultGap });
  }
  return out;
}
