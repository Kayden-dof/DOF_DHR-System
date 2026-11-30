/* ===========================================================================
   0192 · 투입 줄 순 투입량 한 곳 · 원가 배분 한 벌 · 단가 없는 로트 (겹침 · 끊김 점검 D · 사용자 2026-11-30 «D 진행»)

   ── 14 반납을 빼는 셈이 여러 벌 ─────────────────────────────────────────────
   기록서(netIssues) · 구간 이탈 검토(0154 · 0156) · 편철 표지는 반납을 뺐는데, 원가 세 뷰(0076) ·
   포장 «수량 불일치» 검토(0162) · 추적 계보(0029)는 투입 줄을 그대로 더했다.
   운영: B261104-01 WS-01 염화나트륨 292.2 g 줄을 전량 반납했는데(1,986.96원) 재단 전 자재 원가에 그대로
   들어 있었고, 같은 값이 로트 원가 · 형명 원가 · 품목 목록 완제품 단가로 번졌다.

     v_issue_net   투입 줄 하나의 투입 · 반납 · 순 투입. 반납은 그 줄에 걸린 stock_movement RETURN 이다
                   (return_material_issue · 0056). 원가 · 검토 · 추적이 이것을 읽는다.

   ── 21 원가 배분이 두 벌 ─────────────────────────────────────────────────────
   로트 원가(v_product_lot_cost)는 배치 공통분을 생산 수량 몫으로, 형명 원가(v_item_cost)는 면적 몫으로
   나눴다. 한 배치에서 1x1 과 5x5 를 함께 자르면 원가 화면과 경영 현황이 25배 다른 개당 원가를 냈다.
   면적 몫 한 벌로 맞춘다 - 가죽 한 장에서 넓게 자른 것이 가죽을 더 쓴다. 배치 안에 넓이를 모르는 형명이
   하나라도 있으면 그 배치는 수량 몫으로 나눈다(넓이 0 으로 두면 그 로트가 공짜가 된다).
   v_item_cost 는 v_product_lot_cost 를 형명 · 달로 더할 뿐이다 - 두 화면의 합이 늘 같다.

   ── 16 단가가 비면 원가 0원 ──────────────────────────────────────────────────
     v_cost_no_price  단가 없는 자재 로트가 든 배치 (장입 원재료 · 순 투입이 남은 투입 줄). 원가 화면
                      «원가에서 빠진 것» 이 센다. 취소된 지시는 세지 않는다.

   열 이름 · 순서 · 타입은 0029 · 0076 그대로다 - 배포는 이관 전체를 다시 돌리고, 0016 이 원가 뷰를,
   0013 이 계보 뷰를 걷었다가 다시 세운다. 바꾼 것은 셈뿐이다.
=========================================================================== */


/* === 1. 투입 줄 순 투입량 ================================================== */
create or replace view v_issue_net as
select mi.id                              as material_issue_id,
       mi.process_record_id,
       mi.material_lot_id,
       mi.qty                             as issued_qty,
       coalesce(r.qty, 0)                 as returned_qty,
       mi.qty - coalesce(r.qty, 0)        as net_qty
  from material_issue mi
  left join (select sm.material_issue_id, sum(sm.qty) as qty
               from stock_movement sm
              where sm.type = 'RETURN' and sm.material_issue_id is not null
              group by 1) r on r.material_issue_id = mi.id;

comment on view v_issue_net is
  '투입 줄 하나의 투입 · 반납 · 순 투입 (0192). 반납은 그 줄에 걸린 stock_movement RETURN';

grant select on v_issue_net to app_role, app_readonly;


