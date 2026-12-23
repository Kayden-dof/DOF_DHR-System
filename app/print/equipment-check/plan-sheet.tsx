import { bounds, mainRect, spreadBadges, type Rect } from '@/lib/floor-plan';

/* ---------------------------------------------------------------------------
   점검표 · 장비 정리표의 배치도 장 (사용자 2026-12-23 «점검표에 장비 배치도가 없다» ·
   «장비 정리표에도 배치도가 나오게»)

   목록에 든 설비만, 목록과 같은 번호로 찍는다. 검교정 대상이 아닌 설비는 점선 번호다. 도면이 가로로 길면(37 m × 11 m) 세로 A4 에
   반시계 90도로 돌려 앉힌다 - 가로 장을 섞으면 Chrome 이 모든 장을 줄여 찍는다 (2026-12-18).
   좌표는 모두 종이 mm 다. 흑백으로 뽑아도 읽히게 색을 쓰지 않는다.
--------------------------------------------------------------------------- */

const LONG = 265, SHORT = 184;          // 여백을 뺀 A4
const HEAD = 16, ROW = 5, COLS = 4, FOOT = 6;
const R = 2.9;                          // 번호표 반지름

/* 글자 폭 어림 (em) */
const em = (s: string) => [...s].reduce((a, ch) => a + (/[ㄱ-힣]/.test(ch) ? 1 : 0.62), 0);

export interface PlanMark {
  no: number; code: string; name: string; spot: { x: number; y: number } | null;
  /** 검교정 대상 아님. 정리표에만 있다 */
  off?: boolean;
}

export default function PlanSheet({ rooms, marks, page, listName }: {
  rooms: { id: string; code: string; name: string; rects: Rect[] }[];
  marks: PlanMark[]; page: string;
  /** 번호가 가리키는 앞 장의 이름 */
  listName: string;
}) {
  const placed = marks.filter((m): m is PlanMark & { spot: { x: number; y: number } } => m.spot !== null);
  const missing = marks.filter((m) => m.spot === null);
  const b = bounds(rooms.flatMap((r) => r.rects), placed.map((m) => m.spot))!;
  const turn = b.w > b.h;
  const W = turn ? LONG : SHORT;
  const H = turn ? SHORT : LONG;

  /* 방 밖 설비의 번호표가 잘리지 않게 가장자리를 번호표만큼 비운다 */
  const edge = R + 1;
  const perCol = Math.ceil(marks.length / COLS);
  const maxH = H - HEAD - perCol * ROW - FOOT - (missing.length > 0 ? ROW : 0);
  const k = Math.min((W - edge * 2) / Math.max(b.w, 1), (maxH - edge * 2) / Math.max(b.h, 1));
  const px = (x: number) => (x - b.x) * k + (W - b.w * k) / 2;
  const py = (y: number) => (y - b.y) * k + edge;
  const h = b.h * k + edge * 2;

  const labels = rooms.flatMap((r) => {
    const m = mainRect(r.rects);
    if (!m) return [];
    const w = m.w * k, one = `${r.code} ${r.name}`;
    const lines = em(one) * 2.8 <= w * 0.92 ? [one] : [r.code, r.name];
    const size = Math.max(1.7, Math.min(2.8, ...lines.map((l) => (w * 0.92) / em(l))));
    const tw = Math.max(...lines.map(em)) * size;
    const cx = px(m.x) + w / 2, top = py(m.y) + 0.8;
    return [{ id: r.id, lines, size, cx, top, box: { x: cx - tw / 2, y: top, w: tw, h: lines.length * size * 1.15 } }];
  });
  const at = placed.map((m) => ({ x: px(m.spot.x), y: py(m.spot.y) }));
  const badges = spreadBadges(at, R, { w: W, h }, labels.map((l) => l.box));

  const body = (
    <>
      <header className="flex items-end justify-between border-b-2 border-black pb-1" style={{ height: `${HEAD - 4}mm`, marginBottom: '4mm' }}>
        <div>
          <h1 className="text-[18px] font-bold">설비 배치도</h1>
          <p className="text-[11px]">
            번호는 {listName}의 번호입니다.{marks.some((m) => m.off) && ' 점선은 검교정 대상이 아닌 장비입니다.'}
          </p>
        </div>
        <span className="tnum text-[11px]">{page}</span>
      </header>
      <svg viewBox={`0 0 ${W} ${h}`} style={{ display: 'block', width: `${W}mm`, height: `${h}mm` }}
           role="img" aria-label="설비 배치도">
        {rooms.map((r) => r.rects.map((c, i) => (
          <rect key={`${r.id}-${i}`} x={px(c.x)} y={py(c.y)} width={c.w * k} height={c.h * k}
                fill="#fff" stroke="#555" strokeWidth={0.3} />
        )))}
        {labels.map((l) => (
          <text key={l.id} textAnchor="middle" fontSize={l.size} fontWeight={600} fill="#333">
            {l.lines.map((t, i) => (
              <tspan key={i} x={l.cx} y={l.top + l.size * (0.9 + i * 1.15)}>{t}</tspan>
            ))}
          </text>
        ))}
        {/* 비켜 세운 번호표는 제자리 점과 선으로 잇는다 */}
        {badges.map((p, i) => Math.hypot(p.x - at[i].x, p.y - at[i].y) > 0.5 && (
          <g key={placed[i].no}>
            <line x1={at[i].x} y1={at[i].y} x2={p.x} y2={p.y} stroke="#000" strokeWidth={0.25} />
            <circle cx={at[i].x} cy={at[i].y} r={0.6} fill="#000" />
          </g>
        ))}
        {badges.map((p, i) => (
          <g key={placed[i].no}>
            <circle cx={p.x} cy={p.y} r={R} fill="#fff" stroke="#000" strokeWidth={0.45}
                    strokeDasharray={placed[i].off ? '0.9 0.7' : undefined} />
            <text x={p.x} y={p.y + 1.2} textAnchor="middle" fontSize={3.4} fontWeight={700} fill="#000">
              {placed[i].no}
            </text>
          </g>
        ))}
      </svg>
      <ol style={{
        display: 'grid', gridAutoFlow: 'column', marginTop: '3mm', columnGap: '3mm',
        gridTemplateColumns: `repeat(${COLS}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${perCol}, ${ROW}mm)`,
      }}>
        {marks.map((m) => (
          <li key={m.no} className="flex items-center gap-1 overflow-hidden whitespace-nowrap text-[10px]">
            <b className="tnum inline-block w-[5mm] text-right">{m.no}</b>
            <span className="font-mono font-bold">{m.code}</span>
            <span className="overflow-hidden text-ellipsis">{m.name}</span>
          </li>
        ))}
      </ol>
      {missing.length > 0 && (
        <p className="mt-1 text-[10px]">
          배치도에 자리가 없는 장비 {missing.length}대: {missing.map((m) => m.no).join(', ')}번
        </p>
      )}
    </>
  );

  return (
    <div className="sheet text-black">
      <div style={{ position: 'relative', width: `${turn ? H : W}mm`, height: `${turn ? W : H}mm`, overflow: 'hidden' }}>
        <div style={{
          position: 'absolute', left: 0, top: 0, width: `${W}mm`, height: `${H}mm`,
          ...(turn ? { transformOrigin: '0 0', transform: `translateY(${W}mm) rotate(-90deg)` } : {}),
        }}>
          {body}
        </div>
      </div>
    </div>
  );
}
