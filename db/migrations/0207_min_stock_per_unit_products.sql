/* ===========================================================================
   0207 · 최소 재고선 - 제품 개수로 쓰는 공정 자재는 포장재와 같은 «제품 2,000개분» (사용자 2026-12-03)

   «재고가 4개면 1.2km 레진 리본인데.. 100mm 짜리 라벨에 간격 몇개 20mm 짜리 라벨 몇개 이렇게 계산해도
   37개가 필요할리가 없음».

   0204(연결 감사 5-11)가 구성표 밖 자재를 선에 세면서, 제품 개수로 쓰는 것을 «가장 작은 형명 x 20장 x 4 배치»
   (1x1 형명 장당 400개 → 배치당 8,000개, 4 배치 32,000개)로 셌다. 포장재는 그 셈이 과해서 2,000 고정으로 막아
   두었지만(0171 · 사용자 2026-11-26 «32,000 은 과하다 · 2000장으로 합시다 지금은»), 레진 리본(PM-041)은 종류가
   공정 자재라 그 예외에 들지 않고 제품 1개당 0.38 m (무지 라벨 3장 x 103 mm + 차트 라벨 3장 x 23 mm) x 32,000개
   = 40.5 롤 → 41 롤이 됐다. 길이 환산은 맞았고, 곱한 제품 수가 틀렸다.

   고침: 포장재가 아니면서 모든 몫이 제품 개수로 세는 품목은 «제품 2,000개분» 을 선으로 잡는다 - 포장재
   최소 수량과 같은 제품 수다. 리본 = 0.0012667 x 2,000 = 2.53 → 3 롤. 근거 문장에 «포장재 최소 수량» 이 들어가
   재고 화면 · 품목 창이 다시 셈이 정하는 선으로 읽는다 (lib/min-stock.ts).
   배치 기준 · 장입 구간 · 원액 원료 몫이 섞인 품목은 지금처럼 한 배치 x 4.

   셈 함수만 바꾼다. 자료는 고치지 않는다 (0169 - 전체 이관 때 감사 줄이 겹치지 않게). 다시 돌려도 된다.
=========================================================================== */

create or replace function suggest_min_stock(p_days int default 90)
returns int language plpgsql security definer
set search_path = pg_catalog, public, pg_temp as $fn$
declare
  c_sheets constant int := 20;      -- 표준 배치 장입 (사용자 2026-11-26 «20장입»)
  c_pack_min constant int := 2000;  -- 개당 기준 포장재의 최소 재고선 (사용자 2026-11-26 «지금은 2000장»)
  n int := 0; r record; v_min numeric; v_basis text; v_detail text; v_done uuid[] := '{}';
