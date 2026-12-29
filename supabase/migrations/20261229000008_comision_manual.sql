-- La comisión se carga a mano, operación por operación. El pago entra a la cuenta cuando el cliente confirma la carta.
-- Un ingreso que ya pagó comisión deja un cupo, por lo acreditado: los cables que lo usan pagan comisión solo sobre la diferencia.
alter table app.movimientos add column cupo_usado numeric(14,2) not null default 0, add column falta_comision boolean not null default false;
update app.movimientos set cupo_usado = monto where usa_cupo;
update app.movimientos set cupo = monto - comision - fijo where cupo > 0;
alter table app.movimientos drop column usa_cupo;
alter table app.movimientos add check (clase = 'cable' or (pago_id is null and cupo_usado = 0 and not falta_comision)), add check (cupo_usado >= 0 and (cupo_usado = 0 or cupo_usado <= monto));

drop function public.guardar_tarifa(uuid, numeric, numeric, numeric);
drop function app.costo_cable(uuid, numeric);
drop function app.comprometido(jsonb, uuid);
alter table app.cuenta_corriente drop column comision;
create or replace function app.tarifa(p_cliente uuid) returns app.cuenta_corriente language plpgsql stable security definer set search_path = '' as $$
declare t app.cuenta_corriente;
begin
  select * into t from app.cuenta_corriente where cliente_id = p_cliente;
  if t.cliente_id is null then t.cliente_id := p_cliente; t.fijo := 35; t.fijo_hasta := 20000; end if;
  return t;
end $$;
create or replace function app.cupo_libre(p_cliente uuid, p_sin uuid default null) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(cupo) - sum(cupo_usado), 0) from app.movimientos where cliente_id = p_cliente and anulado is null and id is distinct from p_sin $$;
create function app.fijo_cable(p_cliente uuid, p_monto numeric) returns numeric language plpgsql stable security definer set search_path = '' as $$
declare t app.cuenta_corriente := app.tarifa(p_cliente);
begin return case when p_monto < t.fijo_hasta then t.fijo else 0 end; end $$;

create or replace function app.asentar(p app.pagos, p_monto numeric, p_fecha date) returns uuid language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  insert into app.movimientos (cliente_id, fecha, clase, concepto, pago_id, monto, fijo, falta_comision)
  values (p.cliente_id, p_fecha, 'cable', coalesce(nullif(left(btrim(p.datos->>'beneficiary'),200),''), app.codigo(p.num)), p.id, p_monto, app.fijo_cable(p.cliente_id, p_monto), true) returning id into r;
  return r;
end $$;

-- ¿Este pago tiene que estar en la cuenta? Desde que se confirma la carta.
create function app.va_en_cuenta(p app.pagos) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p.eliminado is null and (p.estado = 'cerrada' or (p.estado in ('carta','incidente') and p.carta_ok is not null)), false) $$;

-- Entra al confirmarse. Si se quita la carta o se elimina antes del SWIFT, sale. Nunca frena la operación: lo que no se puede asentar queda a la vista.
drop trigger cuenta on app.pagos;
drop function app.asentar_al_cerrar();
create function app.llevar_a_cuenta() returns trigger language plpgsql security definer set search_path = '' as $$
declare h date := coalesce((app.tarifa(new.cliente_id)).cerrada_hasta, '-infinity');
begin
  if app.va_en_cuenta(new) and not app.va_en_cuenta(old) and new.moneda = 'USD' and app.hoy() > h and not exists (select 1 from app.movimientos where pago_id = new.id and anulado is null) then
    perform app.asentar(new, new.monto, app.hoy());
  elsif app.va_en_cuenta(old) and not app.va_en_cuenta(new) and old.estado = 'carta' then
    update app.movimientos set anulado = now(), anulado_motivo = case when new.eliminado is not null then 'Se eliminó la operación' else 'Se quitó la carta de pago' end where pago_id = new.id and anulado is null and fecha > h;
  end if;
  return null;
end $$;
create trigger cuenta after update on app.pagos for each row execute function app.llevar_a_cuenta();

