import { redirect } from 'next/navigation';
import { requireUser, canWrite, blocksScreen, hasRole } from '@/lib/session';
import Denied from '@/components/denied';
import { withActor } from '@/lib/db';
import { FormWindow } from '@/components/form-window';
import { PageShell } from '@/components/shell';
import { SubNav } from '../../nav';
import { settingsNav } from '../../sections';
import { fmtDate } from '@/lib/fmt';
import { Panel, Empty, Truncated } from '@/components/ui';
import {
  NewSupplierForm, SupplierRowView, PriceForm,
  type SupplierRow, type ItemOption,
} from './supplier-forms';
import { todayKST } from '@/lib/kst';

export const dynamic = 'force-dynamic';

/*
 * 탭 제목. 화면을 여럿 열어 견주는 일이 있으므로 (사용자 요청) 탭마다 다른
 * 이름이 붙어야 한다. 전부 "DOF DHR" 이면 탭을 여러 개 열어도 어느 것이
 * 무엇인지 알 수 없어 여는 의미가 없다.
 */
export const metadata = { title: '공급자' };

interface PriceRow {
  item_code: string; item_name: string; supplier_name: string;
  price: string; effective_from: string; registered_by_name: string;
}

export default async function SuppliersPage({ searchParams }: {
  searchParams: Promise<{ shelf?: string }>;
}) {
  const user = await requireUser();
  /*
   * 사용기간은 설정 › 제품 › 사용기간으로 옮겼다 (메뉴 위치 감사 2026-12-18). 완제품 유효기한의 근거라
   * 공급자가 아니라 제품 기준정보다. 옛 링크(?shelf=)로 온 사람은 그리로 넘긴다.
   */
  const pick = (await searchParams).shelf;
  if (pick !== undefined) redirect(`/settings/shelf-life?shelf=${encodeURIComponent(pick)}`);
  /* 열람자에게 열어 둔 화면이 아니다. 주소를 직접 쳐도 들어가지 못한다 */
  if (blocksScreen(user, '/settings/suppliers')) return <Denied what="이 화면" need="생산관리자 또는 시스템관리자" />;

  /*
   * 품질책임자는 공급자를 보되 고치지 않는다. 전에는 등록 · 수정 · 단가 칸이
   * 그대로 보였고, 눌러도 DB 가 막아 아무 일도 일어나지 않았다.
   */
  const writable = canWrite(user);


  const d = await withActor(user.id, async (db) => ({
    suppliers: await db.rows<SupplierRow>(
      `select s.*, count(distinct isup.item_id)::int as item_count,
              count(distinct ml.id)::int as lot_count
         from supplier s
         left join item_supplier isup on isup.supplier_id = s.id
         left join material_lot ml on ml.supplier_id = s.id
        group by s.id order by s.code`),
    items: await db.rows<ItemOption>(
      `select id, code, name, usage_uom, type::text as type from item
        where is_active order by type, code`),
    prices: await db.rows<PriceRow>(
      `select i.code as item_code, i.name as item_name, s.name as supplier_name,
              h.price, h.effective_from, u.full_name as registered_by_name
         from price_history h
         join item i on i.id = h.item_id
         join supplier s on s.id = h.supplier_id
         join app_user u on u.id = h.registered_by
        order by h.registered_at desc limit 20`),
    today: todayKST(),
  }));

  return (
    <PageShell
      section="설정"
      title="공급자"
      lede="승인 상태는 경고 표시에만 쓰입니다. 미승인 공급자의 자재도 등록과 사용을 막지 않습니다."
      action={writable ? <NewSupplierForm /> : null}
      nav={<SubNav items={settingsNav(user.seat, user.screens)} />}
    >

      <Panel>
        {d.suppliers.length === 0 ? (
          <Empty hint="오른쪽 위 공급자 등록에서 넣습니다. 자재 입고와 단가가 여기 등록된 공급자를 가리킵니다.">
            등록된 공급자가 없습니다
          </Empty>
        ) : (
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul" data-grow="2">
              <thead>
                <tr>
                  <th className="th">코드</th>
                  <th className="th">상호</th>
                  <th className="th">승인</th>
                  <th className="th">만료일</th>
                  <th className="th">담당</th>
                  <th className="th text-right">자재 로트</th>
                  {writable && <th className="th" />}
                </tr>
              </thead>
              <tbody>
                {d.suppliers.map((s) => (
                  <SupplierRowView key={s.id} s={s} writable={writable}
                                   canApprove={hasRole(user, 'SYS_ADMIN', 'PROD_MGR')} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Truncated shown={d.prices.length} cap={20} hint="" />
      <Panel title="공급자 단가" note="사용 단위 기준 공급가액"
             action={writable && (
               <FormWindow label="단가 등록" title="공급자 단가 등록" kind="ghost">
                 <PriceForm items={d.items} suppliers={d.suppliers} today={d.today ?? ''} />
               </FormWindow>
             )}>
        {d.prices.length === 0 ? (
          <Empty hint="오른쪽 단가 등록에서 품목 · 공급자 · 단가를 넣습니다">등록된 단가가 없습니다</Empty>
        ) : (
          <div className="qd-table-scroll">
            <table className="qd-table qd-table--hangul">
              <thead>
                <tr>
                  <th className="th">품목</th><th className="th">공급자</th>
                  <th className="th text-right">단가</th><th className="th">적용일</th>
                </tr>
              </thead>
              <tbody>
                {d.prices.map((p, i) => (
                  <tr key={i}>
                    <td className="td font-mono ">{p.item_code}</td>
                    <td className="td ">{p.supplier_name}</td>
                    <td className="td tnum text-right">{Number(p.price).toLocaleString()}</td>
                    <td className="td tnum text-muted">{fmtDate(p.effective_from)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </PageShell>
  );
}
