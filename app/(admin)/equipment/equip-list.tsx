'use client';

import { useMemo, useState } from 'react';
import { Empty } from '@/components/ui';
import { EquipCard, type EquipRow, type OpOption } from './equipment-forms';

/* ---------------------------------------------------------------------------
   설비 목록 (사용자 2026-12-23 · 전체 UX 점검 6)

   설비 한 대가 약 360px 카드로 늘 펼쳐져 있어, 46대면 화면 열여덟 개 길이였고 찾기 칸도 없었다.
   한 줄(코드 · 이름 · 장소 · 만료일 · 상태)로 접고, 줄을 누르면 전에 있던 카드 내용이 그대로 펼쳐진다.
   찾기는 화면에 있는 줄만 거르므로 서버에 다시 묻지 않는다.
--------------------------------------------------------------------------- */

const flat = (s: string) => s.toLowerCase().replace(/\s+/g, '');

export default function EquipList({ rows, ops, warnDays, writable, find = '' }: {
  rows: (EquipRow & { place: string | null })[]; ops: OpOption[]; warnDays: number; writable: boolean;
  /** 통합 찾기에서 온 설비 코드 (?q=) */
  find?: string;
}) {
  const [q, setQ] = useState(find);
  const [opened, setOpened] = useState<ReadonlySet<string>>(
    () => new Set(find ? rows.filter((e) => flat(e.code) === flat(find)).map((e) => e.id) : []));

  const shown = useMemo(() => {
    const words = q.split(/\s+/).filter(Boolean).map(flat);
    if (!words.length) return rows;
    return rows.filter((e) => {
      const text = flat([e.code, e.name, e.place, e.note, e.check_items, e.vendor_name,
        ...e.history.map((h) => h.report_no)].filter(Boolean).join(' '));
      return words.every((w) => text.includes(w));
    });
  }, [q, rows]);

  const toggle = (id: string) => setOpened((was) => {
    const next = new Set(was);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off"
               aria-label="설비 찾기" placeholder="코드 · 이름 · 장소 · 보고서 번호로 찾기"
               className="input w-full max-w-sm" />
        <span className="text-xs tnum text-muted" role="status">
          {q.trim() ? `${rows.length}대 가운데 ${shown.length}대` : `${rows.length}대`}
        </span>
        {opened.size > 0 && (
          <button type="button" onClick={() => setOpened(new Set())} className="qd-text-action ml-auto">모두 접기</button>
        )}
      </div>
      {shown.length === 0 ? (
        <div className="card">
          <Empty hint="다른 말로 찾거나 찾기 칸을 비우면 모두 보입니다"
                 action={<button type="button" onClick={() => setQ('')} className="btn-ghost">찾기 지우기</button>}>
            «{q.trim()}» 에 맞는 설비가 없습니다
          </Empty>
        </div>
      ) : (
        <div className="dhr-equip-list">
          <div className="dhr-equip-head" aria-hidden>
            <span /><span>코드</span><span>설비명</span><span>장소</span><span>만료일</span><span>상태</span>
          </div>
          {shown.map((e) => (
            <EquipCard key={e.id} e={e} place={e.place} ops={ops} warnDays={warnDays} writable={writable}
                       open={opened.has(e.id)} onToggle={() => toggle(e.id)} />
          ))}
        </div>
      )}
    </div>
  );
}
