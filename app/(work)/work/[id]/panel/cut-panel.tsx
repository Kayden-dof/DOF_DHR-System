'use client';

import { useEffect, useState, useId } from 'react';
import { useActionState } from '@/components/keep-form';
import type { FormState } from '@/lib/forms';
import { num } from '@/lib/fmt';
import { findModel } from '@/lib/model-find';
import { Msg } from '@/components/ui';
import { todayKST } from '@/lib/kst';
import { cutAtField } from '../../actions';
import { type FinOpt, type PlOpt, type SampleTier } from './shared';
import { InfoLine } from '@/components/info-tip';

/* ---------------------------------------------------------------------------
   재단 결과 (현장)

   여기가 배치가 갈라지는 자리다. 재단 전에는 배치 하나가 통째로 흐르고, 재단
   뒤에는 형명별 제품 로트가 각각 흐른다 (§3 ①). 그 갈라짐을 만드는 사람이
   잘라 낸 작업자이므로, 세어 본 수를 그 자리에서 적는다.

   ── 화면이 답해 주는 것 ───────────────────────────────────────────────────
   · 고를 형명은 이 배치의 두께 구간 것뿐이다 - 두께는 원재료가 정한다 (§3 ③)
   · 샘플을 몇 개 빼야 하는지는 제품표준서에 적힌 값을 그대로 보여 준다
   · 출하 가능 수량이 몇 개가 되는지 적는 동안 계속 보인다
   · 이미 부여한 제조번호와 그 수량이 위에 쌓인다

   샘플 수를 시스템이 정하지 않는다. 검사 기준이 정하고 제품표준서에 옮겨 적힌
   값을 읽어 올 뿐이다. 등록된 값이 없으면 아무것도 안내하지 않는다 (§1).
--------------------------------------------------------------------------- */
export function CutPanel({
  woId, finished, lots, sampleTiers, sampleBasis, band, splitOp, cutDate,
}: {
  woId: string; finished: FinOpt[]; lots: PlOpt[];
  sampleTiers: SampleTier[]; sampleBasis: string | null; band: string | null;
  splitOp: string | null;
  /** 지금 열려 있는 일차의 작업일. 제조일 기본값이 된다 */
  cutDate: string;
}) {
  /* 라벨과 입력을 잇는다 (4차 감사 G2). 같은 부품이 여러 번 그려져도 겹치지 않는다 */
  const uid = useId();

  const [state, action, pending] = useActionState<FormState, FormData>(cutAtField, {});
  const [item, setItem] = useState('');
  const [produced, setProduced] = useState('');
  const [sample, setSample] = useState('');
  /*
   * 형명 · UDI 를 넣으면 그 형명을 고른다 (사용자 2026-11-25 «형명은 입력하면 자동으로 배치되게 해줘. 재단할때»).
   * 형명 코드(PD10182025), UDI-DI(08809911220697), 라벨 바코드를 읽은 GS1 글((01)08809911220697…) 모두 받는다.
   * 넣는 동안 아래 형명 칸을 좁혀 보이고, 하나로 맞으면 바로 고른다.
   */
  const [find, setFind] = useState('');
  const key = find.replace(/\s/g, '').toUpperCase();
  /* GS1 글 · UDI-DI · 형명 코드 셈은 재단 관리 화면 · 수주 등록 폼과 한 벌 (lib/model-find.ts) */
  const exact = findModel(find, finished);
  const shownModels = key && !exact
    ? finished.filter((f) => f.code.toUpperCase().includes(key) || (f.udi ?? '').includes(key))
    : finished;
  useEffect(() => { if (exact) setItem(exact.id); }, [exact]);

  /* -------------------------------------------------------------------------
     제출이 끝나면 칸을 비운다 (4차 감사 E3)

     제어 입력이라 폼 자동 초기화가 듣지 않고, 부모가 계속 마운트되어 있어
     값이 그대로 남았다. 형명만 바꾸고 다시 누르면 **앞 형명의 수량이 두 번째
     제품 로트에 들어간다.**

     qty_produced 는 0052 가 UPDATE 를 거부하므로 사후 정정이 불가능하고,
     그 숫자가 라벨요청서와 편철 표지에 찍힌다.
  ------------------------------------------------------------------------- */
  useEffect(() => {
    if (state.ok) { setItem(''); setProduced(''); setSample(''); setFind(''); }
  }, [state]);
  /* 사람이 직접 시료 수를 고쳤는가. 고쳤으면 그 값을 덮어쓰지 않는다 */
  const [touched, setTouched] = useState(false);

  const made = lots.reduce((a, l) => a + (l.qty_produced ?? 0), 0);
  const picked = finished.find((f) => f.id === item);

  /*
   * 생산 수량이 드는 구간을 찾는다. DB 의 required_sample() 과 같은 규칙이다 -
   * 겹치는 구간이 있어도 시작값이 큰 쪽이 이겨 답이 하나로 정해진다.
   * 여기 값은 안내와 미리 채우기에만 쓰고, 기록되는 건 사람이 적은 값이다.
   */
  const n = Number(produced || 0);
  const needTier = n > 0
    ? [...sampleTiers]
        .sort((a, b) => b.min_qty - a.min_qty)
        .find((t) => n >= t.min_qty && (t.max_qty === null || n <= t.max_qty)) ?? null
    : null;
  const need = needTier?.sample_qty ?? null;

  // 사람이 손대기 전까지는 구간이 정한 수를 따라간다
  const shown = touched ? sample : (need === null ? '' : String(need));
  const avail = Math.max(0, n - Number(shown || 0));

  return (
    <div className="border-t border-line bg-canvas py-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-base font-semibold text-ink">{splitOp ?? '제조번호 부여'} 결과</h3>
        <p className="text-xs leading-relaxed text-muted">
          형명별로 몇 장이 나왔는지 적으면 제조번호가 붙습니다.
          {band && <> 이 배치의 두께 구간은 <b className="text-ink">{band}</b> 입니다.</>}
        </p>
      </div>

      {/* 이미 부여한 것부터 보여 준다. 같은 형명을 두 번 적지 않게 한다 */}
      {lots.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {lots.map((l) => (
            <li key={l.id}
                className="flex flex-wrap items-baseline gap-x-3 rounded-md border border-line bg-surface px-3 py-2">
              <span className="font-mono text-base font-semibold text-ink">{l.lot_no}</span>
              <span className="text-sm text-body">{l.item_code}</span>
              <span className="ml-auto text-sm text-muted">
                생산 <b className="tnum text-ink">{l.qty_produced ?? 0}</b>
                {(l.qty_sample ?? 0) > 0 && <> · 샘플 <b className="tnum text-ink">{num(l.qty_sample)}</b></>}
              </span>
            </li>
          ))}
          <li className="px-3 pt-1 text-sm text-muted">
            지금까지 <b className="tnum text-ink">{made}</b>개를 재단했습니다.
          </li>
        </ul>
      )}

      {finished.length === 0 ? (
        <p className="mt-3 rounded-md bg-warn-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
          이 두께 구간({band ?? '미기재'})에 해당하는 형명이 없습니다.
          관리자 화면에서 형명을 확인하십시오.
        </p>
      ) : (
        <form action={action} className="mt-3 space-y-3">
          <input type="hidden" name="work_order_id" value={woId} />
          <input type="hidden" name="item_id" value={item} />

          <div>
            <label className="label" htmlFor={`${uid}-find`}>형명 · UDI</label>
            <input id={`${uid}-find`} value={find} onChange={(e) => setFind(e.target.value)}
                   placeholder="형명(PD10182025)이나 UDI를 넣거나 라벨 바코드를 읽으십시오"
                   autoComplete="off" className="input font-mono text-base" />
            {key && !exact && shownModels.length === 0 && (
              <p className="mt-1.5 text-sm text-danger">
                이 제품의 형명이 아닙니다. 표준코드 등록대장에 있는 형명 · UDI 인지 확인하십시오.
              </p>
            )}
            {exact && (
              <p className="mt-1.5 text-sm text-ok">
                <b className="font-mono">{exact.code}</b> {exact.name}
                {exact.udi && <> · UDI <span className="font-mono">{exact.udi}</span></>} 를 골랐습니다.
              </p>
            )}
          </div>

          <div>
            <span className="label">형명</span>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {shownModels.map((f) => {
                const already = lots.some((l) => l.item_code === f.code);
                return (
                  <button key={f.id} type="button" onClick={() => setItem(f.id)}
                          data-on={item === f.id} className="tile">
                    <span className="font-mono text-base font-semibold">{f.code}</span>
                    <span className="text-xs text-muted">
                      {f.name}{already && ' · 이미 부여함'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 연구용 샘플 (형명 없음) - 허가 형명 밖 크기를 이 로트 하나에 적는다 (0197) */}
          {picked?.research && (
            <div>
              <label className="label" htmlFor={`${uid}-size_note`}>크기 · 개수 메모</label>
              <input id={`${uid}-size_note`} name="size_note" required autoComplete="off"
                     placeholder="예: 3x3 2개, 4x6 1개" className="input text-base" />
              <InfoLine className="mt-1" touch>
                형명이 없는 크기를 이 로트 하나에 적습니다. 허가 형명과 같은 크기는 그 형명으로 적으십시오.
              </InfoLine>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label" htmlFor={`${uid}-qty_produced`}>생산 수량</label>
              <input id={`${uid}-qty_produced`} name="qty_produced" type="number" min={1} required inputMode="numeric"
                     value={produced} onChange={(e) => setProduced(e.target.value)}
                     className="input tnum text-lg" />
            </div>
            <div>
              <label className="label" htmlFor={`${uid}-qty_sample`}>샘플 수량</label>
              <input id={`${uid}-qty_sample`} name="qty_sample" type="number" min={0} inputMode="numeric"
                     value={shown}
                     onChange={(e) => { setTouched(true); setSample(e.target.value); }}
                     className="input tnum text-lg" />
            </div>
            <div>
              <label className="label">제조일</label>
              {/*
                * **오늘이 아니라 이 일차의 작업일이다** (사용자 지시 2026-09-11).
                *
                * 제조일과 유효기한은 붙고 나면 고칠 수 없고 (0052 · §2.1),
                * 제조번호도 이 날짜로 채번된다 (§4.10). 그런데 기본값이 오늘
                * 이었다 - 어제 재단한 것을 오늘 적으면 틀린 날짜가 그대로 굳고
                * 되돌릴 자리가 없다.
                *
                * 화면은 그 날짜를 이미 알고 있었다. 고른 일차의 작업일이
                * 그것이고, 같은 값으로 위쪽 경고문도 그린다. 알고 있는 것을
                * 기본값으로 쓴다.
                *
                * 날짜는 글자로 다룬다. toISOString() 은 UTC 라 아침 9시 이전
                * 재단이 전날로 들어간다 (§10 · 2차 검수 결함 8).
                */}
              <input aria-label="제조일" name="manufactured_on" type="date"
                     defaultValue={cutDate}
                     className="input tnum" />
              {cutDate !== todayKST() && (
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  재단 기록의 작업일로 채웠습니다. 오늘은 <span className="tnum">{todayKST()}</span>
                  입니다.
                </p>
              )}
            </div>
          </div>

          {/*
            * 뽑아야 할 시료 수는 검사기준서의 구간표가 정한다. 여기서는 지금 적은
            * 생산 수량이 드는 구간을 찾아 그 수와 근거를 그대로 읽어 준다.
            * 드는 구간이 없으면 아무것도 적지 않는다 - 잘못된 수를 안내하는 것보다
            * 안내하지 않는 편이 낫다 (§1).
            */}
          {need !== null ? (
            <p className="text-sm leading-relaxed text-muted">
              생산 <b className="tnum text-ink">{num(produced)}</b>개는{' '}
              <b className="tnum text-ink">{needTier!.min_qty}~{needTier!.max_qty ?? ''}</b> 구간이라
              시료 <b className="tnum text-ink">{need}</b>개를 출력합니다.
              {sampleBasis && <span className="text-faint"> ({sampleBasis})</span>}
              {touched && Number(sample || 0) !== need && (
                <b className="text-warn"> 지금 적은 값은 {num(sample || 0)}개입니다.</b>
              )}
            </p>
          ) : sampleTiers.length > 0 && Number(produced || 0) > 0 ? (
            <p className="text-sm leading-relaxed text-muted">
              생산 {num(produced)}개가 드는 시료 구간이 등록되어 있지 않습니다.
              시료 수는 검사기준서를 보고 입력하십시오.
            </p>
          ) : null}

          <p className="text-sm leading-relaxed text-muted">
            {picked && <><b className="font-mono text-ink">{picked.code}</b> · </>}
            출하 가능 수량은 <b className="tnum text-ink">{avail}</b>개가 됩니다.
            샘플은 생산 수량에서 빠지며 회수되어도 복귀하지 않습니다.
            유효기한은 지금 시점의 사용기간으로 고정됩니다.
          </p>

          <Msg state={state} />
          <button type="submit" disabled={pending || !item} className="btn-primary w-full sm:w-auto">
            {pending ? '부여하는 중' : '제조번호 부여'}
          </button>
        </form>
      )}
    </div>
  );
}
