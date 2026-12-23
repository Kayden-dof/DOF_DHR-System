'use client';

import { useEffect, useId, useState } from 'react';
import { useActionState } from '@/components/keep-form';
import { setIdleLock, setLockMinutes } from '@/app/me-actions';
import { Msg } from '@/components/ui';
import { setMorning } from '@/app/morning-actions';
import { InfoTip } from '@/components/info-tip';
import type { FormState } from '@/lib/forms';
import {
  LOCK_CHOICES, LOCK_DEFAULT, LOCK_PLACE_LABEL, minutesLabel, type LockPlace,
} from '@/lib/idle-lock';

/* ---------------------------------------------------------------------------
   내 설정 입력 (0153 · 0157)

   고르면 곧바로 저장한다. 저장 단추를 따로 두면 고르고 잊은 채 나가는 일이 생긴다.
   저장이 막히면 칸을 서버의 값으로 되돌린다 - 칸이 말하는 것과 실제가 갈리지 않게.
--------------------------------------------------------------------------- */

/** 잠금 시간 고르기. 빈 값은 기본값이다 */
export function LockMinutesForm({ place, value, unused }: {
  place: LockPlace; value: number | null;
  /** 자동 잠금을 꺼 두어 지금은 쓰이지 않는다 */
  unused?: boolean;
}) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(setLockMinutes, {});
  const saved = value == null ? '' : String(value);
  const [v, setV] = useState(saved);

  useEffect(() => { setV(saved); }, [saved]);
  useEffect(() => { if (state.error) setV(saved); }, [state, saved]);

  /* 설명은 칸 아래 줄글 대신 이름표 옆 (i) 안에 둔다 (사용자 2026-12-04). 줄글 길이가 달라
     좌우 두 칸의 높이가 어긋났다. 이름표 · 칸 · 알림은 같은 폭(max-w-xs)으로 왼쪽 끝을 맞춘다.
     이름표 바로 뒤가 칸이어야 «(선택)» 이 붙으므로, (i) 는 DOM 에서 칸 뒤에 두고 격자로 이름표 옆에 세운다. */
  /* 설정 줄 하나 (사용자 12-21 «화면 디자인 좀»): 왼쪽 이름 · (i), 오른쪽 칸. 줄마다 높이 · 칸 폭이 같다 */
  const label = `${LOCK_PLACE_LABEL[place]} 잠금 시간`;
  return (
    <form action={action} className="dhr-set-row">
      <input type="hidden" name="place" value={place} />
      <div className="dhr-set-name">
        <label htmlFor={`${uid}-min`}>{label}</label>
        <InfoTip label={label}>
          손이 닿지 않고 이 시간이 지나면 잠급니다.
          {place === 'pad' && ' 현장 패드는 여러 사람이 번갈아 쓰므로 30분까지 고릅니다.'}
          {unused && ' 지금은 자동 잠금을 꺼 두어 쓰이지 않습니다.'}
        </InfoTip>
        {unused && <span className="dhr-set-sub">지금은 쓰이지 않음</span>}
      </div>
      <div className="dhr-set-ctl">
        <select
          id={`${uid}-min`}
          name="minutes"
          value={v}
          disabled={pending}
          onChange={(e) => {
            setV(e.target.value);
            e.currentTarget.form?.requestSubmit();
          }}
          className="input w-full"
        >
          <option value="">기본 ({minutesLabel(LOCK_DEFAULT[place])})</option>
          {LOCK_CHOICES[place].map((m) => (
            <option key={m} value={m}>{minutesLabel(m)}</option>
          ))}
        </select>
        <Msg state={state} />
      </div>
    </form>
  );
}

/** 자동 잠금 끄기 (0153). 관리자로 앉은 세션에만 그린다 */
export function IdleLockForm({ off, worker }: { off: boolean; worker: boolean }) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(setIdleLock, {});
  const [on, setOn] = useState(off);

  useEffect(() => { setOn(off); }, [off]);
  useEffect(() => { if (state.error) setOn(off); }, [state, off]);

  return (
    <form action={action} className="dhr-set-row">
      {/* 설명은 (i) 안에 (사용자 2026-12-04). 단추는 <label> 밖에 둔다 - info-tip.tsx */}
      <div className="dhr-set-name">
        <label htmlFor={`${uid}-off`}>자동 잠금 끄기</label>
        <InfoTip label="자동 잠금 끄기">
          표시해 두면 자리를 비워도 이 계정의 화면이 잠기지 않습니다. 어느 기기에서 로그인해도 같습니다.
          {worker && ' 작업자로 들어온 현장 화면은 그대로 잠깁니다.'}
        </InfoTip>
      </div>
      <div className="dhr-set-ctl">
        <label className="flex min-h-10 cursor-pointer items-center gap-3">
          <input
            id={`${uid}-off`}
            type="checkbox"
            name="off"
            value="1"
            checked={on}
            disabled={pending}
            onChange={(e) => {
              setOn(e.target.checked);
              e.currentTarget.form?.requestSubmit();
            }}
            className="size-4 accent-brand"
          />
          <span className="text-sm text-body">{on ? '관리 화면을 잠그지 않음' : '자리를 비우면 잠금'}</span>
        </label>
        <Msg state={state} />
      </div>
    </form>
  );
}

/** 아침 알림 (0230). 켠 것이 기본이다 */
export function MorningForm({ on: saved }: { on: boolean }) {
  const uid = useId();
  const [state, action, pending] = useActionState<FormState, FormData>(setMorning, {});
  const [on, setOn] = useState(saved);

  useEffect(() => { setOn(saved); }, [saved]);
  useEffect(() => { if (state.error) setOn(saved); }, [state, saved]);

  return (
    <form action={action} className="dhr-set-row">
      <div className="dhr-set-name">
        <label htmlFor={`${uid}-on`}>오늘 조치할 일 알리기</label>
        <InfoTip label="오늘 조치할 일 알리기">
          그날 관리 화면을 처음 열 때 기한이 지났거나 사흘 안에 닿는 일을 창으로 띄웁니다.
          하루 한 번이며, 급한 일이 없는 날은 뜨지 않습니다.
        </InfoTip>
      </div>
      <div className="dhr-set-ctl">
        <label className="flex min-h-10 cursor-pointer items-center gap-3">
          <input
            id={`${uid}-on`}
            type="checkbox"
            name="on"
            value="1"
            checked={on}
            disabled={pending}
            onChange={(e) => {
              setOn(e.target.checked);
              e.currentTarget.form?.requestSubmit();
            }}
            className="size-4 accent-brand"
          />
          <span className="text-sm text-body">{on ? '하루 한 번 띄움' : '띄우지 않음'}</span>
        </label>
        <Msg state={state} />
      </div>
    </form>
  );
}
