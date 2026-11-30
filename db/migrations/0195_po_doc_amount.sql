/* ===========================================================================
   0195 · 발주에 구매 발주서 금액을 함께 둔다 (사용자 2026-11-30)

   «내가 올리는 금액이랑 뭔가 발주되는 금액이 가격 할인이 있는 모양이야.. 내가 기안 쓸때마다 발주서도
    같이 줄테니까 따로 관리 좀 해줘» → «둘 다 남기기» → «발주에 두 칸»
   설계 docs/superpowers/specs/2026-11-30-po-doc-amount-design.md

   DHR 발주는 기안 때 적은 금액이다 (unit_price · total_amount). 구매팀이 실제로 낸 발주서는 깎이거나
   운송비가 따로 붙는다. 기안 금액은 지우지 않고, 발주서 금액을 옆에 둔다.

     purchase_order.doc_no      구매 발주서 번호 ([도프]발주서261130-1). 한 장에 줄이 여럿이면 같은 번호
     purchase_order.doc_on      발주서의 발주일 - DHR 발주일과 다를 수 있다
     purchase_order.doc_amount  이 발주 몫의 발주서 금액 (원 · VAT 별도). 품목 없는 줄(운송 · 포장)은 얹는다
     purchase_order.doc_note    메모 - 얹은 줄 같은 것
     po_price(po)               발주의 쓰는 개당 단가 (사용 단위). 발주서 금액 ÷ 수량 → 기안 단가 → 기안 총액 ÷ 수량

   입고 창이 채우는 단가와 경영 «발주 중 · 입고 전 금액» 이 po_price 를 쓴다. 적는 것은 Claude 가 발주서를
   받아 DB 에 직접 한다 (입력 폼 없음).
=========================================================================== */

alter table purchase_order add column if not exists doc_no text;
alter table purchase_order add column if not exists doc_on date;
alter table purchase_order add column if not exists doc_amount numeric;
alter table purchase_order add column if not exists doc_note text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'purchase_order_doc_amount_ck') then
    alter table purchase_order add constraint purchase_order_doc_amount_ck
      check (doc_amount is null or doc_amount >= 0);
  end if;
end $$;

comment on column purchase_order.doc_no is '구매 발주서 번호 (0195). 한 장의 여러 줄은 같은 번호';
comment on column purchase_order.doc_on is '구매 발주서의 발주일 (0195). DHR 발주일과 다를 수 있다';
comment on column purchase_order.doc_amount is
  '이 발주 몫의 구매 발주서 금액 (원 · VAT 별도 · 0195). 품목 없는 줄(운송 · 포장)은 얹는다. 있으면 기안 금액보다 먼저 쓴다';
comment on column purchase_order.doc_note is '구매 발주서 메모 (0195)';


/* === 발주의 쓰는 개당 단가 ================================================= */
create or replace function po_price(p_po uuid) returns numeric
language sql stable set search_path = pg_catalog, public, pg_temp as $fn$
  select coalesce(po.doc_amount / nullif(po.qty, 0), po.unit_price, po.total_amount / nullif(po.qty, 0))
    from purchase_order po
   where po.id = p_po
$fn$;

comment on function po_price(uuid) is
  '발주의 쓰는 개당 단가 (사용 단위 · 원 · VAT 별도 · 0195). 발주서 금액 ÷ 수량, 없으면 기안 단가, 없으면 기안 총액 ÷ 수량';

grant execute on function po_price(uuid) to app_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_readonly') then
    execute 'grant execute on function po_price(uuid) to app_readonly';
  end if;
end $$;
