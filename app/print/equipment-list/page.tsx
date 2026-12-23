import { requireUser, blocksScreen } from '@/lib/session';
import Denied from '@/components/denied';
import { withUser } from '@/lib/db';
import { getBrand } from '@/lib/brand';
import { fmtDate } from '@/lib/fmt';
import { chunkRows } from '@/lib/print-pages';
import { cycleLabel, expiryState, groupByPlace, isNoExpiry, type ExpiryState } from '@/lib/equipment-check';
import PlanSheet from '../equipment-check/plan-sheet';
import { loadCheckRows, loadPlanRooms, planMarks, type EquipPrintRow } from '../equipment-check/rows';
import PrintBar from '../docs-check/print-bar';

export const dynamic = 'force-dynamic';
export const metadata = { title: '장비 정리표' };

/* ---------------------------------------------------------------------------
   장비 정리표 (사용자 2026-12-23 «전체 검교정 항목도 한두장에 뽑을수 있도록 전체 탭에는 장비 정리표»)

   쓰는 설비 전부를 검교정 대상과 대상 아님으로 갈라 장소별로 찍는다. 한 장에 34대라 대상
   한 장 · 대상 아님 한 장, 모두 두 장이 보통이다. 마지막에 배치도 한 장이 붙는다. 번호는 두 표를
   이어서 매긴다 - 배치도에서 번호 하나가 설비 하나를 가리켜야 한다.

   기록이 아니다. 인쇄 대장에 남지 않고 아무것도 잠그지 않는다 (print-bar 와 같은 갈래).
--------------------------------------------------------------------------- */

const ROWS = 34;
const BODY_MM = 224;
const cell = { padding: '0 4pt', verticalAlign: 'middle', lineHeight: 1.1 } as const;
const STATE: Record<ExpiryState, string> = {
  valid: '유효', soon: '만료 임박', gone: '기한 경과', none: '대상 아님',
};

function ListTable({ rows, from, warnDays }: { rows: EquipPrintRow[]; from: number; warnDays: number }) {
  let no = from;
  const height = `${Math.min(7.5, BODY_MM / Math.max(rows.length, 1)).toFixed(2)}mm`;
  return (
    <table className="print-table" style={{ tableLayout: 'fixed', width: 'calc(100% - 1px)' }}>
      <thead>
        <tr style={{ height: '7mm' }}>
          <th style={cell} className="w-[5%] text-center">번호</th>
          <th style={cell} className="w-[15%]">장소</th>
          <th style={cell} className="w-[8%]">관리번호</th>
          <th style={cell} className="w-[18%]">장비명</th>
          <th style={cell} className="w-[12%]">검교정 항목</th>
          <th style={cell} className="w-[8%]">주기</th>
          <th style={cell} className="w-[12%]">수행일</th>
          <th style={cell} className="w-[12%]">만료일</th>
          <th style={cell} className="w-[10%]">상태</th>
        </tr>
      </thead>
      <tbody>
        {groupByPlace(rows).map((g) => g.rows.map((e, i) => {
          const state = expiryState(e, warnDays);
          const off = state === 'none';
          return (
            <tr key={e.id} style={{ height }}>
              <td style={cell} className="tnum text-center">{++no}</td>
              {i === 0 && <td style={cell} rowSpan={g.rows.length} className="font-bold">{g.place ?? ''}</td>}
              <td style={cell} className="font-mono font-bold">{e.code}</td>
              <td style={cell}>{e.name}</td>
              <td style={cell}>{off ? '-' : e.check_items ?? ''}</td>
              <td style={cell}>{off ? '-' : e.check_cycle === 'ONCE' ? '최초 1회' : cycleLabel(e.check_cycle)}</td>
              <td style={cell} className="tnum nb">
                {off ? '-' : e.performed_on ? fmtDate(e.performed_on) : ''}
              </td>
              <td style={cell} className="tnum nb">
                {off ? '-' : isNoExpiry(e.valid_until) ? '기한 없음' : e.valid_until ? fmtDate(e.valid_until) : ''}
              </td>
              <td style={cell} className={`nb${state === 'soon' || state === 'gone' ? ' font-bold' : ''}`}>
                {state === 'gone' && e.valid_until === null ? '기록 없음' : STATE[state]}
              </td>
            </tr>
          );
        }))}
      </tbody>
    </table>
  );
}

export default async function EquipmentListSheet() {
  const user = await requireUser();
  if (blocksScreen(user, '/equipment')) return <Denied what="이 인쇄물" need="생산관리자 또는 시스템관리자" />;
  const { expiryWarnDays: warnDays } = await getBrand();

  const d = await withUser(user, async (db) => ({
    rows: await loadCheckRows(db),
    rooms: await loadPlanRooms(db),
    now: await db.val<string>(`select to_char(timezone('Asia/Seoul', now()), 'YYYY-MM-DD HH24:MI')`),
  }));

  const parts = [
    { title: '검교정 대상', rows: d.rows.filter((e) => e.check_cycle !== 'NONE') },
    { title: '검교정 대상 아님', rows: d.rows.filter((e) => e.check_cycle === 'NONE') },
  ].map((p) => ({ ...p, rows: groupByPlace(p.rows).flatMap((g) => g.rows) }));
  const pages = parts.flatMap((p, i) => (p.rows.length === 0 ? []
    : chunkRows(p.rows, ROWS, ROWS).map((rows, k) => ({
        title: p.title, count: p.rows.length, rows, from: (i === 0 ? 0 : parts[0].rows.length) + k * ROWS,
      }))));
  const marks = planMarks(d.rooms, d.rows, parts.flatMap((p) => p.rows));
  const withPlan = marks.some((m) => m.spot);
  const total = pages.length + (withPlan ? 1 : 0);
  const count = (s: ExpiryState) => d.rows.filter((e) => expiryState(e, warnDays) === s).length;

  return (
    <>
      <PrintBar back="/equipment" title={`장비 정리표 · ${d.rows.length}대`} />
      {pages.length === 0 && <div className="sheet text-black"><p>등록된 설비가 없습니다.</p></div>}
      {pages.map((p, k) => (
        <div key={k} className="sheet text-[12px] text-black">
          <header className="mb-2 flex items-end justify-between border-b-2 border-black pb-2">
            <div>
              <h1 className="text-[18px] font-bold">
                장비 정리표 <span className="text-[13px]">{p.title} {p.count}대</span>
              </h1>
              <p className="mt-1 text-[11px]">
                전체 {d.rows.length}대 · 유효 {count('valid')} · 만료 {warnDays}일 이내 {count('soon')} ·
                {' '}기한 경과 · 기록 없음 {count('gone')} · 대상 아님 {count('none')} · 출력 {d.now} · {user.full_name}
              </p>
            </div>
            {total > 1 && <span className="tnum text-[11px]">{k + 1} / {total}</span>}
          </header>
          <ListTable rows={p.rows} from={p.from} warnDays={warnDays} />
        </div>
      ))}
      {withPlan && (
        <PlanSheet rooms={d.rooms} marks={marks} page={`${total} / ${total}`} listName="장비 정리표" />
      )}
    </>
  );
}
