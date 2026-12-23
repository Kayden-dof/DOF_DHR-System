'use client';

import { OfflineBanner } from './save-guard';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type { EquipOpt } from './br-sheet';
import { nowLocalKST } from '@/lib/kst';
import { CloseDayCard, plusDays } from './panel/close-day-card';
import { OpTile } from './panel/op-tile';
import { OperationCard } from './panel/operation-card';
import { PrepCard } from './panel/prep-card';
import { type FinOpt, type Flag, type LotOpt, type Op, type PersonOpt, type PlOpt, type Rec, type SampleTier, type Skip } from './panel/shared';

/* 화면 부품은 panel/ 아래 파일마다 하나 (2026-12-07 개선 6 · 2,680줄을 나눔, 동작은 그대로). 타입은 page.tsx 가 여기서 읽는다 */
export type { Op, LabelItem, LabelPrint, Rec, LotOpt, PersonOpt, PlOpt, FinOpt, Flag, Skip, SampleTier } from './panel/shared';

/* ---------------------------------------------------------------------------
   현장 공정 기록

   키보드를 쓰지 않는다. 일차와 공정은 타일로 고르고, 수량은 숫자 패드로 넣고,
   사유는 미리 정한 문구에서 고른다. 되돌릴 수 없는 조작 앞에는 확인을 둔다.
--------------------------------------------------------------------------- */
export default function WorkPanel({
  woId, batchNo, sheets, splitOp, loadUnit, expiryWarnDays,
  ops, records, lots, people, productLots, meId, lockedDays,
  cutOpId, finished, sampleTiers, sampleBasis, band, today, allEquipment = [], skips = [], flags = [],
  canManage = false, woDone = false, view = false,
}: {
  /** 보기 전용 - 적는 자리를 내지 않고, 누구 것이든 적은 기록을 읽기만 한다 (사용자 2026-12-17) */
  view?: boolean;
  /** 생산관리자 · 시스템관리자인가 - 모든 공정을 마치면 배치 종료로 가는 길을 보인다 */
  canManage?: boolean;
  /** 배치가 이미 종료되었는가 */
  woDone?: boolean;
  /** 확인해 볼 항목 - 공정 마감 전에 그 공정 것을 보인다 (사용자 2026-11-20) */
  flags?: Flag[];
  /** 대장의 쓰는 설비 전부. 기록서 기기번호 칸의 «전체 설비 보기» 가 읽는다 */
  allEquipment?: EquipOpt[];
  /** 재단 이후 공정을 건너뛴 제품 로트 (0149) */
  skips?: Skip[];
  woId: string; batchNo: string; sheets: number;
  /** 갈림 공정 이름. 갈림이 없는 품목이면 null (0101) */
  splitOp: string | null;
  /** 장입 수량의 단위. 비면 숫자만 보여 준다 */
  loadUnit: string | null;
  /** 유효기한이 이 날 수 안으로 들어오면 눈에 띄게 적는다. 설정에서 온다 (§2.0) */
  expiryWarnDays: number;
  ops: Op[]; records: Rec[]; lots: LotOpt[]; people: PersonOpt[];
  productLots: PlOpt[]; meId: string; lockedDays: number[];
  /** 재단 공정. 이 공정 카드에서 형명별 수량을 적는다 */
  cutOpId: string | null;
  finished: FinOpt[];
  sampleTiers: SampleTier[];
  sampleBasis: string | null;
  band: string | null;
  /** 오늘 (한국 날짜). 고른 일차가 오늘이 아니면 알린다 */
  today: string;
}) {
  const myRecords = useMemo(() => records.filter((r) => r.worker_id === meId), [records, meId]);

  /*
   * 일차는 배치 전체가 공유하는 번호다 (§11 "지시서별 실작업일 순번").
   * 내 기록만 보고 세면, 남이 2일차까지 해 둔 배치에 오늘 합류한 사람 화면에
   * 1일차가 떠 버린다. 그대로 기록하면 제조기록서에 잘못된 일차가 찍히고,
   * 인쇄하고 나면 고칠 방법이 없다 (S04).
   *
   * 그래서 일차 목록은 배치의 모든 기록에서 뽑는다. 어느 일차에 내 기록이
   * 있는지는 따로 표시한다.
   */
  const days = useMemo(() => {
    const s = [...new Set(records.map((r) => r.day_no))].sort((a, b) => a - b);
    /*
     * 여러 날 공정이 지나간 날도 일차다 (0147 · 사용자 2026-11-20 «4일차까지 한 제조기록서에서
     * 쓰게 되면 이부분도 반영»). 11-05 에 시작해 11-07 에 끝난 세척이 4일차로 가면 3일차(11-06)에는
     * 따로 적힌 기록이 없다 - 그래도 카드를 세운다.
     */
    const out: number[] = [];
    for (let d = s[0] ?? 1; d <= (s.at(-1) ?? 0); d++) out.push(d);
    return out;
  }, [records]);
  const lastDay = days.at(-1) ?? 0;
  /*
   * 일차 건너뛰기 (사용자 2026-11-20 «일차 건너뛰기 버튼도 만들어줘»). 누를 때마다 새 일차를
   * 하루씩 뒤에 연다. 그 일차에 기록을 남기기 전까지는 화면에만 있다 - 기록이 생기면 그 사이
   * 일차는 위 days 가 «이어진 공정» 으로 세운다.
   */
  const [skip, setSkip] = useState(0);
  useEffect(() => { setSkip(0); }, [lastDay]);
  const nextDay = lastDay + 1 + skip;
  const skippedDays = Array.from({ length: skip }, (_, i) => lastDay + 1 + i);

  const myDays = useMemo(
    () => new Set(myRecords.map((r) => r.day_no)), [myRecords]);

  const [day, setDay] = useState(
    // 내가 마지막으로 손댄 일차를 연다. 없으면 배치의 마지막 일차.
    [...myDays].sort((a, b) => a - b).at(-1) ?? days.at(-1) ?? 1);
  const [opId, setOpId] = useState<string | null>(null);
  /* 폰에서 옆으로 굴리는 일차 줄 - 고른 일차 타일이 보이게 옮긴다 (아래 일차 칸) */
  const dayStrip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = dayStrip.current;
    const on = strip?.querySelector<HTMLElement>('[data-on="true"]');
    if (!strip || !on || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollTo({ left: strip.scrollLeft + on.getBoundingClientRect().left - strip.getBoundingClientRect().left - 8 });
  }, [day]);
  /* 공정 마감 뒤 다음 공정으로 넘어왔는가 - 그때만 그 카드로 화면을 옮긴다 */
  const [advanced, setAdvanced] = useState(false);
  /*
   * 폰에서 공정 타일을 누르면 그 카드로 화면을 옮긴다 (사용자 2026-12-17 «앱화면 최적화»).
   * 폰은 카드가 공정 타일 열두 개 아래에 붙어, 눌러도 아무 일이 없는 것처럼 보였다.
   * 패드도 옮긴다 - 패드에서도 카드가 화면 아래에 열려 «눌러도 아무 일 없다» 처럼 보였다.
   */
  const [tapped, setTapped] = useState(false);
  const pickOp = (id: string | null) => {
    setAdvanced(false);
    setTapped(id !== null);
    setOpId(id);
  };
  const [showEarlier, setShowEarlier] = useState(false);

  /*
   * 일차마다 그 날짜. 한 일차에 여러 날이 섞이면 가장 이른 날을 쓴다 -
   * 제조기록서 머리가 그렇게 찍기 때문이다 (lib/print-payload).
   */
  const dayDate = new Map<number, string>();
  for (const r of records) {
    const cur = dayDate.get(r.day_no);
    if (!cur || r.work_date < cur) dayDate.set(r.day_no, r.work_date);
  }
  /* 기록이 없는 일차(여러 날 공정이 지나간 날)의 날짜: 앞 일차의 날짜에서 그만큼 뒤 (0147) */
  const gapDate = (n: number) => {
    for (let p = n - 1; p >= 1; p--) {
      const d = dayDate.get(p);
      if (d) return plusDays(d, n - p);
    }
    return '';
  };
  /*
   * 기록이 없는 일차(건너뛴 날)에 이어진 공정 (사용자 2026-11-20 «건너뛴날 어떤 작업이 이어진
   * 공정인지 나오게»). 그 날보다 앞서 시작해 그 날 이후에 끝났거나 아직 진행 중인 공정이다.
   */
  const kstDay = (t: Date | string | null) => (t ? nowLocalKST(t).slice(0, 10) : today);
  const runningOn = (g: string) => g ? [...new Set(records
    .filter((r) => r.started_at && kstDay(r.started_at) < g && (!r.ended_at || kstDay(r.ended_at) >= g))
    .map((r) => ops.find((o) => o.id === r.operation_id)?.name ?? ''))].filter(Boolean) : [];
  const gapLabel = (n: number) => {
    const names = runningOn(dayDate.get(n) ?? gapDate(n));
    return names.length ? `${names.join(' · ')} 이어짐` : '건너뜀';
  };
  const isGap = (n: number) => !records.some((r) => r.day_no === n);
  /*
   * 기록 없이 이어진 일차가 셋 이상이면 한 타일로 접는다 (디자인 감사 17 · 2026-12-23). 3 ~ 29일차가 비면
   * 빈 타일 스물일곱이 늘어서 30일차까지 한참을 밀어야 했다. 누르면 펼치고, 고른 일차가 그 안이면 펼쳐 둔다.
   */
  const [openGaps, setOpenGaps] = useState<number[]>([]);
  const strip: ({ day: number } | { from: number; to: number })[] = [];
  for (const n of [...days, ...skippedDays]) {
    const last = strip.at(-1);
    if (!isGap(n)) strip.push({ day: n });
    else if (last && 'from' in last && last.to === n - 1) last.to = n;
    else strip.push({ from: n, to: n });
  }
  const tiles = strip.flatMap((x): typeof strip => {
    if ('day' in x) return [x];
    const inside = Array.from({ length: x.to - x.from + 1 }, (_, i) => ({ day: x.from + i }));
    return inside.length < 3 || openGaps.includes(x.from) || (day >= x.from && day <= x.to) ? inside : [x];
  });
  const gapRunLabel = (from: number, to: number) => {
    const names = [...new Set(Array.from({ length: to - from + 1 }, (_, i) => gapLabel(from + i)))];
    return names.length === 1 ? names[0] : `${names[0]} 외`;
  };

  /*
   * 오늘 것을 적는다면 어느 일차인가.
   *
   * 오늘 날짜로 이미 열린 일차가 있으면 그것이고, 없으면 새 일차다. 준비
   * 카드가 이 값으로 사람을 데려간다 - 카드는 "오늘 할 것" 을 적는데 화면이
   * 여는 일차는 내가 마지막으로 손댄 일차라, 둘이 어긋날 수 있다.
   */
  const dayToday = [...dayDate.entries()]
    .filter(([, d]) => d === today).map(([n]) => n).sort((a, b) => a - b)[0] ?? nextDay;

  /* 고른 일차가 오늘이 아닌가. 막지 않고 사실만 알린다 (§8.5) */
  const pickedDate = dayDate.get(day);
  const notToday = !!pickedDate && pickedDate !== today;

  /* 보기 전용이면 모두 닫힌 것으로 본다 - 시작 · 고치기 · 마감 자리를 내지 않는다 */
  const locked = view || lockedDays.includes(day);
  /* 보기 전용은 누구 기록이든 그 일차 것을 다 센다 (타일 상태 · 마감 수) */
  const dayRecords = (view ? records : myRecords).filter((r) => r.day_no === day);
  const op = ops.find((o) => o.id === opId) ?? null;
  const rec = op ? dayRecords.find((r) => r.operation_id === op.id && !r.ended_at)
                 ?? dayRecords.filter((r) => r.operation_id === op.id).at(-1) ?? null
                 : null;

  /* -------------------------------------------------------------------------
     재단 이후 공정은 제품 로트마다 따로 흐른다 (4차 감사 E2)

     전에는 operation_id 만 보고 상태를 정했다. 그래서 **첫 로트 포장을
     마감하면 타일이 초록 "마감" 이 되고**, 두 번째 형명을 시작하면 "재작업이나
     재세척일 때만 쓰십시오" 경고와 함께 틀린 회차가 안내됐다. 날이 바뀌면
     접힘 안으로 들어가 남은 로트가 오늘 할 일에서 사라졌다.

     DB 와 종이는 옳았다 (0055 가 로트를 포함해 센다). 틀린 것은 화면 안내다.
  ------------------------------------------------------------------------- */
  const lotsDone = (o: Op) => {
    const mine = dayRecords.filter((r) => r.operation_id === o.id);
    const all = records.filter((r) => r.operation_id === o.id);
    /* 건너뛴 로트(0149)도 끝난 로트로 센다 - 그 공정을 거치지 않는다 */
    const skipped = new Set(skips.filter((s) => s.operation_id === o.id).map((s) => s.product_lot_id));
    const done = new Set([...all.filter((r) => r.ended_at && r.product_lot_id)
      .map((r) => r.product_lot_id as string), ...skipped]);
    return { mine, done, total: productLots.length, skipped };
  };

  const stateOf = (o: Op) => {
    const rs = dayRecords.filter((r) => r.operation_id === o.id);
    if (rs.length === 0) return 'none';
    if (rs.some((r) => !r.ended_at)) return 'open';
    if (o.after_cutting) {
      /* 로트가 다 끝나야 마감이다. 하나만 끝난 것을 마감이라 하지 않는다 */
      const { done, total } = lotsDone(o);
      return total > 0 && done.size < total ? 'partial' : 'done';
    }
    return 'done';
  };

  /*
   * 기록지는 작업자별로 나온다. 그래서 내 기록만 내 화면에 뜬다.
   * 그런데 같은 배치를 두 사람이 나눠 하면 남이 이미 끝낸 공정이 내 화면에서는
   * 빈칸으로 보여 그대로 다시 하게 된다. 누가 언제 했는지는 판정이 아니라
   * 사실이므로 표시만 한다. 그 사람의 기록을 내가 고칠 수는 없다.
   */
  const othersOf = (o: Op) => {
    const rs = records.filter((r) => r.operation_id === o.id && r.worker_id !== meId);
    if (rs.length === 0) return null;
    const names = [...new Set(rs.map((r) => r.worker_name))].join(' · ');
    return { names, days: [...new Set(rs.map((r) => r.day_no))].sort((a, b) => a - b) };
  };

  /*
   * 한 배치에서 같은 공정을 두 번 하지 않는다. 그래서 다른 일차에 이미 마감된
   * 공정은 오늘 할 일 목록에서 빼고 아래로 내린다.
   *
   * 지우지는 않는다. 재세척처럼 회차를 다시 기록해야 하는 경우가 실제로 있고
   * (WS-05 pH 8 초과), 공정 순서를 강제하지 않는 것이 §10 이다. 접어 둘 뿐이라
   * 필요하면 한 번 눌러 펼치고 그 자리에서 다음 회차로 기록한다.
   */
  const closedElsewhere = (o: Op) => {
    /*
     * 재단 이후 공정은 로트가 다 끝나야 지난 것이다 (4차 감사 E2).
     * 하나만 끝났는데 접어 두면 남은 로트가 오늘 할 일에서 사라진다.
     */
    let allSkipped = false;
    if (o.after_cutting) {
      const { done, total, skipped } = lotsDone(o);
      if (total > 0 && done.size < total) return null;
      allSkipped = total > 0 && skipped.size > 0;
    }
    const rs = records.filter(
      (r) => r.operation_id === o.id && r.ended_at && r.day_no !== day);
    /* 로트를 모두 건너뛰었으면(0149) 기록이 없어도 지난 공정이다 */
    if (rs.length === 0 && !(allSkipped && !records.some((r) => r.operation_id === o.id))) return null;
    return {
      days: [...new Set(rs.map((r) => r.day_no))].sort((a, b) => a - b),
      names: [...new Set(rs.map((r) => r.worker_name))].join(' · '),
    };
  };

  const todo = ops.filter((o) => stateOf(o) !== 'none' || !closedElsewhere(o));
  const earlier = ops.filter((o) => stateOf(o) === 'none' && closedElsewhere(o));

  const mine = ops.filter((o) => stateOf(o) === 'done').length;

  /*
   * 공정 마감 뒤 다음 공정으로 (UI/UX 검수 2026-11-11).
   *
   * 전에는 마감해도 같은 공정 판이 그대로 있고 그 자리에 «다시 시작하면 2회차» 시작
   * 양식이 떴다. 다음 손이 재작업 시작 단추로 갔다. 이제 오늘 할 일에서 아직 안 끝난
   * 다음 공정을 고른 채로 둔다. 재단 이후 공정은 남은 제품 로트가 있으면 그 공정에 남는다.
   */
  const goNext = (cur: Op, endDay?: number) => {
    /*
     * 여러 날 공정은 마감이 끝나는 일차로 옮긴다 (0148). 화면도 그 일차로 간다 - 그대로 두면
     * 다음 공정(재단)이 시작한 일차에 들어간다 (사용자 2026-11-20 «재단은 11월 10일날»).
     */
    if (endDay && endDay !== day) setDay(endDay);
    if (cur.after_cutting) {
      const { done, total } = lotsDone(cur);
      if (total > 0 && done.size + 1 < total) return;
    }
    const at = todo.findIndex((o) => o.id === cur.id);
    const next = todo.slice(at + 1).find((o) => stateOf(o) !== 'done') ?? null;
    setAdvanced(true);
    setOpId(next?.id ?? null);
  };

  return (
    <div className="space-y-5">
      {/* 연결이 끊기면 맨 위에 알린다 - 적는 값이 저장되지 않는다 (사용자 2026-12-07 · 개선 2 · save-guard.tsx) */}
      <OfflineBanner />
      {/*
        * 준비 카드가 가리키는 곳으로 갈 수 있게 한다 (사용자 지적 2026-09-11).
        *
        * 카드는 "오늘 할 것" 을 적는데, 화면이 여는 일차는 **내가 마지막으로
        * 손댄 일차**다 (위 useState). 그 둘이 다르면 - 지난달 일차가 열린 채
        * 오늘 할 일을 읽게 된다 - 카드와 화면이 서로 다른 데를 가리킨다.
        *
        * 오늘 날짜인 일차가 있으면 그리로, 없으면 새 일차로 보낸다. 옮기기만
        * 하고 아무것도 적지 않는다.
        */}
      {!view && <PrepCard ops={ops} records={records} lots={lots}
                productLots={productLots} skips={skips} woId={woId}
                canManage={canManage} woDone={woDone}
                sheets={sheets} loadUnit={loadUnit}
                onGo={dayToday !== null && dayToday !== day
                  ? () => { setDay(dayToday); setOpId(null); }
                  : null}
                goLabel={dayToday !== null && dayToday !== day
                  ? `${dayToday}일차로 가기`
                  : null} />}

      {/* 일차 --------------------------------------------------------------- */}
      <section className="card py-5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-base font-semibold text-ink">일차</h2>
          <span className="text-sm text-muted">지시서별 실작업일 순번</span>
        </div>
        {/*
          * 폰에서는 일차 타일을 한 줄로 옆으로 굴린다 (사용자 2026-12-17 «앱화면 최적화»).
          * 30일차 배치면 타일이 열 줄 넘게 쌓여 공정 카드가 한참 아래로 밀렸다.
          * 고른 일차는 처음 열 때 보이는 자리로 옮긴다. 패드도 같다 (사용자 12-17 «패드에 최적화» -
          * 패드 세로에서 타일이 서너 줄 쌓여 공정이 한 화면 아래로 밀렸다).
          */}
        <div ref={dayStrip}
             className="mt-3.5 flex snap-x gap-2 overflow-x-auto pb-1 [&>*]:shrink-0 [&>*]:snap-start">
          {tiles.map((x) => {
            if ('from' in x) {
              return (
                <button key={`gap-${x.from}`} type="button" onClick={() => setOpenGaps((g) => [...g, x.from])}
                        aria-label={`${x.from} ~ ${x.to}일차 펼치기`} title={gapRunLabel(x.from, x.to)}
                        className="tile no-select w-[9rem] items-center gap-0.5 border-dashed px-2 text-center">
                  <span className="whitespace-nowrap text-lg font-semibold tnum text-muted">{x.from} ~ {x.to}일차</span>
                  <span className="max-w-full truncate text-xs text-faint">{gapRunLabel(x.from, x.to)}</span>
                  <span className="text-xs text-muted">눌러 펼치기</span>
                </button>
              );
            }
            const n = x.day;
            const skippedDay = skippedDays.includes(n);
            const mineHere = myRecords.filter((r) => r.day_no === n).length;
            return (
              <button key={n} onClick={() => { setDay(n); setOpId(null); }}
                      data-on={day === n}
                      className={`tile no-select w-[6.5rem] items-center gap-0.5 px-2 text-center ${skippedDay ? 'border-dashed' : ''}`}>
                <span className={`text-xl font-semibold tnum ${skippedDay ? 'text-muted' : ''}`}>{n}일차</span>
                {/*
                  * 그 일차가 언제였는지 붙인다 (4차 감사 E1).
                  *
                  * 전에는 날짜가 없었다. 화면이 여는 것은 "내가 마지막으로
                  * 손댄 일차" 인데, 어제 마감하지 않고 오늘 열면 어제 일차가
                  * 선택된 채 뜨고 그것이 어제라는 표시가 없었다. 그대로 적으면
                  * 종이에 앞선 날짜만 찍히고 오늘 작업이 시각만 남은 채 들어간다.
                  */}
                {/* 날짜가 «2026-11-» / «20» 으로 갈라지지 않게 (사용자 2026-11-20 «줄바꿈 저게 맞니») */}
                <span className="whitespace-nowrap text-xs tnum text-faint">{dayDate.get(n) ?? gapDate(n)}</span>
                {/* 기록이 없는 일차는 그 날 이어진 공정 이름 (사용자 2026-11-20 «어떤 작업이 이어진 공정인지») */}
                <span title={isGap(n) ? gapLabel(n) : undefined} className={`max-w-full truncate text-xs ${
                  lockedDays.includes(n) ? 'text-ok' : mineHere > 0 ? 'text-muted' : 'text-faint'
                }`}>
                  {lockedDays.includes(n)
                    ? '내 기록 마감'
                    : mineHere > 0
                      ? `내 기록 ${mineHere}건`
                      : isGap(n) ? gapLabel(n) : '다른 작업자'}
                </span>
              </button>
            );
          })}
          {/* 건너뛴 일차(skippedDays)도 위 줄에 함께 선다 - 새 일차에 기록을 남기면 그대로 선다 */}
          {!view && !days.includes(nextDay) && (
            <button onClick={() => { setDay(nextDay); setOpId(null); }}
                    data-on={day === nextDay}
                    className="tile no-select w-[6.5rem] items-center gap-0.5 border-dashed text-center">
              <span className="text-xl font-semibold tnum">{nextDay}일차</span>
              {skip > 0 && <span className="whitespace-nowrap text-xs tnum text-faint">{gapDate(nextDay)}</span>}
              <span className="text-xs text-muted">새로 시작</span>
            </button>
          )}
          {/* 일차 건너뛰기 - 누를 때마다 새 일차가 하루씩 뒤로 간다 (사용자 2026-11-20) */}
          {!view && <button type="button" onClick={() => { setSkip((s) => s + 1); setDay(nextDay + 1); setOpId(null); }}
                  className="tile no-select w-[6.5rem] items-center justify-center gap-0.5 border-dashed px-2 text-center">
            <span className="text-sm font-semibold">일차 건너뛰기</span>
            <span className="text-xs text-muted">하루 넘김</span>
          </button>}
          {skip > 0 && (
            <button type="button" onClick={() => { setSkip(0); setDay(lastDay + 1); setOpId(null); }}
                    className="btn-ghost self-center">건너뛰기 취소</button>
          )}
        </div>

        {/* 건너뛴 날을 고르면 그 날 이어진 공정을 알린다 */}
        {isGap(day) && day < nextDay && (dayDate.get(day) ?? gapDate(day)) && (
          <p className="mt-3 rounded-md bg-canvas px-3 py-2 text-sm leading-relaxed text-ink">
            <b>{day}일차</b>(<span className="tnum">{dayDate.get(day) ?? gapDate(day)}</span>)는{' '}
            {runningOn(dayDate.get(day) ?? gapDate(day)).length
              ? <><b>{runningOn(dayDate.get(day) ?? gapDate(day)).join(' · ')}</b> 공정이 이어진 날입니다.</>
              : '건너뛴 날입니다.'}{' '}
            따로 적을 기록이 없습니다.
          </p>
        )}
        {skip > 0 && (
          <p className="mt-3 text-sm leading-relaxed text-muted">
            <b className="text-ink">{nextDay}일차</b>에 공정을 시작하면 {lastDay + 1}
            {skip > 1 ? `~${nextDay - 1}` : ''}일차는 건너뛴 날로 남습니다.
          </p>
        )}

        {/*
          * 고른 일차가 오늘이 아니면 알린다 (4차 감사 E1).
          *
          * 막지 않는다. 차단은 다섯 개뿐이고 (§1) 어제 일차에 오늘 정정을
          * 붙이는 것은 정상 작업이다. 다만 **모르고 그러는 것**은 막아야 한다 -
          * 종이에는 그 일차의 가장 이른 날짜 하나만 찍히므로, 오늘 작업이
          * 어제 날짜의 종이에 시각만 남은 채 들어간다.
          *
          * 사실만 적는다. 판정 문구를 쓰지 않는다 (§8.5).
          */}
        {notToday && !locked && !view && (
          <p className="mt-3 rounded-md border border-warn/40 bg-warn-bg px-3 py-2
                        text-sm leading-relaxed text-ink">
            고른 <b>{day}일차</b>의 작업일은 <b className="tnum">{pickedDate}</b>이고
            오늘은 <b className="tnum">{today}</b>입니다.
            여기에 적으면 제조기록서에는 <b className="tnum">{pickedDate}</b>로 찍힙니다.
            {!days.includes(nextDay) && ' 오늘 것이면 새 일차를 여십시오.'}
          </p>
        )}

        {locked && !view && (
          <p className="mt-3 rounded-md border border-ok/30 bg-ok-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
            {/* 잠금은 인쇄가 아니라 마감 때 걸린다 (전수 감사 U-12) */}
            <b>{day}일차는 마감되어 고칠 수 없습니다.</b> 아직 기록서를 인쇄하지 않았다면 인쇄하십시오.
            누락된 것은 다음 일차에 정정 기록으로 남기십시오.
          </p>
        )}
      </section>

      {/* 공정 --------------------------------------------------------------- */}
      <section className="card py-5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-base font-semibold text-ink">{day}일차 공정</h2>
          <span className="text-sm text-muted">
            마감 <b className="tnum text-ink">{mine}</b> / {ops.length}
            {dayRecords.some((r) => !r.ended_at) && (
              <span className="ml-2 font-semibold text-warn">진행 중 {
                dayRecords.filter((r) => !r.ended_at).length
              }</span>
            )}
          </span>
        </div>

        <div className="mt-3.5 grid gap-2 sm:grid-cols-2">
          {todo.map((o) => (
            <OpTile key={o.id} o={o} state={stateOf(o)} others={othersOf(o)}
                    lots={o.after_cutting
                      ? { done: lotsDone(o).done.size, total: lotsDone(o).total }
                      : null}
                    selected={o.id === opId}
                    onPick={() => pickOp(o.id === opId ? null : o.id)} />
          ))}
        </div>

        {todo.length === 0 && (
          <p className="mt-3.5 rounded-md bg-surface-sub px-4 py-6 text-center text-sm text-muted">
            이 일차에 남은 공정이 없습니다.
          </p>
        )}

        {earlier.length > 0 && (
          <div className="mt-4 border-t border-line-soft pt-4">
            <button type="button" onClick={() => setShowEarlier((v) => !v)}
                    aria-expanded={showEarlier}
                    className="flex w-full items-center justify-between rounded-md px-1 py-2 text-left">
              <span className="text-sm font-semibold text-muted">
                앞 일차에 마감한 공정 <b className="tnum text-ink">{earlier.length}</b>
              </span>
              <span className="text-xs text-faint">
                {showEarlier ? '접기' : view ? '기록 보기' : '기록 보기 · 재작업은 펼치십시오'}
              </span>
            </button>

            {showEarlier && (
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {earlier.map((o) => (
                  <OpTile key={o.id} o={o} state="closed" others={closedElsewhere(o)}
                          selected={o.id === opId}
                          onPick={() => pickOp(o.id === opId ? null : o.id)} />
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 선택한 공정 --------------------------------------------------------- */}
      {/*
        * 회차는 배치 전체에서 센다. 일차와 작업자로 가리면, 어제 한 공정을
        * 오늘 다시 할 때 회차가 1 로 돌아간다 (2차 검수 결함 7).
        * 실제 값은 넣을 때 DB 가 정한다 (0055). 여기 값은 미리 보여 주는 것이다.
        */}
      {op && (
        <OperationCard
          key={op.id}
          allEquipment={allEquipment}
          onEnded={(d) => goNext(op, d)}
          scrollOnMount={advanced || tapped}
          doneLotIds={op.after_cutting ? [...lotsDone(op).done] : []}
          skips={skips.filter((s) => s.operation_id === op.id)}
          flags={flags.filter((f) => f.ref === op.code)}
          recordedLotIds={records.filter((r) => r.operation_id === op.id && r.product_lot_id)
            .map((r) => r.product_lot_id as string)}
          lotsLeft={op.after_cutting
            && lotsDone(op).total > 0 && lotsDone(op).done.size < lotsDone(op).total}
          /* 이 화면의 내 일차 기록(rec 쪽) 밖에서 마감한 기록 - 다른 일차 · 다른 사람 */
          view={view}
          /* 보기 전용이면 이 공정의 기록 전부(진행 중이던 것까지)를 보기 단추로 낸다 */
          pastRecs={records
            .filter((r) => r.operation_id === op.id && (view || (r.ended_at && !dayRecords.includes(r))))
            .sort((a, b) => b.day_no - a.day_no || b.attempt - a.attempt)}
          woId={woId} day={day} op={op} rec={view ? null : rec} lots={lots} people={people}
          productLots={productLots} locked={locked} sheets={sheets}
          splitOp={splitOp} loadUnit={loadUnit} expiryWarnDays={expiryWarnDays}
          cutDate={pickedDate ?? today}
          dayDate={pickedDate ?? null}
          suggestDate={day > lastDay + 1 ? gapDate(day) : null}
          /* 고치기에서 고를 일차: 지금 있는 일차와 그다음 하나. 마감한 내 일차는 뺀다 */
          dayChoices={[...days, nextDay].filter((n, i, a) => a.indexOf(n) === i
            && (n === day || !lockedDays.includes(n)))}
          onMoved={(n) => { if (n !== day) setDay(n); }}
          /*
           * 회차는 (공정, 제품 로트) 로 센다 (4차 감사 E2 · 0055 와 같은 기준).
           * 로트를 가리지 않고 세면 두 번째 형명을 시작할 때 2회차라고 안내한다.
           */
          attemptCount={op.after_cutting
            ? 0
            : records.filter((r) => r.operation_id === op.id).length}
          isCut={op.id === cutOpId} finished={finished}
          sampleTiers={sampleTiers} sampleBasis={sampleBasis} band={band}
        />
      )}

      {/* 일차 마감 ----------------------------------------------------------- */}
      {!view && !locked && dayRecords.length > 0 && (
        <CloseDayCard woId={woId} day={day} batchNo={batchNo} dayDate={dayDate.get(day) ?? ''}
                      openOps={dayRecords
                        .filter((r) => !r.ended_at)
                        .map((r) => {
                          const o = ops.find((x) => x.id === r.operation_id);
                          return (o?.name ?? '공정')
                            + (r.attempt > 1 ? ` ${r.attempt}회차` : '');
                        })} />
      )}

      {!view && locked && (
        <div className="flex justify-end">
          <Link href={`/print/day-record/${woId}/${day}/${meId}`}
                className="btn-ghost">
            {day}일차 기록서 다시 보기
          </Link>
        </div>
      )}
    </div>
  );
}