/* === 2. 배치 원가 - 자재는 순 투입으로 ===================================== */
create or replace view v_batch_cost as
select wo.id as work_order_id, wo.batch_no,
       -- 원재료: 배치에 지정된 로트에서 장입 장수만큼
       coalesce((select ml.unit_price * wo.sheet_count
                   from material_lot ml where ml.id = wo.material_lot_id), 0) as raw_cost,
       -- 재단 전 공정 자재 (반납을 뺀 양 · 0192)
       coalesce((select sum(n.net_qty * coalesce(ml.unit_price, 0))
                   from v_issue_net n
                   join process_record pr on pr.id = n.process_record_id
                   join material_lot ml on ml.id = n.material_lot_id
                  where pr.work_order_id = wo.id and pr.product_lot_id is null), 0) as pre_cut_cost,
       -- 재단 후 공정 자재 (제품 로트별로 이미 갈림)
       coalesce((select sum(n.net_qty * coalesce(ml.unit_price, 0))
                   from v_issue_net n
                   join process_record pr on pr.id = n.process_record_id
                   join material_lot ml on ml.id = n.material_lot_id
                  where pr.work_order_id = wo.id and pr.product_lot_id is not null), 0) as post_cut_cost,

       -- 공수 · 설비 (재단 전 = 배치 공통분)
       coalesce((select sum(c.hours * c.labour_rate) from v_process_cost c
                  where c.work_order_id = wo.id and c.product_lot_id is null), 0) as pre_cut_labour,
       coalesce((select sum(c.hours * c.equip_rate) from v_process_cost c
                  where c.work_order_id = wo.id and c.product_lot_id is null), 0) as pre_cut_equip,
       coalesce((select sum(c.hours * c.labour_rate) from v_process_cost c
                  where c.work_order_id = wo.id and c.product_lot_id is not null), 0) as post_cut_labour,
       coalesce((select sum(c.hours * c.equip_rate) from v_process_cost c
                  where c.work_order_id = wo.id and c.product_lot_id is not null), 0) as post_cut_equip,

       -- 무엇이 빠졌는가. 화면이 이 수를 그대로 적는다
       (select count(*)::int from v_process_cost c
         where c.work_order_id = wo.id and not c.timed)                            as untimed_records,
       (select count(*)::int from v_process_cost c
         where c.work_order_id = wo.id and c.timed and c.labour_rate is null)      as no_rate_records,
       (select count(distinct c.equipment_id)::int from v_process_cost c
         where c.work_order_id = wo.id and c.equipment_id is not null
           and c.equip_rate is null)                                               as no_equip_cost
  from work_order wo;

comment on view v_batch_cost is
  '배치 원가. 자재(반납을 뺀 순 투입) · 공수 · 설비를 재단 전후로 갈라 낸다. 빠진 건수도 함께 낸다 (0192)';


/* === 3. 로트 원가 - 배치 공통분은 면적 몫 ================================== */
create or replace view v_product_lot_cost as
with base as (
  select pl.id, pl.lot_no, pl.item_id, pl.work_order_id, pl.qty_produced,
         pl.qty_produced * item_area_cm2(i.code) as area
    from product_lot pl
    join item i on i.id = pl.item_id
),
w as (
  select b.*,
         sum(b.qty_produced) over (partition by b.work_order_id) as batch_qty,
         sum(b.area)         over (partition by b.work_order_id) as batch_area,
         bool_or(b.area is null) over (partition by b.work_order_id) as unsized
    from base b
),
s as (
  /* 넓이를 모르는 형명이 섞인 배치는 수량 몫 - 넓이 0 으로 두면 그 로트가 공짜가 된다 */
  select w.*,
         case when w.unsized or coalesce(w.batch_area, 0) = 0
              then w.qty_produced::numeric / nullif(w.batch_qty, 0)
              else w.area / w.batch_area end as share
    from w
)
select s.id as product_lot_id, s.lot_no, s.item_id, s.work_order_id, s.qty_produced,
       -- 배치 공통분(원재료 + 재단 전 공정)을 면적 몫으로 배분
       round((bc.raw_cost + bc.pre_cut_cost) * s.share, 2) as shared_cost,
       -- 이 로트에만 들어간 재단 후 자재 (반납을 뺀 양)
       coalesce((select sum(n.net_qty * coalesce(ml.unit_price, 0))
                   from v_issue_net n
                   join process_record pr on pr.id = n.process_record_id
                   join material_lot ml on ml.id = n.material_lot_id
                  where pr.product_lot_id = s.id), 0) as own_cost,
       round((bc.pre_cut_labour + bc.pre_cut_equip) * s.share, 2) as shared_conv_cost,
       coalesce((select round(sum(c.hours * (coalesce(c.labour_rate, 0)
                                           + coalesce(c.equip_rate, 0))), 2)
                   from v_process_cost c where c.product_lot_id = s.id), 0) as own_conv_cost
  from s
  join v_batch_cost bc on bc.work_order_id = s.work_order_id;

