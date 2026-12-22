// =============================================================================
// 98_equipment_check_sheet.mjs - 설비 검교정 점검표 인쇄
// 근거: 사용자 2026-12-22 «만료 임박한 장비들 장소랑 장비 리스트 한장 뽑아서 들고다니면서
//       검교정 일자 기입해서 가져올수있도록 인쇄 되게끔»
// =============================================================================

import { readFileSync } from 'node:fs';
import { expiryState, equipmentPlace, groupByPlace } from '../../lib/equipment-check.ts';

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

];
