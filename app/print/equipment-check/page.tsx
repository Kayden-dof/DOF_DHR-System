import { requireUser, blocksScreen } from '@/lib/session';
import Denied from '@/components/denied';
import { withUser } from '@/lib/db';
import { getBrand } from '@/lib/brand';
import { fmtDate } from '@/lib/fmt';
import { chunkRows } from '@/lib/print-pages';
import { expiryState, groupByPlace, type PlaceGroup } from '@/lib/equipment-check';
import { loadCheckRows, loadPlanRooms, planMarks } from './rows';
import PlanSheet from './plan-sheet';
import PrintBar from '../docs-check/print-bar';

export const dynamic = 'force-dynamic';
export const metadata = { title: '설비 검교정 점검표' };

/* ---------------------------------------------------------------------------
   설비 검교정 점검표 (사용자 2026-12-22 «만료 임박한 장비들 장소랑 장비 리스트 한장 뽑아서
   들고다니면서 검교정 일자 기입해서 가져올수있도록 인쇄»)

   설비 화면에서 거른 그대로(만료 임박 · 경과 · 둘 다)를 장소별로 묶어 찍는다. 검교정 일자와
   비고는 빈칸이다 - 현장에서 손으로 적고, 돌아와 설비 화면에서 등록한다.

   마지막 장은 배치도다 (사용자 2026-12-23 «점검표에 장비 배치도가 없다»). 목록의 번호를 그 자리에
   찍는다. 양면으로 뽑으면 종이 한 장이다.

   기록이 아니다. 인쇄 대장에 남지 않고 아무것도 잠그지 않는다 (print-bar 와 같은 갈래).
--------------------------------------------------------------------------- */

const SCOPE = {
  soon: (n: number) => `만료 ${n}일 이내`,
  gone: () => '기한 경과 · 기록 없음',
  due: (n: number) => `만료 ${n}일 이내 · 기한 경과 · 기록 없음`,
} as const;
type Scope = keyof typeof SCOPE;

/* 한 장에 담는 줄 수. 줄은 남는 높이를 나눠 갖되 손으로 적을 만한 높이를 지킨다 */
const ROWS = 28;
const BODY_MM = 224;
const rowHeight = (n: number) => `${Math.min(10, BODY_MM / Math.max(n, 1)).toFixed(2)}mm`;

const cell = { padding: '0 4pt', verticalAlign: 'middle', lineHeight: 1.15 } as const;

function CheckTable({ groups, from, height }: { groups: PlaceGroup[]; from: number; height: string }) {
  let no = from;
  return (
    <table className="print-table" style={{ tableLayout: 'fixed', width: 'calc(100% - 1px)' }}>
      <thead>
        <tr style={{ height: '7mm' }}>
          <th style={cell} className="w-[5%] text-center">번호</th>
          <th style={cell} className="w-[18%]">장소</th>
          <th style={cell} className="w-[9%]">관리번호</th>
          <th style={cell} className="w-[20%]">장비명</th>
          <th style={cell} className="w-[11%]">검교정 항목</th>
          <th style={cell} className="w-[12%]">만료일</th>
          <th style={cell} className="w-[15%] text-center">검교정 일자</th>
          <th style={cell} className="w-[10%]">비고</th>
        </tr>
      </thead>
      <tbody>
        {groups.map((g) => g.rows.map((e, i) => (
          <tr key={e.id} style={{ height }}>
            <td style={cell} className="tnum text-center">{++no}</td>
            {i === 0 && <td style={cell} rowSpan={g.rows.length} className="font-bold">{g.place ?? ''}</td>}
            <td style={cell} className="font-mono font-bold">{e.code}</td>
            <td style={cell}>{e.name}</td>
            <td style={cell}>{e.check_items ?? ''}</td>
            <td style={cell} className="tnum nb">{e.valid_until ? fmtDate(e.valid_until) : '기록 없음'}</td>
            {/* 연 · 월 · 일을 적을 자리. 점만 찍어 두고 숫자는 손으로 */}
            <td style={cell}>
              <span className="flex justify-around"><span>.</span><span>.</span></span>
            </td>
            <td style={cell} />
          </tr>
        )))}
      </tbody>
    </table>
  );
}

export default async function EquipmentCheckSheet({ searchParams }: {
  searchParams: Promise<{ f?: string }>;
}) {
  const user = await requireUser();
  if (blocksScreen(user, '/equipment')) return <Denied what="이 인쇄물" need="생산관리자 또는 시스템관리자" />;
  const raw = (await searchParams).f;
  const f: Scope = raw === 'gone' || raw === 'due' ? raw : 'soon';
  const { expiryWarnDays: warnDays } = await getBrand();

  const d = await withUser(user, async (db) => ({
    rows: await loadCheckRows(db),
    rooms: await loadPlanRooms(db),
    now: await db.val<string>(`select to_char(timezone('Asia/Seoul', now()), 'YYYY-MM-DD HH24:MI')`),
  }));

  const picked = d.rows.filter((e) => {
    const s = expiryState(e, warnDays);
    return f === 'due' ? s === 'soon' || s === 'gone' : s === f;
  });
  const ordered = groupByPlace(picked).flatMap((g) => g.rows);
  const pages = chunkRows(ordered, ROWS, ROWS);
  const marks = planMarks(d.rooms, d.rows, ordered);
  const withPlan = marks.some((m) => m.spot);
  const total = pages.length + (withPlan ? 1 : 0);
  const back = `/equipment?f=${f}`;

  return (
    <>
      <PrintBar back={back} title={`설비 검교정 점검표 · ${picked.length}대`} />
      {pages.map((rows, k) => (
        <div key={k} className="sheet text-[12px] text-black">
          <header className="mb-2 flex items-end justify-between border-b-2 border-black pb-2 pt-2">
            <div>
              <h1 className="text-[18px] font-bold">설비 검교정 점검표</h1>
              <p className="mt-1 text-[11px]">
                {SCOPE[f](warnDays)} · {picked.length}대 · 출력 {d.now} · {user.full_name}
              </p>
            </div>
            {total > 1 && <span className="tnum text-[11px]">{k + 1} / {total}</span>}
          </header>
          {rows.length === 0
            ? <p>해당 설비가 없습니다.</p>
            : <CheckTable groups={groupByPlace(rows)} from={k * ROWS} height={rowHeight(rows.length)} />}
          <p className="mt-2 text-[10px]">
            현장에서 적어 오는 종이이며 기록이 아닙니다. 적은 날짜는 설비 화면의 밸리데이션 등록에서 넣습니다.
          </p>
        </div>
      ))}
      {withPlan && <PlanSheet rooms={d.rooms} marks={marks} page={`${total} / ${total}`} listName="점검표" />}
    </>
  );
}
