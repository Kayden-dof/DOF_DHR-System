import Link from 'next/link';
import { requireUser, blocksScreen } from '@/lib/session';
import { fixAt } from '@/lib/unblock';
import Denied from '@/components/denied';
import { withActor } from '@/lib/db';
import { PageShell } from '@/components/shell';
import { SubNav } from '../../nav';
import { PRODUCTION_NAV } from '../../sections';
import { fmtDate, num } from '@/lib/fmt';
import { Panel, Empty, Truncated } from '@/components/ui';
import {
  SolutionLotForm, type LotOpt, type SolutionItemOpt,
} from '../../material/movement/movement-forms';

export const dynamic = 'force-dynamic';

/*
 * 탭 제목. 화면을 여럿 열어 견주는 일이 있으므로 (사용자 요청) 탭마다 다른
 * 이름이 붙어야 한다.
 */
export const metadata = { title: '원액' };

/* ---------------------------------------------------------------------------
   원액 제조 (메뉴 위치 감사 2026-12-18 · 사용자 «진행하자»)

   원액(PBS 등)은 사내에서 원료를 차감해 만들고 제조기록서를 적는 제조 일이다. 전에는 자재 › 증감 · 원액
   한 탭에 반납 · 폐기 · 조정과 나란히 있어, 원액을 만들러 온 사람이 자재 구역을 뒤져야 했다. 생산으로
   옮긴다. 폼 · 서버 동작 · 여는 사람은 그대로다 (자재 › 증감과 같은 권한). 만든 원액 로트는 지금처럼
   자재 로트 · 재고 · 증감 기록에 그대로 보인다 - 원액은 자재 로트 한 줄이다 (16_solution).
--------------------------------------------------------------------------- */
export default async function SolutionPage() {
  const user = await requireUser();
  /* 열람자에게 열어 둔 화면이 아니다. 주소를 직접 쳐도 들어가지 못한다 */
  if (blocksScreen(user, '/production/solution')) return <Denied what="이 화면" need="생산관리자 또는 시스템관리자" />;

  const d = await withActor(user.id, async (db) => ({
    /* 원료로 고를 로트 - 자재 › 증감의 로트 목록과 같은 조건 */
    lots: await db.rows<LotOpt>(
      `select ml.id, ml.lot_no, i.code as item_code, i.name as item_name,
              i.usage_uom, ml.qty_available, ml.status = 'EXPIRED' as expired
         from material_lot ml join item i on i.id = ml.item_id
        where (ml.status in ('AVAILABLE','CONSUMED')
               or (ml.status = 'EXPIRED' and ml.qty_available > 0))
          and not ml.is_research   -- 연구용 시약 로트는 자재 › 재고 «연구용 로트» 에만 (0198)
        order by i.code, ml.lot_no`),
    /* 원액 제조에서 고를 수 있는 품목. 유형이 원액인 것만 (T2 가 다른 품목의 제조일을 거부한다) */
    solutions: await db.rows<SolutionItemOpt>(
      `select id, code, name, usage_uom, shelf_life_months
         from item where type = 'SOLUTION' and is_active order by code`),
    /*
     * 원액 로트와 그 PBS 제조기록서 (0145 · 사용자 2026-11-20 «원액 제조 때»). 적은 칸 수만 센다 -
     * 빈 칸은 양식을 채워 봐야 알므로 로트 화면에서 본다.
     */
    solutionLots: await db.rows<{ id: string; lot_no: string; item_name: string; made_on: string;
                                  qty_available: string; usage_uom: string; entries: number }>(
      `select ml.id, ml.lot_no, i.name as item_name, ml.made_on::text as made_on,
              ml.qty_available::text as qty_available, i.usage_uom,
              (select count(*)::int from solution_br_entry e
                where e.material_lot_id = ml.id and e.value <> '') as entries
         from material_lot ml join item i on i.id = ml.item_id
        where ml.made_on is not null
        order by ml.made_on desc, ml.lot_no desc limit 30`),
  }));

  return (
    <PageShell
      section="생산"
      title="원액 제조"
      lede="원료 로트를 차감해 원액 로트를 세우고, 그 로트의 제조기록서를 한 번 적습니다. 만든 원액 로트는 자재 로트 · 재고에 그대로 보입니다."
      nav={<SubNav items={PRODUCTION_NAV} />}
    >
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="원액 제조" note="원료 차감 · 원액 로트">
          <SolutionLotForm items={d.solutions} lots={d.lots} fix={fixAt(user, '/material')} />
        </Panel>

        <Truncated shown={d.solutionLots.length} cap={30} hint="더 앞의 원액 로트는 자재 › 재고에서 로트번호로 검색하십시오" />
        <Panel title="원액 로트 · 제조기록서" info="로트마다 한 번 적습니다">
          {d.solutionLots.length === 0 ? (
            <Empty hint="옆 원액 제조로 로트를 세우면 여기 나옵니다">원액 로트가 없습니다</Empty>
          ) : (
            <ul className="divide-y divide-line-soft">
              {d.solutionLots.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
                  <span className="font-mono text-sm font-semibold text-ink">{l.lot_no}</span>
                  <span className="text-sm text-muted">{l.item_name}</span>
                  <span className="tnum text-xs text-faint">제조 {fmtDate(l.made_on)} · 남은 {num(l.qty_available)} {l.usage_uom}</span>
                  <span className="ml-auto flex items-center gap-3">
                    <span className="text-xs text-muted">{l.entries > 0 ? `적은 칸 ${l.entries}` : '아직 적지 않음'}</span>
                    <Link href={`/trace/material/${l.id}?correct=1#correct`} className="qd-text-action">투입량 정정</Link>
                    <Link href={`/production/solution/${l.id}`} className="qd-text-action">제조기록서</Link>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </PageShell>
  );
}
