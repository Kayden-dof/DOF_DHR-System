import { requireUser, blocksScreen } from '@/lib/session';
import Denied from '@/components/denied';
import { withUser } from '@/lib/db';
import { canOpen } from '@/lib/access';
import { loadBoard } from '@/lib/board-db';
import { boardFigures } from '@/lib/board-figures';
import PrintBar from '../docs-check/print-bar';
import Report from './report';

export const dynamic = 'force-dynamic';
export const metadata = { title: '경영 현황 보고서' };

/* ---------------------------------------------------------------------------
   경영 현황 보고서 (사용자 2026-12-23 «경영 현황을 프린트 할수 있도록 · 1장 내지 2장으로 경영진이 한번에
   뽑아서 보고 인지 할수 있을정도의 자세함» · «가로 형태로»). A4 가로 두 장, 모양은 report.tsx.

   숫자는 화면과 같은 자료(lib/board-db · board-figures · board-outlook)에서 온다 - 종이만의 셈은 없다.
   기록이 아니다. 인쇄 대장에 남지 않고 아무것도 잠그지 않는다 (추적 보고서와 같은 갈래).
--------------------------------------------------------------------------- */

export default async function BoardReport() {
  const user = await requireUser();
  if (blocksScreen(user, '/board')) return <Denied what="경영 현황" need="시스템관리자 · 생산관리자 · 경영열람" />;
  const canOrders = canOpen('/shipping/orders', user.seat, user.screens);
  const d = await withUser(user, (db) => loadBoard(db, { canOrders }));
  const at = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date());
  return (
    <>
      <PrintBar back="/board" title="경영 현황 보고서" />
      <Report d={d} f={boardFigures(d)} canOrders={canOrders} user={user.full_name} at={at} />
    </>
  );
}
