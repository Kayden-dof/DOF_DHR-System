/* ===========================================================================
   0196 · 현행 판 하나 (겹침 · 끊김 점검 G · 사용자 2026-11-30 «G 진행» · 지난 개정 «막기»)

   «시행 중인 판» 을 고르는 규칙이 자리마다 달랐다 - 발행 트리거 · 계획 저장(SQL 을 따로 적음) · 일정 판 목록
   (current_date) · 발행 폼(대조 확인만) · 워크벤치 «현행»(개정 글자 순이라 Rev.10 < Rev.9) · 주문에서 계획과
   생산 차례(같은 lateral 두 벌). 판 상태에 «폐지» 가 없어 새 개정이 시행돼도 옛 개정이 ACTIVE 로 남아 둘 다 발행됐다.

     dm_current_of(판)   같은 제품(제품 코드)의 시행 중인 판(dm_effective) 가운데 현행 - 시행일이 가장 늦고,
                         같으면 개정 번호가 큰 것(Rev.10 > Rev.9). 제품 코드가 없는 판은 저마다 따로다.
     dm_is_current(판)   시행 중이고 그 제품의 현행인가
     dm_for_item(형명)   그 형명이 드는 현행 판 (주문에서 계획 · 생산 차례 · 출고 마감일 제안이 부른다)

   발행 (사용자 «막기»): 시행 중이어도 같은 제품에 더 나중 개정이 시행됐으면 거부한다. 이미 발행된 지시는 그대로다.
   발행 트리거(0061) · 주문에서 계획 줄(0177)은 마지막 정의를 옮기고 그 자리만 바꾼다. 돌려주는 칸은 그대로다.
=========================================================================== */


/* === 1. 현행 판 ========================================================== */
create or replace function dm_current_of(p_dm uuid) returns uuid
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select case
    when (select product_code from device_master where id = p_dm) is null
      then case when dm_effective(p_dm) then p_dm end
    else (
      select c.id
        from device_master c
       where c.product_code = (select product_code from device_master where id = p_dm)
         and dm_effective(c.id)
       order by c.effective_from desc,
                coalesce((regexp_match(c.revision, '(\d+)'))[1]::int, -1) desc,
                c.verified_at desc, c.id
       limit 1)
  end
$fn$;

comment on function dm_current_of(uuid) is
  '그 판과 같은 제품(제품 코드)의 현행 판 - 시행 중인 판 가운데 시행일이 가장 늦고, 같으면 개정 번호가 큰 것 (0196). 제품 코드가 없으면 그 판 자신(시행 중일 때)';

create or replace function dm_is_current(p_dm uuid) returns boolean
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select coalesce(dm_current_of(p_dm) = p_dm, false)
$fn$;

comment on function dm_is_current(uuid) is
  '시행 중이고 그 제품의 현행 판인가 (0196). 지시 발행 · 계획 · 워크벤치 «현행» 이 같은 답을 쓴다';

create or replace function dm_for_item(p_item uuid) returns uuid
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select dm.id
    from device_master dm
   where dm_is_current(dm.id)
     and exists (select 1 from dm_models(dm.id) m where m.id = p_item)
   order by dm.effective_from desc, (model_per_sheet(dm.id, p_item) is not null) desc, dm.id
   limit 1
$fn$;

comment on function dm_for_item(uuid) is
  '그 형명이 드는 현행 판 (0196). 주문에서 계획 · 생산 차례 · 출고 마감일 제안이 같은 판을 쓴다';

grant execute on function dm_current_of(uuid) to app_role, app_readonly;
grant execute on function dm_is_current(uuid) to app_role, app_readonly;
grant execute on function dm_for_item(uuid) to app_role, app_readonly;


