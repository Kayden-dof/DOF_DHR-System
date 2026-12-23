import type { CheckSheetRow } from '@/lib/equipment-check';
import { cleanRects, equipmentSpots, type Rect } from '@/lib/floor-plan';
import type { PlanMark } from './plan-sheet';

type Db = { rows: <T>(sql: string) => Promise<T[]> };

/** 점검표와 정리표가 함께 쓰는 설비 줄. 배치도 자리도 여기서 온다 */
export interface EquipPrintRow extends CheckSheetRow {
  room_id: string | null; x: number | null; y: number | null;
}

/** 쓰는 설비 전부. 만료는 설비 화면 머리줄과 같이 공정 밸리데이션 가운데 가장 늦은 것이다 */
export const loadCheckRows = (db: Db) =>
  db.rows<EquipPrintRow>(
    `select e.id, e.code, e.name, e.note, e.check_cycle, e.check_items,
            e.room_id, e.pos_x_mm as x, e.pos_y_mm as y,
            r.code as room_code, r.name as room_name, tr.name as to_room_name,
            v.performed_on::text as performed_on, v.valid_until::text as valid_until,
            (v.valid_until - (timezone('Asia/Seoul', now()))::date) as days_left
       from equipment e
       left join room r on r.id = e.room_id and r.is_active
       left join room tr on tr.id = e.to_room_id and tr.is_active
       left join lateral (
         select performed_on, valid_until from equipment_validation
          where equipment_id = e.id and kind = 'VALIDATION'
          order by valid_until desc, performed_on desc limit 1
       ) v on true
      where e.is_active
      order by e.code`);

export interface PlanRoomRow { id: string; code: string; name: string; rects: Rect[] }

/** 배치도 화면에 그린 방 그대로 */
export async function loadPlanRooms(db: Db): Promise<PlanRoomRow[]> {
  const rooms = await db.rows<Omit<PlanRoomRow, 'rects'> & { rects: unknown }>(
    `select id, code, name, rects from room where is_active order by code`);
  return rooms.map((r) => ({ ...r, rects: cleanRects(r.rects) }));
}

/**
 * 목록 차례대로 번호와 자리를 붙인다. 자리 셈은 배치도 화면과 같이 쓰는 설비 전부(all)로
 * 한다 - 방만 정한 설비를 줄 세운 자리가 화면과 같아야 한다.
 */
export function planMarks(rooms: PlanRoomRow[], all: EquipPrintRow[], listed: EquipPrintRow[]): PlanMark[] {
  const spots = equipmentSpots(rooms, all);
  return listed.map((e, i) => ({
    no: i + 1, code: e.code, name: e.name, spot: spots.get(e.id) ?? null, off: e.check_cycle === 'NONE',
  }));
}