comment on view v_product_lot_cost is
  '제품 로트별 원가. 배치 공통분은 면적 몫(넓이를 모르는 형명이 섞이면 수량 몫). 자재(cost)와 가공비(conv_cost)를 갈라 낸다 (0192)';


/* === 4. 형명 원가 - 로트 원가를 더할 뿐 ==================================== */
create or replace view v_item_cost as
select lc.item_id, i.code as item_code, i.name as item_name,
       item_area_cm2(i.code)                              as area_cm2,
       date_trunc('month', pl.manufactured_on)::date      as month,
       sum(lc.qty_produced)::int                          as qty,
       round(sum(lc.shared_cost), 2)                      as shared_cost,
       round(sum(lc.own_cost), 2)                         as own_cost,
       round(sum(lc.shared_conv_cost), 2)                 as shared_conv_cost,
       round(sum(lc.own_conv_cost), 2)                    as own_conv_cost
  from v_product_lot_cost lc
  join item i on i.id = lc.item_id
  join product_lot pl on pl.id = lc.product_lot_id
 group by lc.item_id, i.code, i.name, 4, 5;

comment on view v_item_cost is
  '제품코드별 원가 = 로트 원가(v_product_lot_cost)를 형명 · 달로 더한 값 (0192). 전기 · 멸균 위탁비는 아직 들어 있지 않다';

grant select on v_item_cost to app_role, app_readonly;


/* === 5. 추적 계보 - 반납을 뺀 양, 전량 반납한 줄은 빼고 ==================== */
/* 편철 표지와 같은 규칙 (사용자 2026-11-20 «염화나트륨 중복 표기») */
create or replace view v_lot_genealogy as
select pr.work_order_id, pr.product_lot_id, wo.batch_no,
       ml.id as material_lot_id, ml.lot_no as material_lot_no,
       i.code as item_code, i.name as item_name, i.type as item_type,
       n.net_qty as qty, mi.issued_at,
       op.code as operation_code, op.name as operation_name, op.after_cutting,
       pr.day_no, pr.attempt
  from material_issue mi
  join v_issue_net n on n.material_issue_id = mi.id
  join process_record pr on pr.id = mi.process_record_id
  join work_order wo on wo.id = pr.work_order_id
  join material_lot ml on ml.id = mi.material_lot_id
  join item i on i.id = ml.item_id
  join dmr_operation op on op.id = pr.operation_id
 where n.net_qty > 0;

grant select on v_lot_genealogy to app_role;


/* === 6. 단가 없는 로트가 든 배치 =========================================== */
create or replace view v_cost_no_price as
select wo.id as work_order_id, wo.batch_no, ml.id as material_lot_id, ml.lot_no,
       i.code as item_code, i.name as item_name
  from work_order wo
  join material_lot ml on ml.id = wo.material_lot_id
  join item i on i.id = ml.item_id
 where ml.unit_price is null and wo.sheet_count > 0 and wo.status <> 'CANCELLED'
union
select wo.id, wo.batch_no, ml.id, ml.lot_no, i.code, i.name
  from v_issue_net n
  join process_record pr on pr.id = n.process_record_id
  join work_order wo on wo.id = pr.work_order_id
  join material_lot ml on ml.id = n.material_lot_id
  join item i on i.id = ml.item_id
 where ml.unit_price is null and n.net_qty > 0 and wo.status <> 'CANCELLED';

comment on view v_cost_no_price is
  '단가 없는 자재 로트가 든 배치 (0192). 그 로트 몫은 원가에 0원으로 잡힌다 - 원가 화면이 센다';

grant select on v_cost_no_price to app_role, app_readonly;


