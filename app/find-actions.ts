'use server';

import { withUser, dbMessage } from '@/lib/db';
import { requireUser } from '@/lib/session';
import { canOpen } from '@/lib/access';

/* ---------------------------------------------------------------------------
   통합 찾기 - 자료 (사용자 2026-12-21 · Maison 의 Ctrl K)

   한 칸에 적은 글로 배치 · 지시 · 로트 · 발주 · 수주 · 요청 · 품목 · 설비를 한꺼번에 찾는다.
   메뉴 찾기는 화면이 한다 (components/find-unit.tsx) - 여기서는 DB 에 있는 것만.

   받는 화면을 못 여는 사람에게는 그 갈래를 내지 않는다. 찾아도 열지 못하는 줄은 헛걸음이다.
   갈래마다 다섯 줄. 번호는 앞쪽이 맞는 것부터 (B2612… 를 치면 B2612 로 시작하는 것이 먼저).
--------------------------------------------------------------------------- */

export interface FindHit {
  kind: string;      // 갈래 이름 (배치 · 작업 지시, 자재 로트 …)
  title: string;     // 번호
  sub: string;       // 이름 · 상태 따위
  href: string;
}

const PER = 5;

export async function findData(raw: string): Promise<{ hits: FindHit[]; error?: string }> {
  try {
    return { hits: await lookup(raw) };
  } catch (e) {
    /* 로그인이 풀린 넘김(redirect)은 그대로 던진다 */
    if (e && typeof e === 'object' && 'digest' in e) throw e;
    return { hits: [], error: dbMessage(e) };
  }
}

async function lookup(raw: string): Promise<FindHit[]> {
  const me = await requireUser();
  const q = String(raw ?? '').trim().slice(0, 60);
  if (q.length < 2) return [];
  const like = '%' + q.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
  const head = q.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
  const may = (p: string) => canOpen(p, me.seat, me.screens);

  return withUser(me, async (db) => {
    const out: FindHit[] = [];

    if (may('/production')) {
      const rows = await db.rows<{ id: string; batch_no: string; wo_no: string; item_name: string; status: string }>(
        `select wo.id, wo.batch_no, wo.wo_no, i.name as item_name, wo.status::text as status
           from work_order wo
           join device_master dm on dm.id = wo.device_master_id
           join item i on i.id = dm.item_id
          where wo.batch_no ilike $1 or wo.wo_no ilike $1
          order by (wo.batch_no ilike $2 or wo.wo_no ilike $2) desc, wo.issued_at desc limit ${PER}`, [like, head]);
      for (const r of rows) out.push({ kind: '배치 · 작업 지시', title: r.batch_no, sub: `${r.wo_no} · ${r.item_name}`, href: `/production/${r.id}` });
    }

    if (may('/trace')) {
      const pl = await db.rows<{ id: string; lot_no: string; item_name: string }>(
        `select pl.id, pl.lot_no, i.name as item_name
           from product_lot pl join item i on i.id = pl.item_id
          where pl.lot_no ilike $1
          order by (pl.lot_no ilike $2) desc, pl.manufactured_on desc nulls last limit ${PER}`, [like, head]);
      for (const r of pl) out.push({ kind: '완제품 로트', title: r.lot_no, sub: r.item_name, href: `/trace/product/${r.id}` });

      const ml = await db.rows<{ id: string; lot_no: string; item_name: string; status: string }>(
        `select ml.id, ml.lot_no, i.name as item_name, ml.status::text as status
           from material_lot ml join item i on i.id = ml.item_id
          where ml.lot_no ilike $1 or ml.supplier_lot_no ilike $1
          order by (ml.lot_no ilike $2) desc, ml.received_at desc nulls last limit ${PER}`, [like, head]);
      for (const r of ml) out.push({ kind: '자재 로트', title: r.lot_no, sub: r.item_name, href: `/trace/material/${r.id}` });
    }

    if (may('/production/requests')) {
      const rq = await db.rows<{ id: string; request_no: string; requester: string | null; status: string }>(
        `select id, request_no, requester, status from request_ledger
          where request_no ilike $1 or coalesce(requester, '') ilike $1 or coalesce(request_dept, '') ilike $1
          order by (request_no ilike $2) desc, received_on desc limit ${PER}`, [like, head]);
      const ST: Record<string, string> = { OPEN: '열림', DONE: '닫힘', CANCELLED: '취소' };
      for (const r of rq) out.push({ kind: '요청', title: r.request_no, sub: [r.requester, ST[r.status]].filter(Boolean).join(' · '), href: `/production/requests/${r.id}` });
    }

    if (may('/material/orders')) {
      const po = await db.rows<{ po_no: string; supplier: string | null }>(
        `select po.po_no, s.name as supplier
           from purchase_order po left join supplier s on s.id = po.supplier_id
          where po.po_no ilike $1
          order by (po.po_no ilike $2) desc, po.po_no desc limit ${PER}`, [like, head]);
      for (const r of po) out.push({ kind: '발주', title: r.po_no, sub: r.supplier ?? '', href: `/material/orders?q=${encodeURIComponent(r.po_no)}` });
    }

    if (may('/shipping/orders')) {
      const so = await db.rows<{ customer_po_no: string; customer: string }>(
        `select o.customer_po_no, c.name as customer
           from sales_order o join customer c on c.id = o.customer_id
          where o.customer_po_no ilike $1 or c.name ilike $1
          order by (o.customer_po_no ilike $2) desc, o.ordered_on desc limit ${PER}`, [like, head]);
      for (const r of so) out.push({ kind: '수주', title: r.customer_po_no, sub: r.customer, href: `/shipping/orders?q=${encodeURIComponent(r.customer_po_no)}` });
    }

    if (may('/material/items')) {
      const it = await db.rows<{ code: string; name: string }>(
        `select code, name from item
          where code ilike $1 or name ilike $1
          order by (code ilike $2) desc, code limit ${PER}`, [like, head]);
      for (const r of it) out.push({ kind: '품목', title: r.code, sub: r.name, href: `/material/items?q=${encodeURIComponent(r.code)}` });
    }

    if (may('/equipment')) {
      const eq = await db.rows<{ code: string; name: string }>(
        `select code, name from equipment
          where is_active and (code ilike $1 or name ilike $1)
          order by (code ilike $2) desc, code limit ${PER}`, [like, head]);
      for (const r of eq) out.push({ kind: '설비', title: r.code, sub: r.name, href: `/equipment?q=${encodeURIComponent(r.code)}` });
    }

    return out;
  });
}