/* === 2. 발행 - 지난 개정은 거부 (사용자 «막기») ============================= */
create or replace function trg_wo_dmr_effective()
returns trigger language plpgsql as $fn$
declare dm record; v_today date; v_cur text;
begin
  v_today := (timezone('Asia/Seoul', now()))::date;

  select revision, status, effective_from, verified_at into dm
    from device_master where id = new.device_master_id;

  if dm.verified_at is null then
    raise exception '서면 대조 확인이 끝나지 않은 제품표준서로는 발행할 수 없습니다 (%)',
      dm.revision;
  end if;
  if dm.status <> 'ACTIVE' then
    raise exception '제품표준서 %(이)가 아직 %상태입니다. 발효된 개정본으로 발행하십시오',
      dm.revision, dm.status;
  end if;
  if dm.effective_from is null or dm.effective_from > v_today then
    raise exception '제품표준서 %(의) 발효일이 %입니다. 그날부터 발행할 수 있습니다',
      dm.revision, coalesce(dm.effective_from::text, '미정');
  end if;
  /* 같은 제품에 더 나중 개정이 시행됐으면 지난 개정이다 (0196) */
  if not dm_is_current(new.device_master_id) then
    select revision into v_cur from device_master where id = dm_current_of(new.device_master_id);
    raise exception '제품표준서 %(은)는 지난 개정입니다. 현행 %(으)로 발행하십시오', dm.revision, v_cur;
  end if;

  return new;
end $fn$;


/* === 3. 주문에서 계획 줄 - 현행 판으로 (0177 그대로, 판 고르기만) ============ */
create or replace function order_plan_lines()
returns table (line_id uuid, order_id uuid, customer_name text, customer_po_no text, due_on date,
               item_id uuid, item_code text, line_qty int, left_qty int, covered int, fg_stock int,
               dm_id uuid, dm_label text, per_sheet int, sheet_min int, sheet_max int, band text, multi_wo boolean)
language sql stable
set search_path = pg_catalog, public, pg_temp as $fn$
  select l.id, o.id, c.name, o.customer_po_no, o.due_on,
         l.item_id, i.code, l.qty, so_line_left(l.id), so_line_covered(l.id),
         (select coalesce(sum(pl.qty_available), 0)::int
            from product_lot pl
           where pl.item_id = l.item_id
             and pl.status not in ('SHIPPED', 'DISPOSED')
             and not exists (select 1 from work_order_so_line x join work_order wo on wo.id = x.work_order_id
                              where x.work_order_id = pl.work_order_id and x.sales_order_line_id = l.id
                                and x.unlinked_at is null and wo.status <> 'CANCELLED')),
         d.id, coalesce(d.product_code, di.code) || ' ' || d.revision,
         model_per_sheet(d.id, l.item_id), d.sheet_min, d.sheet_max, model_band(i.code),
         exists (select 1 from work_order_so_line x
                  where x.sales_order_line_id = l.id and x.unlinked_at is null
                    and exists (select 1 from work_order_so_line y
                                 where y.work_order_id = x.work_order_id and y.id <> x.id and y.unlinked_at is null))
    from sales_order_line l
    join sales_order o on o.id = l.sales_order_id
    join customer c on c.id = o.customer_id
    join item i on i.id = l.item_id
    /* 그 형명이 드는 현행 판 (0196 dm_for_item) */
    join device_master d on d.id = dm_for_item(l.item_id)
    join item di on di.id = d.item_id
   where l.cancelled_at is null and o.cancelled_at is null
     and so_line_left(l.id) > 0
   order by coalesce(o.ship_by, o.due_on) nulls last, o.customer_po_no
$fn$;
comment on function order_plan_lines() is
  '생산 계획을 제안할 주문 줄. 남은 수량이 있고 그 형명이 드는 시행 중인 판이 있는 줄, 출고 마감일(없으면 납품요청일) 차례. '
  'fg_stock 은 내보낼 수 있는 남은 양 (이 줄에 걸린 지시의 로트 · 출하 · 폐기 로트 뺌), 보이기만 한다 (0164 · 0167 · 0177 · 0196 현행 판)';
