/* ===========================================================================
   0184 · 거래처 계약 - 계약 형명 · 단가, 계약일 · 종료 예정일 (사용자 2026-11-30)

   «각 업체별 단가가 다를수 있으니 시덴코 태그를 달고 넣어주면 될듯 … 시덴코랑 계약한 형명은
    제한되어있잖아? … 수주 업체 구분 정보로 넣어두면 좋을듯» · «계약 일자와 종료 예정일도 같이
    계약서 보고 기입할수있게»

   시덴코 판매대행 계약(2026-10-15) 별첨 1 의 단가는 면적에 비례하지 않는다 (1x1 12,000 · 5x5 25,000 ·
   10x10 70,000). 0178 의 cm² 당 단가는 5x5 에서만 맞았다. 거래처마다 계약한 형명과 개당 단가를 따로 둔다.

     customer.contract_on     계약일 (계약서 서명일)
     customer.contract_until  종료 예정일. 계약서에 정해진 날이 없으면 비운다
     customer.contract_note   계약 메모 - 정산 조건 · 계약서에 있으나 등록하지 않은 형명 같은 것
     customer_item_price      거래처의 계약 형명과 개당 단가 (원 · VAT 별도)

   계약 형명이 하나라도 있는 거래처는 «계약 형명만» 으로 본다. 주문 줄 단가는 계약 단가로 미리 채우고,
   계약에 없는 형명은 수주 창이 알린다 - 막지는 않는다 (계약은 서면으로 바뀔 수 있다).
   계약 형명이 없는 거래처는 종전대로 cm² 당 단가 x 면적으로 채운다.

   자료(시덴코 계약 형명)는 이관에 넣지 않는다 - 배포마다 이관이 다시 돌기 때문이다 (0069 · 0071 일).
=========================================================================== */

alter table customer add column if not exists contract_on date;
alter table customer add column if not exists contract_until date;
alter table customer add column if not exists contract_note text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'customer_contract_dates_ck') then
    alter table customer add constraint customer_contract_dates_ck
      check (contract_on is null or contract_until is null or contract_until >= contract_on);
  end if;
end $$;

comment on column customer.contract_on is '계약일 (계약서 서명일 · 0184)';
comment on column customer.contract_until is '계약 종료 예정일. 계약서에 정해진 날이 없으면 비운다 (0184)';
comment on column customer.contract_note is '계약 메모 - 정산 조건, 계약서에 있으나 형명으로 등록하지 않은 크기 같은 것 (0184)';


/* === 계약 형명 · 단가 ====================================================== */
create table if not exists customer_item_price (
  id          uuid primary key default gen_random_uuid(),
  /* 시연 자료 비우기(purge_demo_data)가 거래처를 지운다 - 그 거래처의 계약 단가도 함께 간다 */
  customer_id uuid not null references customer(id) on delete cascade,
  item_id     uuid not null references item(id),
  unit_price  numeric not null check (unit_price >= 0),
  created_at  timestamptz not null default now(),
  created_by  uuid not null references app_user(id),
  unique (customer_id, item_id)
);
comment on table customer_item_price is
  '거래처의 계약 형명과 개당 판매 단가 (원 · VAT 별도 · 0184). 한 줄이라도 있으면 그 거래처는 계약 형명만 받는 것으로 본다';

create or replace function trg_customer_item_price_rules() returns trigger
language plpgsql set search_path = pg_catalog, public, pg_temp as $fn$
begin
  if not exists (select 1 from item where id = new.item_id and type = 'FIN') then
    raise exception '계약 형명은 완제품 형명만 적을 수 있습니다';
  end if;
  return new;
end $fn$;

drop trigger if exists customer_item_price_rules on customer_item_price;
create trigger customer_item_price_rules before insert or update on customer_item_price
  for each row execute function trg_customer_item_price_rules();

/* 감사 · 권한. 계약에서 빠진 형명은 지운다 (감사추적에 남는다). 통째로 비우기는 막는다 */
drop trigger if exists customer_item_price_audit on customer_item_price;
create trigger customer_item_price_audit after insert or update or delete on customer_item_price
  for each row execute function trg_audit('id');
drop trigger if exists customer_item_price_no_truncate on customer_item_price;
create trigger customer_item_price_no_truncate before truncate on customer_item_price
  for each statement execute function trg_block_delete();

grant select, insert, update, delete on customer_item_price to app_role;
revoke truncate on customer_item_price from app_role;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'app_readonly') then
    execute 'revoke all on customer_item_price from app_readonly';
    execute 'grant select on customer_item_price to app_readonly';
  end if;
end $$;
