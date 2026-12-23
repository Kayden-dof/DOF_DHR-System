'use client';

import { useEffect, useState } from 'react';
import { useActionState } from '@/components/keep-form';
import type { FormState } from '@/lib/forms';
import { Tag } from '@/components/ui';
import { Dialog } from '@/components/dialog';
import Toasts from '@/components/toast';
import { suggestMinStock, runExpiry } from '../actions';

/*
 * 화면 머리의 단추 줄. 두 단추만 제목과 한 줄에 선다 (디자인 감사 5 · 2026-12-23) - 전에는 안내 글이
 * 단추 아래에 두 줄로 붙어 머리가 세 겹이 됐다. «최소 재고선 다시 셈» 설명은 제목 옆 (i) 안에 있다.
 */
export default function StockTools({ alerts, expirable }: {
  alerts: number;
  /** 유효기한 확인이 기한 경과로 넘길 로트 수. 화면을 연 시점에 센 값 */
  expirable: number;
}) {
  const [s1, a1, p1] = useActionState<FormState, FormData>(() => suggestMinStock(), {});
  const [s2, a2, p2] = useActionState<FormState, FormData>(() => runExpiry(), {});
  const [ask, setAsk] = useState(false);
  useEffect(() => { if (s2.ok) setAsk(false); }, [s2]);

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {alerts > 0 && <Tag tone="warn">최소 재고선 아래 {alerts}종</Tag>}
      <button type="button" onClick={() => setAsk(true)} aria-haspopup="dialog" className="btn-ghost">
        유효기한 확인
      </button>
      <form action={a1}>
        <button type="submit" disabled={p1} className="btn-ghost">
          최소 재고선 다시 셈
        </button>
      </form>
      {/*
        * «유효기한 확인» 은 한 번에 여러 로트의 상태를 바꾼다 (UI/UX 검수 2026-11-11). 몇 건이
        * 무엇으로 바뀌는지를 누르기 전에 창에서 말하고, 넘길 것이 없으면 누를 단추를 내지 않는다.
        */}
      <Dialog open={ask} onClose={() => setAsk(false)} title="유효기한 확인">
        <form action={a2}>
          <p className="text-sm leading-relaxed text-body">
            {expirable > 0 ? (
              <>기한이 지난 사용 가능 로트 <b className="tnum text-ink">{expirable}</b>건이 한 번에{' '}
                <b className="text-ink">기한 경과</b>로 넘어갑니다. 수량은 그대로이고, 되돌리는 자리는 없습니다.</>
            ) : (
              <>기한이 지난 사용 가능 로트가 없습니다. 지금은 넘길 것이 없습니다.</>
            )}
          </p>
          <div className="mt-4 flex gap-2">
            {expirable > 0 && (
              <button type="submit" disabled={p2} className="btn-primary">기한 경과로 넘기기</button>
            )}
            <button type="button" onClick={() => setAsk(false)} className="btn-ghost">닫기</button>
          </div>
        </form>
      </Dialog>
      {/* 결과는 화면 오른쪽 위에 띄운다. 여기 아래에 붙이면 표가 밀린다 (사용자 지적 2026-09-08) */}
      <Toasts states={[s1, s2]} />
    </div>
  );
}
