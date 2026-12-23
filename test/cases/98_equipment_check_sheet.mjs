// =============================================================================
// 98_equipment_check_sheet.mjs - 설비 검교정 점검표 인쇄
// 근거: 사용자 2026-12-22 «만료 임박한 장비들 장소랑 장비 리스트 한장 뽑아서 들고다니면서
//       검교정 일자 기입해서 가져올수있도록 인쇄 되게끔»
// =============================================================================

import { readFileSync } from 'node:fs';
import { expiryState, equipmentPlace, groupByPlace } from '../../lib/equipment-check.ts';
import { masterData as master } from '../fixtures.mjs';
import { equipmentSpots, spreadBadges } from '../../lib/floor-plan.ts';

const src = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const row = (code, room, note = null, to = null, room_code = null) => ({
  id: code, code, name: code, note, check_cycle: 'ANNUAL', check_items: null,
  room_code, room_name: room, to_room_name: to, valid_until: '2027-01-13', days_left: 21,
});

export default [

{
  id: 'EC-01', expect: '통과',
  name: '만료 갈래 - 30일 이내 임박(0일 · 30일 포함), 31일 유효, 지남 · 기록 없음 경과, 대상 아님은 따로. 화면과 종이가 같은 함수',
  async run(t) {
    const s = (days_left, valid_until = '2027-01-01', check_cycle = 'ANNUAL') =>
      expiryState({ check_cycle, valid_until, days_left }, 30);
    t.eq([s(0), s(30), s(31), s(-1), s(null, null), s(5, '2027-01-01', 'NONE')].join(','),
      'soon,soon,valid,gone,gone,none', '경계');
    for (const f of ['app/(admin)/equipment/page.tsx', 'app/print/equipment-check/page.tsx']) {
      t.ok(src(f).includes('expiryState('), f);
    }
  },
},

{
  id: 'EC-02', expect: '통과',
  name: '장소 - 배치도 방이 먼저, 없으면 비고의 설치일 다음 토막, 둘 다 없으면 비운다',
  async run(t) {
    const note = '에이원이엔씨 AHU-1 · 설치 2025-03-25 · 기계실 · 관리 압력';
    t.eq(equipmentPlace(row('A', null, note)), '기계실', '비고');
    t.eq(equipmentPlace(row('A', '창고', note)), '창고', '방이 이긴다');
    t.eq(equipmentPlace(row('A', '자재보관실', null, '청정복도')), '자재보관실(→ 청정복도)', '패스박스');
    t.eq(equipmentPlace(row('A', null, '설치 2025-03-25 · 관리 압력')), null, '장소 없는 비고');
    t.eq(equipmentPlace(row('A', null, null)), null, '비고 없음');
  },
},

{
  id: 'EC-03', expect: '통과',
  name: '장소별 묶음 - 방 번호 차례, 건너편이 붙은 곳은 그 방 뒤, 장소 모름은 끝, 빠지는 설비 없음',
  async run(t) {
    const rows = [row('M-9', null), row('M-3', '포장실', null, null, '102'), row('M-2', '자재실', null, '복도', '101'),
      row('M-10', '자재실', null, null, '101'), row('M-1', null, '설치 2025-01-01 · 자재실 · 관리 온도')];
    const g = groupByPlace(rows);
    t.eq(g.map((x) => `${x.place}:${x.rows.map((e) => e.code).join('+')}`).join(' | '),
      '자재실:M-1+M-10 | 자재실(→ 복도):M-2 | 포장실:M-3 | null:M-9', '차례');
  },
},

{
  id: 'EC-04', expect: '통과',
  name: '배치도 자리 - 저장된 자리 그대로, 방만 정한 설비는 그 방 안, 방도 자리도 없으면 빠진다. 화면과 종이가 같은 함수 (사용자 2026-12-23)',
  async run(t) {
    const rooms = [{ id: 'r', rects: [{ x: 1000, y: 0, w: 3000, h: 3000 }] }];
    const m = equipmentSpots(rooms, [
      { id: 'a', room_id: 'r', x: 1500, y: 700 }, { id: 'b', room_id: 'r', x: null, y: null },
      { id: 'c', room_id: null, x: null, y: null }, { id: 'd', room_id: null, x: 9000, y: 100 }]);
    t.eq(JSON.stringify(m.get('a')), '{"x":1500,"y":700,"auto":false}', '저장된 자리');
    const b = m.get('b');
    t.ok(b.auto && b.x > 1000 && b.x < 4000 && b.y > 0 && b.y < 3000, '방 안');
    t.eq([m.has('c'), m.has('d')].join(','), 'false,true', '자리 없음은 빠지고 방 밖 자리는 남는다');
    for (const f of ['app/(admin)/equipment/plan/floor-plan.tsx', 'app/print/equipment-check/rows.ts']) {
      t.ok(src(f).includes('equipmentSpots('), f);
    }
    for (const f of ['app/print/equipment-check/page.tsx', 'app/print/equipment-list/page.tsx']) {
      t.ok(src(f).includes('planMarks(d.rooms, d.rows,') && src(f).includes('<PlanSheet'), `${f} 배치도 장`);
    }
  },
},

{
  id: 'EC-05', expect: '통과',
  name: '번호표 벌리기 - 같은 자리에 몰린 설비도 번호가 겹치지 않고 방 이름을 가리지 않으며 종이 안에 남는다',
  async run(t) {
    const pts = [...Array(8)].map((_, i) => ({ x: 50 + (i % 2), y: 40 }));
    const name = { x: 40, y: 30, w: 20, h: 4 };
    const out = spreadBadges(pts, 2.9, { w: 265, h: 90 }, [name]);
    let near = Infinity;
    out.forEach((a, i) => out.slice(i + 1).forEach((c) => { near = Math.min(near, Math.hypot(a.x - c.x, a.y - c.y)); }));
    t.ok(near >= 5.8, `가장 가까운 두 번호 ${near.toFixed(2)} mm`);
    t.ok(out.every((p) => p.x >= 2.9 && p.x <= 262.1 && p.y >= 2.9 && p.y <= 87.1), '종이 안');
    t.ok(out.every((p) => p.y <= 27.2 || p.y >= 36.8 || p.x <= 37.2 || p.x >= 62.8), '방 이름을 비킨다');
    t.eq(JSON.stringify(spreadBadges(pts, 2.9, { w: 265, h: 90 }, [name])), JSON.stringify(out), '늘 같은 결과');
  },
},

{
  id: 'EC-06', expect: '통과',
  name: '장비 정리표 - 전체 탭에서 열고, 대상과 대상 아님을 갈라 빠지는 설비가 없다. 조회문이 돌고 최신 밸리데이션을 쓴다 (사용자 2026-12-23 «전체 탭에는 장비 정리표»)',
  async run(t) {
    const page = src('app/print/equipment-list/page.tsx');
    t.ok(src('app/(admin)/equipment/page.tsx').includes('href="/print/equipment-list"'), '전체 탭 단추');
    t.ok(page.includes("check_cycle !== 'NONE'") && page.includes("check_cycle === 'NONE'"), '두 갈래로 모두 담는다');
    const sql = src('app/print/equipment-check/rows.ts').match(/`([\s\S]+?)`/)[1];
    const m = await master(t);
    const id = await t.val(`insert into equipment (code, name, check_items) values ('EC-06', '시험 저울', '무게') returning id`);
    for (const [on, until] of [['2025-01-01', '2025-12-31'], ['2026-01-01', '2026-12-31']]) {
      await t.rows(`insert into equipment_validation (equipment_id, performed_on, valid_until, report_no, registered_by, kind)
                    values ($1,$2,$3,'R',$4,'VALIDATION')`, [id, on, until, m.admin]);
    }
    const mine = (await t.rows(sql)).filter((e) => e.code === 'EC-06');
    t.eq(mine.map((e) => `${e.performed_on}~${e.valid_until}`).join(), '2026-01-01~2026-12-31', '한 줄 · 최신');
  },
},

];
