'use client';

import { useEffect, useState, useId } from 'react';
import { useActionState } from '@/components/keep-form';
import type { FormState } from '@/lib/forms';
import { chem } from '@/lib/fmt';
import { Msg, Tag } from '@/components/ui';
import { todayKST } from '@/lib/kst';
import { isNoExpiry } from '@/lib/equipment-check';
import { startRecord } from '../../actions';
import { ROTATION_TILE_MAX, useNowLocal, type Op, type PersonOpt, type PlOpt } from './shared';
import { InfoLine } from '@/components/info-tip';

/* -------------------------------------------------------------------------- */

export function StartCard({ woId, day, dayDate, suggestDate, op, people, productLots, attempt, done, splitOp, doneLotIds = [], skippedLotIds = [], onStarted }: {
  woId: string; day: number; op: Op; people: PersonOpt[]; productLots: PlOpt[];
  /** 이 일차에 이미 적힌 작업일 (없으면 null) */
  dayDate: string | null;
  /** 건너뛰어 연 새 일차의 날짜 (일차 건너뛰기) */
  suggestDate?: string | null;
  attempt: number; done: boolean; splitOp: string | null;
  /** 재단 이후 공정에서 이미 마감한 제품 로트 */
  doneLotIds?: string[];
  /** 이 공정을 건너뛴 제품 로트 (0149) - 고를 수 없다 */
  skippedLotIds?: string[];
  /** 시작했다. 기록서가 있는 공정이면 카드가 기록서를 연다. 넣은 일차와 안내 문구를 넘긴다 (0212) */
  onStarted?: (day?: number, note?: string) => void;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(startRecord, {});
  useEffect(() => { if (state.ok) onStarted?.(state.day, state.note); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [state]);
  const [rotation, setRotation] = useState('');
  /* 남은 제품 로트가 하나면 미리 고른다 */
  const leftLots = productLots.filter((p) => !doneLotIds.includes(p.id));
  const [lot, setLot] = useState(leftLots.length === 1 ? leftLots[0].id : '');
  /*
   * 설비를 하나만 걸어 둔 공정이면 눌러야 할 것이 하나뿐이라 미리 골라 둔다.
   * 장갑 낀 손으로 답이 정해진 타일을 한 번 더 누르게 만들 이유가 없다.
   *
   * 여럿을 고를 수 있다 (0133 · 사용자 2026-11-11 «설비 여러개를 한번에 쓰는 경우»).
   * 첫 설비가 equipment_ref, 나머지가 extra_equipment_refs 로 간다.
   */
  // 대장을 가리키는 참조를 보낸다. 코드는 DB 가 그 시점 대장에서 떠 온다
  const [equip, setEquip] = useState<string[]>(
    op.equipment.length === 1 ? [op.equipment[0].id] : []);
  /*
   * 작업일 · 시작 시각은 사람이 적는다 (0139 · 사용자 2026-11-20 «일자가 자동으로 들어가면
   * 안 됩니다»). 지금으로 채워 두고, 손대기 전까지는 지금을 따라간다. 종이를 옮겨 적는
   * 날에는 종이의 날짜와 시각으로 바꾼다.
   */
  const now = useNowLocal();
  const [wd, setWd] = useState<string | null>(null);
  const [tm, setTm] = useState<string | null>(null);
  /* 일차를 건너뛰어 연 새 일차는 그 날짜로 (오늘보다 뒤면 오늘) */
  const dateVal = wd ?? (suggestDate && suggestDate < now.slice(0, 10) ? suggestDate : now.slice(0, 10));
  const timeVal = tm ?? now.slice(11, 16);
  const uid = useId();

  return (
    <form action={action} className="space-y-4 py-4">
      <input type="hidden" name="work_order_id" value={woId} />
      <input type="hidden" name="operation_id" value={op.id} />
      <input type="hidden" name="day_no" value={day} />
      <input type="hidden" name="attempt" value={attempt} />
      <input type="hidden" name="rotation_worker_id" value={rotation} />
      <input type="hidden" name="product_lot_id" value={lot} />
      <input type="hidden" name="equipment_ref" value={equip[0] ?? ''} />
      <input type="hidden" name="extra_equipment_refs" value={equip.slice(1).join(',')} />

      {done && (
        <p className="rounded-md bg-warn-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
          이 공정은 이미 마감했습니다. 다시 시작하면 <b>{attempt}회차</b>로 기록됩니다.
          재작업이나 재세척일 때만 쓰십시오.
        </p>
      )}

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="label" htmlFor={`${uid}-wd`}>{day}일차 작업일</label>
          <input id={`${uid}-wd`} name="work_date" type="date" required value={dateVal}
                 max={now.slice(0, 10)} onChange={(e) => setWd(e.target.value)}
                 className="input tnum text-base" />
        </div>
        <div>
          <label className="label" htmlFor={`${uid}-tm`}>시작 시각</label>
          <input id={`${uid}-tm`} name="start_time" type="time" required value={timeVal}
                 onChange={(e) => setTm(e.target.value)} className="input tnum text-base" />
        </div>
      </div>
      {dayDate && dateVal !== dayDate && (
        <p className="rounded-md bg-warn-bg px-3 py-2.5 text-sm leading-relaxed text-ink">
          {day}일차의 다른 기록은 <b className="tnum">{dayDate}</b>에 했습니다.
          시작하면 <b className="tnum">{dateVal}</b>에 맞는 일차로 넣습니다.
        </p>
      )}

      {op.after_cutting && (
        <div>
          <span className="label">제품 로트{splitOp ? ` (${splitOp} 이후 공정)` : ''}</span>
          {productLots.length === 0 ? (
            <p className="rounded-md bg-danger-bg px-3 py-2.5 text-sm text-danger">
              아직 제조번호가 붙지 않았습니다.
              {splitOp ? ` ${splitOp} 전에는 ` : ' 그 전에는 '}이 공정을 기록할 수 없습니다.
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {productLots.map((p) => (
                <button key={p.id} type="button" onClick={() => setLot(p.id)}
                        disabled={skippedLotIds.includes(p.id)}
                        data-on={lot === p.id} className="tile">
                  <span className="flex items-center gap-2 font-mono text-base font-semibold">
                    {p.lot_no}
                    {skippedLotIds.includes(p.id) ? <Tag tone="quiet">건너뜀</Tag>
                      : doneLotIds.includes(p.id) && <Tag tone="ok">마감함</Tag>}
                  </span>
                  <span className="text-xs text-muted">{p.item_name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/*
        * 설비.
        *
        * 강제하지 않는다. 고르지 않아도 공정은 시작된다 - 차단은 S01~S05 뿐이고
        * 설비 미기록은 그중에 없다. 이 공정에 걸린 설비가 없으면 칸 자체가
        * 나오지 않는다.
        */}
      {/*
        * 기록서가 있는 공정은 설비를 기록서의 기기번호 칸에서 고른다 (기록서 중심 화면).
        * 여기서는 걸린 설비가 하나면 미리 고른 것을 그대로 보낸다 - 누를 것이 없다.
        */}
      {op.has_form && op.equipment.length > 0 && (
        <InfoLine touch>
          설비는 시작하면 뜨는 제조기록서의 <b className="text-ink">기기번호 칸</b>에서 고릅니다.
          {op.equipment.length === 1 && <> 이 공정에 걸린 설비 <b className="font-mono text-ink">{op.equipment[0].code}</b> 를 미리 골라 둡니다.</>}
        </InfoLine>
      )}
      {!op.has_form && op.equipment.length > 0 && (
        <div>
          <span className="label">설비 (여럿 고를 수 있음)</span>
          <div className="grid gap-2 sm:grid-cols-2">
            {/*
              * 밸리데이션 기한이 지난 설비는 타일에 그 사실이 붙는다. 골라도
              * 기록은 진행된다 - 차단은 S01~S05 뿐이고, 검토 지원이 사용일
              * 기준으로 다시 짚는다 (§8.5). 현장에서 판단을 요구하지 않고
              * 사실을 보여 준다.
              */}
            {op.equipment.map((q) => {
              const exempt = q.check_cycle === 'NONE';
              const gone = !exempt && (!q.valid_until || q.valid_until < todayKST());
              return (
                <button key={q.code} type="button"
                        onClick={() => setEquip((v) => (v.includes(q.id) ? v.filter((x) => x !== q.id) : [...v, q.id]))}
                        data-on={equip.includes(q.id)} className="tile">
                  <span className="flex items-center gap-2 font-mono text-base font-semibold">
                    {q.code}
                    {gone && (
                      <Tag tone="danger">
                        {q.valid_until ? '밸리데이션 기한 경과' : '밸리데이션 기록 없음'}
                      </Tag>
                    )}
                  </span>
                  <span className="text-xs text-muted">
                    {q.name}
                    {exempt && <> · 검교정 대상 아님</>}
                    {!exempt && q.valid_until && !gone && (
                      <> · {isNoExpiry(q.valid_until) ? '최초 1회 검교정' : <>밸리데이션 만료 {q.valid_until}</>}</>
                    )}
                    {q.valid_until && gone && <> · 만료 {q.valid_until}</>}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/*
        * 순환자.
        *
        * 사람이 몇 안 되면 타일이 낫다. 한 번 눌러 고르고 무엇이 골라졌는지
        * 한눈에 보인다. 그런데 사람이 늘면 타일이 화면을 덮어 정작 아래의
        * 시작 단추가 밀려 내려간다 (사용자 지적).
        *
        * 그래서 넘어가면 목록으로 바꾼다. 태블릿에서 목록을 누르면 전체 화면
        * 고르개가 떠서 손가락으로도 고르기 쉽다. 어느 쪽이든 고르지 않으면
        * 없음이다 - 순환자는 원래 없을 수 있는 자리다 (§11 "공정당 0~1명").
        */}
      <div>
        <span className="label">순환자 (고르지 않으면 없음)</span>
        {people.length > ROTATION_TILE_MAX ? (
          <select
            value={rotation}
            onChange={(e) => setRotation(e.target.value)}
            className="input text-base"
            aria-label="순환자"
          >
            <option value="">없음</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>{p.full_name}</option>
            ))}
          </select>
        ) : (
          <div className="grid gap-2 sm:grid-cols-3">
            <button type="button" onClick={() => setRotation('')}
                    data-on={rotation === ''} className="tile items-center text-center">
              <span className="text-sm font-semibold">없음</span>
            </button>
            {people.map((p) => (
              <button key={p.id} type="button" onClick={() => setRotation(p.id)}
                      data-on={rotation === p.id} className="tile items-center text-center">
                <span className="text-sm font-semibold">{p.full_name}</span>
              </button>
            ))}
          </div>
        )}
        <p className="mt-2 text-xs text-muted">
          순환자는 서명하지 않습니다. 이름만 기록서에 나옵니다.
        </p>
      </div>

      <Msg state={state} />

      {/* 폰에서는 이 단추가 화면 아래에 붙어 따라온다 (.phone-dock · 사용자 2026-12-17 «앱화면 최적화») */}
      <div className="phone-dock">
        <button type="submit" disabled={pending || (op.after_cutting && !lot)}
                className="btn-primary w-full">
          {pending ? '시작하는 중' : `${chem(op.name)} 시작`}
        </button>
      </div>
      {op.has_form && (
        <p className="text-center text-xs text-muted">시작하면 이 공정의 제조기록서가 바로 뜹니다.</p>
      )}
    </form>
  );
}
