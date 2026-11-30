/* ---------------------------------------------------------------------------
   거래처 계약 (0184) - 경영 현황이 읽는다

   사용자 2026-11-30 «시덴코 관련해서 계약 정보나 이런건 경영에 뜨게 작업되어있나?» → «네, 더해 줘».
   계약은 수주 화면에서 적고 고친다. 경영은 그것을 읽기만 한다 - 경영열람은 읽기 전용 역할(app_readonly)로
   돈다 (시험 47 CC-01).

   계약 정보(계약일 · 종료 예정일 · 메모 · 계약 형명) 가운데 하나라도 있는 쓰는 거래처만 낸다.
   종료 예정일이 가까운 거래처가 먼저, 종료일이 없는 거래처는 끝에.
--------------------------------------------------------------------------- */

export interface ContractPrice { code: string; name: string; unit_price: number }

export interface CustomerContract {
  id: string;
  name: string;
  contract_on: string | null;
  contract_until: string | null;
  /** 종료 예정일까지 남은 날. 지났으면 음수, 종료일이 없으면 null */
  days_left: number | null;
  contract_note: string | null;
  prices: ContractPrice[];
}

export const CONTRACTS_SQL = `
  select c.id, c.name,
         c.contract_on::text as contract_on, c.contract_until::text as contract_until,
         (c.contract_until - (timezone('Asia/Seoul', now()))::date)::int as days_left,
         c.contract_note,
         coalesce((select json_agg(json_build_object('code', i.code, 'name', i.name,
                                                     'unit_price', p.unit_price::float8)
                                   order by i.code)
                     from customer_item_price p join item i on i.id = p.item_id
                    where p.customer_id = c.id), '[]'::json) as prices
    from customer c
   where c.is_active
     and (c.contract_on is not null or c.contract_until is not null or c.contract_note is not null
          or exists (select 1 from customer_item_price p where p.customer_id = c.id))
   order by c.contract_until nulls last, c.name`;
