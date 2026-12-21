import { requireUser, blocksScreen } from '@/lib/session';
import Denied from '@/components/denied';
import { withActor } from '@/lib/db';
import { PageShell } from '@/components/shell';
import { SubNav } from '../../nav';
import { MATERIAL_NAV } from '../../sections';
import { ITEM_TYPES } from '@/lib/forms';
import { loadItemRows } from '@/lib/item-list';
import { loadProductCodes } from '@/lib/item-products';
import { loadRecipes, loadRecipeInputs } from '@/lib/solution-recipe';
import { Panel, Empty, Tag } from '@/components/ui';
import { NewItemForm, ItemRowView, type ItemRow } from '../../settings/items/item-forms';

export const dynamic = 'force-dynamic';

/*
 * 탭 제목. 화면을 여럿 열어 견주는 일이 있으므로 (사용자 요청) 탭마다 다른
 * 이름이 붙어야 한다. 전부 "DOF DHR" 이면 탭을 여러 개 열어도 어느 것이
 * 무엇인지 알 수 없어 여는 의미가 없다.
 */
export const metadata = { title: '자재 품목' };

type Search = Promise<{ type?: string; q?: string }>;

export default async function MaterialItemsPage({ searchParams }: { searchParams: Search }) {
  const user = await requireUser();
  /* 열람자에게 열어 둔 화면이 아니다. 주소를 직접 쳐도 들어가지 못한다 */
  if (blocksScreen(user, '/material/items')) return <Denied what="이 화면" need="생산관리자 또는 시스템관리자" />;

  const sp = await searchParams;
  const type = sp.type || null;
  const q = (sp.q || '').trim() || null;

  const { items, counts, suppliers, products, recipes, recipeInputs } = await withActor(user.id, async (db) => ({
    /* 품목 수정 창의 «쓰는 제품» 고를 거리 (0174) */
    products: await loadProductCodes(db),
    /* 원액 품목의 처방 · 고를 원료 (0176) */
    recipes: await loadRecipes(db),
    recipeInputs: await loadRecipeInputs(db),
    /* 품목마다 어디서 사는지 고를 수 있게 (6차 감사 N7) */
    suppliers: await db.rows<{ id: string; name: string }>(
      `select id, name from supplier order by status desc, name`),
    /* 단가까지 함께 (lib/item-list.ts - 설정 › 품목과 같은 셈, 사용자 2026-11-26) */
    items: await loadItemRows<ItemRow>(db, { type, q, materialOnly: true }),
    counts: await db.rows<{ type: string; n: number }>(
      `select type::text as type, count(*)::int as n from item where type <> 'FIN' group by type`,
    ),
  }));

  const byType = new Map(counts.map((c) => [c.type, c.n]));
  const total = counts.reduce((s, c) => s + c.n, 0);
  const link = (t?: string) => {
    const p = new URLSearchParams();
    if (t) p.set('type', t);
    if (q) p.set('q', q);
    const s = p.toString();
    return s ? `/material/items?${s}` : '/material/items';
  };

  return (
    <PageShell
      section="자재"
      title="품목"
      lede={<>사들이는 자재입니다. 원재료 · 시약 · 공정 자재 · 포장재. 재고 · 불출 · 단가는 전부 사용 단위 기준이며, 구매 단위는 입고 등록에서만 받아 환산합니다. 완제품 품목은 <b className="text-ink">설정 › 품목 전체</b>, 제품 셋업은 <b className="text-ink">설정 › 제품표준서</b>에서 다룹니다.</>}
      action={<NewItemForm materialOnly />}
      nav={<SubNav items={MATERIAL_NAV} />}
    >

      <div className="card flex flex-wrap items-center gap-2 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <a href={link()} className={`chip ${!type ? 'bg-brand text-on-accent' : 'bg-canvas text-muted'}`}>
            전체 {total}
          </a>
          {ITEM_TYPES.filter((x) => x.code !== 'FIN').map((x) => (
            <a key={x.code} href={link(x.code)}
               className={`chip ${type === x.code ? 'bg-brand text-on-accent' : 'bg-canvas text-muted'}`}>
              {x.label} {byType.get(x.code) ?? 0}
            </a>
          ))}
        </div>
        <form className="ml-auto flex gap-2">
          {type && <input type="hidden" name="type" value={type} />}
          <input aria-label="품목 찾기" name="q" defaultValue={q ?? ''} placeholder="코드 또는 품목명"
                 className="input w-56" autoComplete="off" />
          <button className="btn-ghost">검색</button>
        </form>
      </div>

      <Panel>
        {items.length === 0 ? (
          <Empty hint={type || q
            ? '위에서 유형을 전체로 돌리거나 검색어를 지워 보십시오.'
            : '오른쪽 위 품목 등록에서 원재료 · 시약 · 공정 자재 · 포장재를 넣습니다.'}>
            해당하는 품목이 없습니다
          </Empty>
        ) : (
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul" data-grow="2">
              <thead>
                <tr>
                  <th className="th">코드</th>
                  <th className="th">품목명</th>
                  <th className="th">유형</th>
                  <th className="th">단위</th>
                  <th className="th text-right">단가</th>
                  <th className="th text-right">최소 재고선</th>
                  <th className="th text-right">보유 로트</th>
                  <th className="th" />
                </tr>
              </thead>
              <tbody>
                {items.map((it) => <ItemRowView key={it.id} it={it} suppliers={suppliers} products={products}
                    recipe={recipes.filter((r) => r.solution_item_id === it.id)}
                    inputs={it.type === 'SOLUTION' ? recipeInputs : undefined} />)}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <section className="card py-4">
        <h3 className="text-xs font-semibold text-ink">유형</h3>
        <dl className="mt-2 grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2 lg:grid-cols-3">
          {ITEM_TYPES.map((x) => (
            <div key={x.code} className="flex gap-2">
              <dt className="min-w-24 shrink-0"><Tag tone={x.code === 'FIN' ? 'brand' : 'quiet'}>{x.label}</Tag></dt>
              <dd className="text-muted">{x.note}</dd>
            </div>
          ))}
        </dl>
      </section>
    </PageShell>
  );
}