begin
  for r in
    with base as (
      /*
       * 현행 판과 곧 시행할 판. 둘의 구성표가 다를 수 있다 - 품목마다 큰 쪽을 쓴다 (pick). 새 개정이 시행돼도
       * 옛 개정이 ACTIVE 로 남으므로(0196) 지난 개정은 뺀다 - 발행 · 계획과 같은 «현행» (0204 · 연결 감사 5-10)
       */
      select dm.id, dm.product_code, dm.revision, dm.expected_units
        from device_master dm
       where dm.status = 'ACTIVE'
         and (dm_is_current(dm.id) or not dm_effective(dm.id))
    ),
    small as (
      /* 가장 작은 형명 = 원료 한 장에서 가장 많이 나오는 형명 */
      select b.id as dm,
             (select m.code from dm_models(b.id) m
               where model_per_sheet(b.id, m.id) is not null
               order by model_per_sheet(b.id, m.id) desc, m.code limit 1) as code,
             (select max(model_per_sheet(b.id, m.id)) from dm_models(b.id) m) as per_sheet
        from base b
    ),
    line as (
      select b.id as dm, b.product_code, b.revision, bom.component_item_id as item_id, bom.basis::text as basis,
             case bom.basis
               when 'SHEET_TIER' then (
                 select t.qty from dmr_bom_tier t
                  where t.dmr_bom_id = bom.id and c_sheets >= t.min_sheets
                    and (t.max_sheets is null or c_sheets <= t.max_sheets)
                  order by t.min_sheets desc limit 1)
               when 'PER_UNIT' then bom.qty_per_unit * coalesce(c_sheets * s.per_sheet, b.expected_units)
             end as qty
        from base b
        join small s on s.dm = b.id
        join dmr_operation o on o.device_master_id = b.id
        join dmr_bom bom on bom.operation_id = o.id
    ),
    direct as (
      select item_id, dm, product_code, revision, sum(qty) as per_batch, bool_or(basis = 'PER_UNIT') as per_unit
        from line where qty is not null group by item_id, dm, product_code, revision
    ),
    /* 원액 한 단위(사용 단위)를 만들 때 든 원료의 양 - 지난 원액 제조 기록의 합으로 */
    sol as (
      select sl.item_id as solution_item, sum(sl.qty_received) as made
        from material_lot sl
       where sl.id in (select solution_lot_id from v_solution_input)
       group by sl.item_id
    ),
    past as (
      select sl.item_id as solution_item, ml.item_id as input_item, sum(v.qty) / s.made as per_unit
        from v_solution_input v
        join material_lot sl on sl.id = v.solution_lot_id
        join material_lot ml on ml.id = v.material_lot_id
        join sol s on s.solution_item = sl.item_id
       where s.made > 0
       group by sl.item_id, ml.item_id, s.made
    ),
    /*
     * 원액 1 단위(사용 단위)에 드는 원료. 처방표(solution_recipe, 0176)가 있으면 처방, 없으면 지난 제조
     * 기록의 비율. 20X PBS 의 하나뿐인 로트 L261105-01 은 제이인산나트륨을 오기대로 14.41 g 넣어 만들어
     * 지난 비율로는 열 배 작게 셈된다 (사용자 2026-11-27 «1L 단위로 소비량 계산해서»).
     */
    ratio as (
      select sr.solution_item_id as solution_item, sr.input_item_id as input_item, sr.qty_per_unit as per_unit,
             true as recipe
        from solution_recipe sr
      union all
      select p.solution_item, p.input_item, p.per_unit, false
        from past p
       where not exists (select 1 from solution_recipe sr where sr.solution_item_id = p.solution_item)
    ),
    /*
     * 한 배치 사용량을 정해 둔 원액 (item.batch_use, 0176 · 사용자 2026-11-27 «1배치에 3.2L 쓴다고 하고»).
     * 그 원액을 어느 판 구성표에든 둔 제품이면, 그 제품의 발효 판마다 이 사용량을 쓴다 - 20X PBS 는 작성 중인
     * DX2401 Rev.01 구성표에만 있고 시행 중인 Rev.00 서면에는 투입자재로 없지만, 현장은 작업표준서대로 쓴다.
     * 정해 둔 원액은 구성표 셈(direct)으로 다시 세지 않는다.
     */
    fixed_use as (
      select distinct b.id as dm, b.product_code, b.revision, si.id as solution_item, si.batch_use as per_batch
        from item si
        join dmr_bom bom2 on bom2.component_item_id = si.id
        join dmr_operation o2 on o2.id = bom2.operation_id
        join device_master dm2 on dm2.id = o2.device_master_id
        join base b on b.product_code = dm2.product_code
       where si.type = 'SOLUTION' and si.batch_use is not null
    ),
    sol_line as (
      select d.dm, d.product_code, d.revision, d.item_id as solution_item, d.per_batch, null::numeric as fixed
        from direct d join item si on si.id = d.item_id
       where si.type = 'SOLUTION' and si.batch_use is null
      union all
      select f.dm, f.product_code, f.revision, f.solution_item, f.per_batch, f.per_batch from fixed_use f
    ),
    via as (
      select ra.input_item as item_id, s.dm, s.product_code, s.revision,
             sum(s.per_batch * ra.per_unit) as per_batch,
             string_agg(distinct si.code
                        || case when s.fixed is not null
                                then format(' 배치당 %s %s', trim_scale(s.fixed)::text, si.usage_uom)
                                else '' end
                        || case when ra.recipe then format(' · 1 %s 당 처방', si.usage_uom) else ' · 지난 제조 비율' end, ' · ') as through
        from sol_line s
        join ratio ra on ra.solution_item = s.solution_item
        join item si on si.id = s.solution_item
       group by ra.input_item, s.dm, s.product_code, s.revision
    ),
    /*
     * 구성표 밖 자재 (0185 · 이산화탄소 · 차트 라벨 · 박스 등). 소요 · 수주 알림이 세는 그 양을 선에도 센다 -
     * 배치 기준은 그 양, 개수 기준은 가장 작은 형명 개수로 (0204 · 연결 감사 5-11). 배치마다 올리는 것(박스)은
     * 개당 포장재가 아니라 배치 셈이다.
     */
    offb as (
      select x.item_id, b.id as dm, b.product_code, b.revision,
             off_bom_need(x.basis, x.qty, x.per, x.round_up,
                          coalesce(c_sheets * s.per_sheet, b.expected_units)::numeric) as per_batch,
             (x.basis = 'UNIT' and not x.round_up) as per_unit,
             format('구성표 밖 %s %s', trim_scale(x.qty)::text,
                    case when x.basis = 'BATCH' then '배치당'
                         else format('제품 %s개당%s', trim_scale(x.per)::text,
                                     case when x.round_up then ' · 배치마다 올림' else '' end) end) as through
        from base b
        join small s on s.dm = b.id
        join dm_off_bom_items() x on x.device_master_id = b.id
    ),
    total as (
      select item_id, dm, product_code, revision, sum(per_batch) as per_batch,
             bool_or(per_unit) as per_unit, bool_and(per_unit) as all_unit, string_agg(through, ' · ') as through
        from (select item_id, dm, product_code, revision, per_batch, per_unit, null::text as through from direct
              union all
              select item_id, dm, product_code, revision, per_batch, false, through from via
              union all
              select item_id, dm, product_code, revision, per_batch, per_unit, through from offb
               where per_batch is not null) u
       group by item_id, dm, product_code, revision
    ),
    pick as (
      /* units = 한 배치 제품 개수 - 개수로 세는 몫(direct · offb)이 곱한 그 수 (0207) */
      select distinct on (t.item_id) t.*, s.code as small_code, s.per_sheet,
             coalesce(c_sheets * s.per_sheet, b.expected_units)::numeric as units
        from total t join small s on s.dm = t.dm join base b on b.id = t.dm
       where t.per_batch > 0
       order by t.item_id, t.per_batch desc
    )
    select i.id, i.usage_uom, i.type::text as type, p.product_code, p.revision, p.per_batch, p.per_unit, p.through,
           p.small_code, p.per_sheet, p.all_unit, p.units
      from pick p join item i on i.id = p.item_id
     where i.is_active
       and i.type <> 'SOLUTION'   -- 자체 생산 원액은 선을 두지 않는다 (0172). 원료 셈(via)에는 그대로 든다
  loop
    v_detail := format('한 배치 소요 %s %s (%s %s · %s장%s%s)',
                       trim(trailing '.' from trim(trailing '0' from round(r.per_batch, 3)::text)),
                       r.usage_uom, r.product_code, r.revision, c_sheets,
                       case when r.per_unit and r.small_code is not null
                            then format(' · 가장 작은 형명 %s 장당 %s개', r.small_code, r.per_sheet) else '' end,
                       case when r.through is null then ''
                            when r.through like '구성표 밖%' then ' · ' || r.through
                            else format(' · 원액 %s', r.through) end);
    if r.type = 'PACK' and r.per_unit then
      /* 개당 기준 포장재는 지금은 고정 수량 (사용자 2026-11-26 «포장재 최소 수량은 2000장으로 합시다 지금은») */
      v_min := c_pack_min;
      v_basis := format('포장재 최소 수량 %s (사용자 2026-11-26) · 참고 %s', c_pack_min, v_detail);
    elsif r.all_unit and r.units > 0 then
      /*
       * 포장재가 아닌데 모든 몫이 제품 개수로 세는 품목 (레진 리본 등) - 포장재 최소 수량과 같은 제품 2,000개분
       * (0207 · 사용자 2026-12-03 «37개가 필요할리가 없음»). 가장 작은 형명 x 4 배치(32,000개)로 세지 않는다
       */
      v_min := r.per_batch / r.units * c_pack_min;
      v_min := case when r.usage_uom in ('EA', '개', '장', '매', '통', '병', 'BOX', 'box', '박스', 'roll', 'ROLL', '롤')
                    then ceil(v_min) else round(v_min, 3) end;
      v_basis := format('포장재 최소 수량과 같은 제품 %s개분 (사용자 2026-12-03) · 제품 1개당 %s %s · 참고 %s',
                        c_pack_min,
                        trim(trailing '.' from trim(trailing '0' from round(r.per_batch / r.units, 7)::text)),
                        r.usage_uom, v_detail);
    else
      /* 개수로 세는 단위는 올린다 */
      v_min := case when r.usage_uom in ('EA', '개', '장', '매', '통', '병', 'BOX', 'box', '박스', 'roll', 'ROLL', '롤')
                    then ceil(r.per_batch * 4) else round(r.per_batch * 4, 3) end;
      v_basis := v_detail || ' x 4 배치';
    end if;
    /*
     * 직접 정정한 선은 두고 자동값 · 근거만 고친다 (0175 · 사용자 2026-11-27 «재고에서 최소 재고선을
     * 바로 고칠 수 있도록»). 자동값은 늘 새로 셈해 둬야 «자동값으로 되돌리기» 가 지금 구성표의 값으로 간다.
     */
    update item
       set min_stock = case when min_stock_manual then min_stock else v_min end,
           min_stock_auto = v_min, min_stock_basis = v_basis
     where id = r.id
       and ((not min_stock_manual and min_stock is distinct from v_min)
            or min_stock_auto is distinct from v_min
            or min_stock_basis is distinct from v_basis);
    v_done := v_done || r.id;
    n := n + 1;
  end loop;

  /*
   * 구성표에도 원액 원료에도 구성표 밖 사용량에도 없는 품목: 사용량 셈을 제안값으로만 (0015 · 0169).
   * 쓴 양은 소요(material_needs)와 같은 v_material_use - 반납을 뺀 투입 + 공정 소모 · 라벨 출력, 연구용 로트는
   * 빼고 (0204 · 연결 감사 1-6 · 5-11)
   */
  for r in
    select i.id, i.usage_uom, coalesce(i.lead_days, 14) as lead_days,
           coalesce(sum(u.qty), 0) as used,
           count(distinct u.work_order_id) as batches
      from item i
      left join v_material_use u on u.item_id = i.id and not u.is_research
           and u.used_at >= now() - make_interval(days => p_days)
     where i.is_active and i.type not in ('FIN', 'SOLUTION')
       and not (i.id = any(v_done))
     group by i.id
  loop
    if r.used > 0 then
      update item
         set min_stock_auto = ceil(r.used / p_days::numeric * r.lead_days * 1.5),
             min_stock_basis = format(
               '최근 %s일 사용량 %s %s (배치 %s건) 기준. 일평균 x 리드타임 %s일 x 1.5',
               p_days, round(r.used, 2), r.usage_uom, r.batches, r.lead_days)
       where id = r.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $fn$;

comment on function suggest_min_stock(int) is
  '최소 재고선: 현행 · 곧 시행할 판의 표준 배치 20장 소요 x 4 (원액 원료는 처방 x 원액 사용량, 구성표 밖 자재 포함)를 min_stock 으로. 개당 포장재는 2,000 고정, 포장재가 아닌데 제품 개수로만 쓰는 품목(레진 리본)은 제품 2,000개분. 직접 정정한 품목은 선을 두고 자동값만. 그 밖은 v_material_use 사용량 셈을 제안값으로. 자체 생산(원액 · 완제품)은 두지 않는다 (0172 · 0175 · 0176 · 0204 · 0207)';