-- Confirmados que no están en la cuenta: en euros, anulados a mano o de un período cerrado.
create or replace function app.fuera_de_cuenta(p_cliente uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'codigo', app.codigo(p.num), 'beneficiario', coalesce(p.datos->>'beneficiary',''), 'monto', p.monto, 'moneda', p.moneda, 'fecha', coalesce(p.carta_ok, p.swift_en)) order by p.num), '[]')
  from app.pagos p where p.cliente_id = p_cliente and app.va_en_cuenta(p) and not exists (select 1 from app.movimientos m where m.pago_id = p.id and m.anulado is null) $$;

create or replace function public.resumen_cuentas() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre, 'saldo', app.saldo(c.id), 'faltan', (select count(*) from app.movimientos where cliente_id = c.id and anulado is null and falta_comision), 'fuera', jsonb_array_length(app.fuera_de_cuenta(c.id)),
    'ultimo', (select max(fecha) from app.movimientos where cliente_id = c.id and anulado is null)) order by c.nombre) from app.perfiles c where c.rol = 'cliente'), '[]');
end $$;

create or replace function public.ver_cuenta(p_cliente uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); c app.perfiles := app.cliente_de_cuenta(p_cliente); t app.cuenta_corriente := app.tarifa(p_cliente); f jsonb := app.fuera_de_cuenta(p_cliente);
begin
  return jsonb_build_object('id', c.id, 'nombre', c.nombre, 'fijo', t.fijo, 'fijo_hasta', t.fijo_hasta, 'cerrada_hasta', t.cerrada_hasta,
    'saldo', app.saldo(c.id), 'cupo_libre', app.cupo_libre(c.id), 'fuera', f,
    'movimientos', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'fecha', m.fecha, 'clase', m.clase, 'concepto', m.concepto, 'nota', m.nota, 'pago_id', m.pago_id, 'codigo', (select app.codigo(num) from app.pagos where id = m.pago_id), 'moneda_pago', (select moneda from app.pagos where id = m.pago_id),
        'monto', m.monto, 'pct', m.comision_pct, 'comision', m.comision, 'fijo', m.fijo, 'neto', m.neto, 'cupo', m.cupo, 'cupo_usado', m.cupo_usado, 'falta', m.falta_comision, 'caido', m.pago_id is not null and m.anulado is null and not (select app.va_en_cuenta(p) from app.pagos p where p.id = m.pago_id), 'comprobante', case when m.comp_ruta is not null then jsonb_build_object('ruta', m.comp_ruta, 'nombre', m.comp_nombre, 'mime', m.comp_mime) end,
        'anulado', m.anulado, 'anulado_motivo', m.anulado_motivo, 'editado', m.editado, 'saldo', m.saldo) order by m.fecha, m.num)
      from (select x.*, sum(case when x.anulado is null then x.neto else 0 end) over (order by x.fecha, x.num) as saldo from app.movimientos x where x.cliente_id = c.id) m), '[]'));
end $$;