/* === 7. 확인해 볼 항목 - 포장 «수량 불일치» 도 순 투입으로 ================= */
/* 본문은 0162 그대로이고, 제품 개수 기준 갈래의 투입량만 v_issue_net 으로 바꾼다 */
create or replace function review_flags(p_wo uuid)
returns table (kind text, detail text, day_no int, ref text)
language plpgsql stable
security definer
set search_path = pg_catalog, public, pg_temp
set plan_cache_mode = force_generic_plan as $$
#variable_conflict use_column
begin
  return query
  select r.kind, r.detail, r.day_no, r.ref
    from review_flags_base(p_wo) r

  union all

  /* 유효기한이 지난 자재가 들어갔는가 (§8.5 "기입 누락" 이 아니라 사실 대조) */
  select distinct '기한 경과'::text,
         format('%s %s일차: %s %s - 유효기한 %s, 투입일 %s',
                o.code, pr.day_no, i.name, ml.lot_no,
                to_char(ml.expiry_date, 'YYYY-MM-DD'),
                to_char(pr.work_date,  'YYYY-MM-DD')),
         pr.day_no, ml.lot_no
    from material_issue mi
    join process_record pr on pr.id = mi.process_record_id
    join dmr_operation o on o.id = pr.operation_id
    join material_lot ml on ml.id = mi.material_lot_id
    join item i on i.id = ml.item_id
   where pr.work_order_id = p_wo
     and ml.expiry_date is not null
     and ml.expiry_date < pr.work_date

  union all

  /*
   * 공급자.
   *
   * 승인기한은 날짜라 그 날 유효했는지 물을 수 있다. 상태는 이력이 없어서
   * 그 날 무엇이었는지 모른다 - 그래서 "지금" 이라고 밝혀 적는다.
   */
  select distinct '미승인 공급자'::text,
         format('%s %s일차: %s %s - 공급자 %s %s',
                o.code, pr.day_no, i.name, ml.lot_no, s.name,
                case when s.approved_until is not null and s.approved_until < pr.work_date
                     then '승인기한이 ' || to_char(s.approved_until, 'YYYY-MM-DD')
                          || ' 로 투입일 ' || to_char(pr.work_date, 'YYYY-MM-DD') || ' 이전'
                     else '상태가 지금 ' || s.status end),
         pr.day_no, ml.lot_no
    from material_issue mi
    join process_record pr on pr.id = mi.process_record_id
    join dmr_operation o on o.id = pr.operation_id
    join material_lot ml on ml.id = mi.material_lot_id
    join item i on i.id = ml.item_id
    join supplier s on s.id = ml.supplier_id
   where pr.work_order_id = p_wo
     and (s.status <> 'APPROVED'
          or (s.approved_until is not null and s.approved_until < pr.work_date))

  union all

  /*
   * 제품 개수 기준 자재 (§8.5 "수량 불일치").
   *
   * 장입 구간 기준은 0023 부터 보고 있었는데 제품 개수 기준은 아무도 안 봤다.
   * 포장재 · 라벨이 여기 해당한다. 다시 포장한 것이 있으면 그만큼 더 드므로
   * 기록에 적힌 재포장 수량을 더해 견준다.
   */
  select '수량 불일치'::text,
         format('%s %s일차 %s: %s - 제품 %s개%s 기준 %s %s 인데 %s %s 기입',
                o.code, pr.day_no, pl.lot_no, i.name, pl.qty_produced,
                case when coalesce(pr.rework_qty, 0) > 0
                     then ' + 재포장 ' || pr.rework_qty || '개' else '' end,
                trim(to_char(x.need, 'FM999999990.###')), i.usage_uom,
                trim(to_char(x.put,  'FM999999990.###')), i.usage_uom),
         pr.day_no, o.code
    from (
      select pr2.id as pr_id, ml2.item_id, sum(n2.net_qty) as put,
             required_qty(pr2.operation_id, ml2.item_id, wo2.sheet_count,
                          pl2.qty_produced + coalesce(pr2.rework_qty, 0)) as need
        from material_issue mi2
        join v_issue_net n2 on n2.material_issue_id = mi2.id   /* 반납을 뺀 양 (0192) */
        join process_record pr2 on pr2.id = mi2.process_record_id
        join work_order wo2 on wo2.id = pr2.work_order_id
        join product_lot pl2 on pl2.id = pr2.product_lot_id
        join material_lot ml2 on ml2.id = mi2.material_lot_id
       where pr2.work_order_id = p_wo
       group by pr2.id, ml2.item_id, pr2.operation_id, wo2.sheet_count,
                pl2.qty_produced, pr2.rework_qty
    ) x
    join process_record pr on pr.id = x.pr_id
    join product_lot pl on pl.id = pr.product_lot_id
    join dmr_operation o on o.id = pr.operation_id
    join item i on i.id = x.item_id
    join dmr_bom b on b.operation_id = pr.operation_id
                  and b.component_item_id = x.item_id
   where b.basis = 'PER_UNIT'
     and x.need is not null
     and x.put <> x.need

  order by 3 nulls last, 1, 2;
end
$$;

grant execute on function review_flags(uuid) to app_role;
