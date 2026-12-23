'use client';

import { useState } from 'react';
import { niceMax, shortWon, type MonthPoint } from '@/lib/month-flow';

/* ---------------------------------------------------------------------------
   달별 흐름 - 작은 그래프 셋 (사용자 2026-12-23 · UI 디자인 감사 24)

   단위가 다른 것을 한 그림에 두 축으로 겹치지 않는다. 개수 · 돈 · 비율을 나눠 그리고,
   달을 짚으면 셋이 함께 그 달의 값을 말한다. 뜨는 쪽지 대신 제목 아래 줄이 바뀌므로
   패드에서 눌러도 손가락에 가리지 않는다. 짚지 않았을 때는 이번 달이다.
--------------------------------------------------------------------------- */
type Key = 'produced' | 'shipped' | 'revenue' | 'spend';
interface Series { key: Key; name: string }

const count = (v: number) => v.toLocaleString('ko-KR');

export default function MonthCharts({ data }: { data: MonthPoint[] }) {
  const last = data.length - 1;
  const [at, setAt] = useState<number | null>(null);
  const i = Math.min(at ?? last, last);
  const shared = { data, i, pick: setAt };
  return (
    <div className="dhr-flow"><div className="dhr-flow-grid">
      <Bars {...shared} title="생산 · 출고" unit="개" tick={count}
            value={(v) => `${count(v)}개`}
            series={[{ key: 'produced', name: '생산' }, { key: 'shipped', name: '출고' }]} />
      <Bars {...shared} title="출고 금액 · 자재 입고" unit="원" tick={shortWon}
            value={(v) => `${count(Math.round(v))}원`}
            series={[{ key: 'revenue', name: '출고 금액' }, { key: 'spend', name: '자재 입고' }]} />
      <Rate {...shared} />
    </div></div>
  );
}

interface Shared { data: MonthPoint[]; i: number; pick: (i: number | null) => void }

function Bars({ data, i, pick, title, unit, tick, value, series }: Shared & {
  title: string; unit: string; tick: (v: number) => string; value: (v: number) => string; series: Series[];
}) {
  const max = niceMax(Math.max(...data.flatMap((d) => series.map((s) => d[s.key]))));
  return (
    <Frame title={title} unit={unit} data={data} i={i} pick={pick} max={max} tick={tick}
           read={series.map((s, n) => ({ name: s.name, text: value(data[i][s.key]), tone: n + 1 }))}>
      {data.map((d, n) => (
        <div key={d.month} className="dhr-flow-col" data-on={n === i || undefined}>
          {series.map((s, k) => (
            <span key={s.key} className={`dhr-flow-bar dhr-flow-${k + 1}`}
                  style={{ height: `${(d[s.key] / max) * 100}%` }} data-some={d[s.key] > 0 || undefined} />
          ))}
        </div>
      ))}
    </Frame>
  );
}

function Rate({ data, i, pick }: Shared) {
  const max = niceMax(Math.max(...data.map((d) => d.scrapPct ?? 0)));
  const x = (n: number) => ((n + 0.5) / data.length) * 100;
  const y = (v: number) => 100 - (v / max) * 100;
  /* 생산이 없던 달에서 줄을 끊는다. 이으면 없는 값을 지어낸 것이 된다 */
  let pen = false;
  const path = data.map((d, n) => {
    if (d.scrapPct === null) { pen = false; return ''; }
    const cmd = `${pen ? 'L' : 'M'}${x(n)} ${y(d.scrapPct)}`;
    pen = true;
    return cmd;
  }).join('');
  const v = data[i].scrapPct;
  return (
    <Frame title="불량률" unit="%" data={data} i={i} pick={pick} max={max} tick={(t) => String(t)}
           read={[{ name: '불량률', text: v === null ? '생산 없음' : `${v}%`, tone: 1 }]}>
      {data.map((d, n) => <div key={d.month} className="dhr-flow-col" data-on={n === i || undefined} />)}
      <svg className="dhr-flow-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        <path d={path} vectorEffect="non-scaling-stroke" />
      </svg>
      {data.map((d, n) => d.scrapPct !== null && (
        <span key={d.month} className="dhr-flow-dot" data-on={n === i || undefined}
              style={{ left: `${x(n)}%`, top: `${y(d.scrapPct)}%` }} />
      ))}
    </Frame>
  );
}

function Frame({ title, unit, data, i, pick, max, tick, read, children }: Shared & {
  title: string; unit: string; max: number; tick: (v: number) => string;
  read: { name: string; text: string; tone: number }[]; children: React.ReactNode;
}) {
  const last = data.length - 1;
  const d = data[i];
  /** 짚은 자리의 달 */
  const from = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    pick(Math.max(0, Math.min(last, Math.floor(((e.clientX - r.left) / r.width) * data.length))));
  };
  return (
    <figure className="dhr-flow-one">
      <figcaption>
        <span className="text-sm font-semibold text-ink">{title}</span>
        <span className="ml-1.5 text-xs text-faint">{unit}</span>
      </figcaption>
      <p className="dhr-flow-read" aria-live="polite">
        <span className="text-muted">{d.month}{i === last && ' 오늘까지'}</span>
        {read.map((r) => (
          <span key={r.name} className="whitespace-nowrap">
            <i className={`dhr-flow-key dhr-flow-${r.tone}`} aria-hidden />
            <span className="text-muted">{r.name}</span> <b className="tnum text-ink">{r.text}</b>
          </span>
        ))}
      </p>
      <div className="dhr-flow-body">
        <div className="dhr-flow-ticks tnum" aria-hidden>
          {[max, max / 2, 0].map((t) => <span key={t}>{tick(t)}</span>)}
        </div>
        <div className="dhr-flow-plot" tabIndex={0} role="group"
             aria-label={`${title} 달별 그래프. 왼쪽 · 오른쪽 화살표로 달을 옮깁니다`}
             onPointerMove={from} onPointerDown={from}
             onPointerLeave={(e) => { if (e.pointerType === 'mouse') pick(null); }}
             onBlur={() => pick(null)}
             onKeyDown={(e) => {
               const go = e.key === 'ArrowLeft' ? i - 1 : e.key === 'ArrowRight' ? i + 1 : null;
               if (go === null) return;
               e.preventDefault();
               pick(Math.max(0, Math.min(last, go)));
             }}>
          {children}
        </div>
        <div className="dhr-flow-months tnum" aria-hidden>
          {data.map((m, n) => (
            <span key={m.month} data-on={n === i || undefined}>
              {/* 달이 많으면 숫자만 적는다 - «월» 까지 붙이면 옆 달과 겹친다 */}
              {Number(m.month.slice(5))}{(data.length <= 8 || n === 0 || n === i) && '월'}
            </span>
          ))}
        </div>
      </div>
    </figure>
  );
}