create or replace function public.guardar_movimiento(p_id uuid, p_cliente uuid, p_datos jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); c app.perfiles := app.cliente_de_cuenta(p_cliente); d jsonb := p_datos; m app.movimientos; n app.movimientos; k jsonb := p_datos->'comprobante';
begin
  if p_id is not null then
    select * into m from app.movimientos where id = p_id and cliente_id = c.id for update;
    if m.id is null or m.anulado is not null then perform app.falla('No encontramos ese movimiento.'); end if;
    perform app.controlar_cierre(c.id, m.fecha);
  end if;
  n := m; n.clase := coalesce(m.clase, d->>'clase'); n.fecha := (d->>'fecha')::date; n.concepto := left(btrim(coalesce(d->>'concepto','')),200); n.nota := left(btrim(coalesce(d->>'nota','')),500);
  n.monto := round((d->>'monto')::numeric, 2); n.comision_pct := coalesce((d->>'pct')::numeric, 0); n.fijo := round(coalesce((d->>'fijo')::numeric, 0), 2);
  if n.clase is null or n.clase not in ('ingreso','cable','ajuste') then perform app.falla('Elegí qué tipo de movimiento es.'); end if;
  if n.fecha is null or n.fecha < '2015-01-01' or n.fecha > app.hoy() + 366 then perform app.falla('Revisá la fecha.'); end if;
  if m.pago_id is not null then -- viene de una operación: el beneficiario y el monto son los del pago
    n.concepto := m.concepto; if (select moneda from app.pagos where id = m.pago_id) = 'USD' then n.monto := m.monto; end if;
  end if;
  if length(n.concepto) < 2 then perform app.falla(case n.clase when 'cable' then 'Escribí el beneficiario.' when 'ajuste' then 'Escribí el motivo del ajuste.' else 'Escribí de dónde viene el ingreso.' end); end if;
  if n.monto is null or n.monto = 0 or abs(n.monto) >= 1000000000 or (n.clase <> 'ajuste' and n.monto < 0) then perform app.falla('Escribí un monto válido.'); end if;
  if n.comision_pct not between 0 and 20 then perform app.falla('La comisión tiene que estar entre 0 y 20%.'); end if;
  if n.fijo not between 0 and 10000 then perform app.falla('Revisá el importe fijo.'); end if;
  if n.clase = 'ajuste' then n.comision_pct := 0; n.fijo := 0; end if;
  n.cupo_usado := case when n.clase = 'cable' then round(coalesce((d->>'cupo_usado')::numeric, 0), 2) else 0 end;
  if n.cupo_usado < 0 or (n.cupo_usado > 0 and n.cupo_usado > n.monto) then perform app.falla('El cupo no puede ser mayor que el cable.'); end if;
  if n.cupo_usado > 0 and n.cupo_usado = n.monto then n.comision_pct := 0; end if;
  n.falta_comision := n.clase = 'cable' and n.cupo_usado < n.monto and d->>'pct' is null;
  n.comision := round((n.monto - n.cupo_usado) * n.comision_pct / 100, 2);
  if n.clase = 'ingreso' and n.monto - n.comision - n.fijo <= 0 then perform app.falla('La comisión no puede ser mayor que el ingreso.'); end if;
  n.cupo := case when n.clase = 'ingreso' and coalesce((d->>'da_cupo')::boolean, false) then n.monto - n.comision - n.fijo else 0 end;
  if n.cupo_usado > 0 and app.cupo_libre(c.id, p_id) < n.cupo_usado then perform app.falla('El cupo sin comisión no alcanza: quedan ' || app.importe(app.cupo_libre(c.id, p_id), 'USD') || '.'); end if;
  if m.cupo > n.cupo and app.cupo_libre(c.id, p_id) + n.cupo < 0 then perform app.falla('Ya hay pagos que usaron ese cupo sin comisión. Cambiá primero esos pagos.'); end if;
  perform app.controlar_cierre(c.id, n.fecha);
  if jsonb_typeof(k) = 'object' and k->>'ruta' is distinct from m.comp_ruta then
    if split_part(k->>'ruta', '/', 1) <> y.id::text or not exists (select 1 from storage.objects where bucket_id = 'documentos' and name = k->>'ruta') then perform app.falla('El comprobante no terminó de subirse. Probá de nuevo.'); end if;
    n.comp_ruta := k->>'ruta'; n.comp_nombre := left(coalesce(k->>'nombre','comprobante'),200); n.comp_mime := left(coalesce(k->>'mime',''),100);
  end if;
  if p_id is null then
    insert into app.movimientos (cliente_id, fecha, clase, concepto, nota, monto, comision_pct, comision, fijo, cupo, cupo_usado, falta_comision, comp_ruta, comp_nombre, comp_mime)
    values (c.id, n.fecha, n.clase, n.concepto, n.nota, n.monto, n.comision_pct, n.comision, n.fijo, n.cupo, n.cupo_usado, n.falta_comision, n.comp_ruta, coalesce(n.comp_nombre,''), coalesce(n.comp_mime,'')) returning id into p_id;
  else
    update app.movimientos set fecha = n.fecha, concepto = n.concepto, nota = n.nota, monto = n.monto, comision_pct = n.comision_pct, comision = n.comision, fijo = n.fijo, cupo = n.cupo, cupo_usado = n.cupo_usado, falta_comision = n.falta_comision,
      comp_ruta = n.comp_ruta, comp_nombre = n.comp_nombre, comp_mime = n.comp_mime, editado = now() where id = p_id;
  end if;
  return p_id;
end $$;

-- Carga de una vez las comisiones de varias operaciones: se guardan todas o ninguna.
create function public.cargar_comisiones(p_cliente uuid, p_lista jsonb) returns int language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); c app.perfiles := app.cliente_de_cuenta(p_cliente); d jsonb; m app.movimientos; pct numeric; f numeric; q numeric; n int := 0;
begin
  if jsonb_typeof(p_lista) is distinct from 'array' then perform app.falla('No hay comisiones para guardar.'); end if;
  for d in select * from jsonb_array_elements(p_lista) loop
    select * into m from app.movimientos where id = (d->>'id')::uuid and cliente_id = c.id and clase = 'cable' and anulado is null for update;
    if m.id is null then perform app.falla('Una de las operaciones cambió. Actualizá la pantalla.'); end if;
    perform app.controlar_cierre(c.id, m.fecha);
    q := round(coalesce((d->>'cupo_usado')::numeric, 0), 2); f := round((d->>'fijo')::numeric, 2); pct := case when q = m.monto then 0 else (d->>'pct')::numeric end;
    if q < 0 or q > m.monto or (q > 0 and q > app.cupo_libre(c.id, m.id)) then perform app.falla('El cupo sin comisión cambió. Revisá ' || m.concepto || '.'); end if;
    if pct is null or pct not between 0 and 20 then perform app.falla('Revisá la comisión de ' || m.concepto || '.'); end if;
    if f is null or f not between 0 and 10000 then perform app.falla('Revisá el importe fijo de ' || m.concepto || '.'); end if;
    update app.movimientos set comision_pct = pct, cupo_usado = q, comision = round((m.monto - q) * pct / 100, 2), fijo = f, falta_comision = false, editado = now() where id = m.id;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.pasar_pago(p_pago uuid, p_monto numeric, p_fecha date) returns uuid language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_pago);
begin
  if not app.va_en_cuenta(p) then perform app.falla('El pago entra a la cuenta cuando el cliente confirma la carta.'); end if;
  if exists (select 1 from app.movimientos where pago_id = p.id and anulado is null) then perform app.falla('Ese pago ya está en la cuenta.'); end if;
  if p.moneda = 'USD' then p_monto := p.monto; end if;
  if p_monto is null or p_monto <= 0 or p_monto >= 1000000000 then perform app.falla('Escribí cuánto fue en dólares.'); end if;
  if p_fecha is null or p_fecha < '2015-01-01' or p_fecha > app.hoy() + 1 then perform app.falla('Revisá la fecha.'); end if;
  perform app.controlar_cierre(p.cliente_id, p_fecha);
  return app.asentar(p, round(p_monto, 2), p_fecha);
end $$;

create function public.guardar_tarifa(p_cliente uuid, p_fijo numeric, p_hasta numeric) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); c app.perfiles := app.cliente_de_cuenta(p_cliente);
begin
  if p_fijo is null or p_fijo not between 0 and 10000 or p_hasta is null or p_hasta not between 0 and 999999999 then perform app.falla('Revisá los valores del importe fijo.'); end if;
  insert into app.cuenta_corriente (cliente_id, fijo, fijo_hasta) values (c.id, p_fijo, p_hasta) on conflict (cliente_id) do update set fijo = excluded.fijo, fijo_hasta = excluded.fijo_hasta;
end $$;

create or replace function public.saldo_para_pago(p_pago uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos;
begin
  select * into p from app.pagos where id = p_pago;
  if p.id is null or not app.alcanza(y, p) then perform app.falla('No encontramos ese pago.'); end if;
  return jsonb_build_object('saldo', app.saldo(p.cliente_id), 'total', case when p.moneda = 'USD' then p.monto + app.fijo_cable(p.cliente_id, p.monto) end, 'cupo_libre', app.cupo_libre(p.cliente_id),
    'usada', exists (select 1 from app.movimientos where cliente_id = p.cliente_id));
end $$;

revoke execute on function app.fijo_cable(uuid, numeric), app.va_en_cuenta(app.pagos), app.llevar_a_cuenta() from public;
revoke execute on function public.cargar_comisiones(uuid, jsonb), public.guardar_tarifa(uuid, numeric, numeric) from public, anon, authenticated;
grant execute on function public.cargar_comisiones(uuid, jsonb), public.guardar_tarifa(uuid, numeric, numeric) to authenticated;

-- Los pagos que ya estaban confirmados entran ahora.
select app.asentar(p, p.monto, (coalesce(p.carta_ok, p.swift_en, now()) at time zone (select zona from app.ajustes))::date) from app.pagos p
where app.va_en_cuenta(p) and p.moneda = 'USD' and not exists (select 1 from app.movimientos m where m.pago_id = p.id and m.anulado is null);
