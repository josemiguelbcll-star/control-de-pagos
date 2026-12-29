-- Cuenta corriente por cliente. Solo la ve el administrador: él decide qué comparte, bajándola.
-- El saldo nunca se escribe: sale siempre de sumar los movimientos.
create table app.cuenta_corriente (
  cliente_id uuid primary key references app.perfiles(id),
  comision numeric(6,3) not null default 0.5 check (comision between 0 and 20),
  fijo numeric(12,2) not null default 35 check (fijo between 0 and 10000),
  fijo_hasta numeric(14,2) not null default 20000 check (fijo_hasta >= 0),
  cerrada_hasta date
);
create table app.movimientos (
  id uuid primary key default gen_random_uuid(),
  num bigint generated always as identity,
  cliente_id uuid not null references app.perfiles(id),
  fecha date not null check (fecha >= '2015-01-01'),
  clase text not null check (clase in ('ingreso','cable','ajuste')),
  concepto text not null check (length(btrim(concepto)) between 2 and 200),
  nota text not null default '',
  pago_id uuid references app.pagos(id),
  monto numeric(14,2) not null check (abs(monto) < 1000000000),
  comision_pct numeric(6,3) not null default 0 check (comision_pct between 0 and 20),
  comision numeric(14,2) not null default 0,
  fijo numeric(12,2) not null default 0 check (fijo >= 0),
  -- ingreso: hasta qué monto habilita cables sin comisión. cable: si usó ese cupo.
  cupo numeric(14,2) not null default 0 check (cupo >= 0),
  usa_cupo boolean not null default false,
  comp_ruta text unique, comp_nombre text not null default '', comp_mime text not null default '',
  anulado timestamptz, anulado_motivo text not null default '',
  editado timestamptz, creado timestamptz not null default now(),
  neto numeric(14,2) generated always as (case clase when 'ingreso' then monto - comision - fijo when 'cable' then -(monto + comision + fijo) else monto end) stored,
  check (monto > 0 or (clase = 'ajuste' and monto <> 0)),
  check (clase = 'cable' or (pago_id is null and not usa_cupo)), check (clase = 'ingreso' or cupo = 0)
);
create index on app.movimientos (cliente_id, fecha, num);
create unique index movimientos_un_pago on app.movimientos (pago_id) where anulado is null;
create table app.movimientos_historial (
  id bigint generated always as identity primary key, movimiento_id uuid not null references app.movimientos(id),
  accion text not null, antes jsonb, despues jsonb, en timestamptz not null default now()
);
create index on app.movimientos_historial (movimiento_id);
create trigger fijo before update or delete on app.movimientos_historial for each row execute function app.no_tocar();
create function app.anotar_movimiento() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'Los movimientos no se borran: se anulan.'; end if;
  insert into app.movimientos_historial (movimiento_id, accion, antes, despues) values (new.id, case when tg_op = 'INSERT' then 'creó' when new.anulado is not null and old.anulado is null then 'anuló' else 'modificó' end, case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new));
  return new;
end $$;
create trigger rastro after insert or update on app.movimientos for each row execute function app.anotar_movimiento();
create trigger no_borrar before delete on app.movimientos for each row execute function app.anotar_movimiento();
alter table app.cuenta_corriente enable row level security;
alter table app.movimientos enable row level security;
alter table app.movimientos_historial enable row level security;

create function app.tarifa(p_cliente uuid) returns app.cuenta_corriente language plpgsql stable security definer set search_path = '' as $$
declare t app.cuenta_corriente;
begin
  select * into t from app.cuenta_corriente where cliente_id = p_cliente;
  if t.cliente_id is null then t.cliente_id := p_cliente; t.comision := 0.5; t.fijo := 35; t.fijo_hasta := 20000; end if;
  return t;
end $$;
create function app.saldo(p_cliente uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(neto), 0) from app.movimientos where cliente_id = p_cliente and anulado is null $$;
create function app.cupo_libre(p_cliente uuid, p_sin uuid default null) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(cupo) - sum(case when usa_cupo then monto else 0 end), 0) from app.movimientos where cliente_id = p_cliente and anulado is null and id is distinct from p_sin $$;

-- Lo que cuesta un cable: sin comisión si alcanza el cupo, y el fijo si está por debajo del tope.
create function app.costo_cable(p_cliente uuid, p_monto numeric) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t app.cuenta_corriente := app.tarifa(p_cliente); c boolean := app.cupo_libre(p_cliente) >= p_monto; pct numeric; f numeric;
begin
  pct := case when c then 0 else t.comision end; f := case when p_monto < t.fijo_hasta then t.fijo else 0 end;
  return jsonb_build_object('usa_cupo', c, 'pct', pct, 'comision', round(p_monto * pct / 100, 2), 'fijo', f, 'total', p_monto + round(p_monto * pct / 100, 2) + f);
end $$;

create function app.asentar(p app.pagos, p_monto numeric, p_fecha date) returns uuid language plpgsql security definer set search_path = '' as $$
declare c jsonb := app.costo_cable(p.cliente_id, p_monto); r uuid;
begin
  insert into app.movimientos (cliente_id, fecha, clase, concepto, pago_id, monto, comision_pct, comision, fijo, usa_cupo)
  values (p.cliente_id, p_fecha, 'cable', coalesce(nullif(left(btrim(p.datos->>'beneficiary'),200),''), app.codigo(p.num)), p.id, p_monto, (c->>'pct')::numeric, (c->>'comision')::numeric, (c->>'fijo')::numeric, (c->>'usa_cupo')::boolean) returning id into r;
  return r;
end $$;
create function app.hoy() returns date language sql stable security definer set search_path = '' as $$ select (now() at time zone (select zona from app.ajustes))::date $$;

-- Al terminar una operación, el pago entra solo. Nunca frena el cierre: lo que no se puede asentar queda en la lista "sin pasar".
create function app.asentar_al_cerrar() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.estado = 'cerrada' and old.estado <> 'cerrada' and new.moneda = 'USD' and not exists (select 1 from app.movimientos where pago_id = new.id and anulado is null)
    and app.hoy() > coalesce((app.tarifa(new.cliente_id)).cerrada_hasta, '-infinity') then
    perform app.asentar(new, new.monto, app.hoy());
  end if;
  return null;
end $$;
create trigger cuenta after update on app.pagos for each row execute function app.asentar_al_cerrar();

create function app.cliente_de_cuenta(p_cliente uuid) returns app.perfiles language plpgsql stable security definer set search_path = '' as $$
declare c app.perfiles;
begin
  select * into c from app.perfiles where id = p_cliente and rol = 'cliente';
  if c.id is null then perform app.falla('No encontramos ese cliente.'); end if;
  return c;
end $$;
create function app.controlar_cierre(p_cliente uuid, p_fecha date) returns void language plpgsql stable security definer set search_path = '' as $$
declare h date := (app.tarifa(p_cliente)).cerrada_hasta;
begin
  if p_fecha <= h then perform app.falla('La cuenta está cerrada hasta el ' || to_char(h, 'DD/MM/YYYY') || '. Usá una fecha posterior o reabrila.'); end if;
end $$;

-- Pagos del cliente que todavía no están en la cuenta: los autorizados que faltan salir y los terminados que quedaron sin pasar.
create function app.fuera_de_cuenta(p_cliente uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'codigo', app.codigo(p.num), 'beneficiario', coalesce(p.datos->>'beneficiary',''), 'monto', p.monto, 'moneda', p.moneda, 'salio', p.estado = 'cerrada', 'swift_en', p.swift_en,
    'costo', case when p.moneda = 'USD' then app.costo_cable(p.cliente_id, p.monto) end) order by p.num), '[]')
  from app.pagos p where p.cliente_id = p_cliente and p.eliminado is null and (p.estado = 'cerrada' or (p.estado in ('carta','incidente') and p.carta_ok is not null))
    and not exists (select 1 from app.movimientos m where m.pago_id = p.id and m.anulado is null) $$;
create function app.comprometido(p_fuera jsonb, p_sin uuid default null) returns numeric language sql immutable set search_path = '' as $$
  select coalesce(sum((x->'costo'->>'total')::numeric), 0) from jsonb_array_elements(p_fuera) x where jsonb_typeof(x->'costo') = 'object' and (x->>'id')::uuid is distinct from p_sin $$;

create function public.resumen_cuentas() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre, 'saldo', app.saldo(c.id), 'comprometido', app.comprometido(app.fuera_de_cuenta(c.id)),
    'ultimo', (select max(fecha) from app.movimientos where cliente_id = c.id and anulado is null)) order by c.nombre) from app.perfiles c where c.rol = 'cliente'), '[]');
end $$;

create function public.ver_cuenta(p_cliente uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); c app.perfiles := app.cliente_de_cuenta(p_cliente); t app.cuenta_corriente := app.tarifa(p_cliente); f jsonb := app.fuera_de_cuenta(p_cliente);
begin
  return jsonb_build_object('id', c.id, 'nombre', c.nombre, 'comision', t.comision, 'fijo', t.fijo, 'fijo_hasta', t.fijo_hasta, 'cerrada_hasta', t.cerrada_hasta,
    'saldo', app.saldo(c.id), 'comprometido', app.comprometido(f), 'cupo_libre', app.cupo_libre(c.id), 'fuera', f,
    'movimientos', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'fecha', m.fecha, 'clase', m.clase, 'concepto', m.concepto, 'nota', m.nota, 'pago_id', m.pago_id, 'codigo', (select app.codigo(num) from app.pagos where id = m.pago_id), 'moneda_pago', (select moneda from app.pagos where id = m.pago_id),
        'monto', m.monto, 'pct', m.comision_pct, 'comision', m.comision, 'fijo', m.fijo, 'neto', m.neto, 'cupo', m.cupo, 'usa_cupo', m.usa_cupo, 'comprobante', case when m.comp_ruta is not null then jsonb_build_object('ruta', m.comp_ruta, 'nombre', m.comp_nombre, 'mime', m.comp_mime) end,
        'anulado', m.anulado, 'anulado_motivo', m.anulado_motivo, 'editado', m.editado, 'saldo', m.saldo) order by m.fecha, m.num)
      from (select x.*, sum(case when x.anulado is null then x.neto else 0 end) over (order by x.fecha, x.num) as saldo from app.movimientos x where x.cliente_id = c.id) m), '[]'));
end $$;

-- Alta y edición a mano. La comisión en plata la calcula siempre la base.
create function public.guardar_movimiento(p_id uuid, p_cliente uuid, p_datos jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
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
  n.usa_cupo := n.clase = 'cable' and coalesce((d->>'usa_cupo')::boolean, false); if n.usa_cupo then n.comision_pct := 0; end if;
  n.cupo := case when n.clase = 'ingreso' and coalesce((d->>'da_cupo')::boolean, false) then n.monto else 0 end;
  n.comision := round(n.monto * n.comision_pct / 100, 2);
  if n.clase = 'ingreso' and n.monto - n.comision - n.fijo <= 0 then perform app.falla('La comisión no puede ser mayor que el ingreso.'); end if;
  if n.usa_cupo and app.cupo_libre(c.id, p_id) < n.monto then perform app.falla('El cupo sin comisión no alcanza: quedan ' || app.importe(app.cupo_libre(c.id, p_id), 'USD') || '.'); end if;
  if m.cupo > n.cupo and app.cupo_libre(c.id, p_id) + n.cupo < 0 then perform app.falla('Ya hay pagos que usaron ese cupo sin comisión. Cambiá primero esos pagos.'); end if;
  perform app.controlar_cierre(c.id, n.fecha);
  if jsonb_typeof(k) = 'object' and k->>'ruta' is distinct from m.comp_ruta then
    if split_part(k->>'ruta', '/', 1) <> y.id::text or not exists (select 1 from storage.objects where bucket_id = 'documentos' and name = k->>'ruta') then perform app.falla('El comprobante no terminó de subirse. Probá de nuevo.'); end if;
    n.comp_ruta := k->>'ruta'; n.comp_nombre := left(coalesce(k->>'nombre','comprobante'),200); n.comp_mime := left(coalesce(k->>'mime',''),100);
  end if;
  if p_id is null then
    insert into app.movimientos (cliente_id, fecha, clase, concepto, nota, monto, comision_pct, comision, fijo, cupo, usa_cupo, comp_ruta, comp_nombre, comp_mime)
    values (c.id, n.fecha, n.clase, n.concepto, n.nota, n.monto, n.comision_pct, n.comision, n.fijo, n.cupo, n.usa_cupo, n.comp_ruta, coalesce(n.comp_nombre,''), coalesce(n.comp_mime,'')) returning id into p_id;
  else
    update app.movimientos set fecha = n.fecha, concepto = n.concepto, nota = n.nota, monto = n.monto, comision_pct = n.comision_pct, comision = n.comision, fijo = n.fijo, cupo = n.cupo, usa_cupo = n.usa_cupo,
      comp_ruta = n.comp_ruta, comp_nombre = n.comp_nombre, comp_mime = n.comp_mime, editado = now() where id = p_id;
  end if;
  return p_id;
end $$;

create function public.anular_movimiento(p_id uuid, p_motivo text) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); m app.movimientos;
begin
  select * into m from app.movimientos where id = p_id for update;
  if m.id is null or m.anulado is not null then perform app.falla('No encontramos ese movimiento.'); end if;
  if length(btrim(coalesce(p_motivo,''))) < 3 then perform app.falla('Escribí por qué lo anulás.'); end if;
  perform app.controlar_cierre(m.cliente_id, m.fecha);
  if m.cupo > 0 and app.cupo_libre(m.cliente_id, m.id) < 0 then perform app.falla('Ya hay pagos que usaron ese cupo sin comisión. Cambiá primero esos pagos.'); end if;
  update app.movimientos set anulado = now(), anulado_motivo = left(btrim(p_motivo),300) where id = m.id;
end $$;

-- Pasa a la cuenta un pago terminado que quedó afuera: en euros, anulado antes, o anterior a este módulo.
create function public.pasar_pago(p_pago uuid, p_monto numeric, p_fecha date) returns uuid language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_pago, array['cerrada'], 'El pago entra a la cuenta cuando termina.');
begin
  if exists (select 1 from app.movimientos where pago_id = p.id and anulado is null) then perform app.falla('Ese pago ya está en la cuenta.'); end if;
  if p.moneda = 'USD' then p_monto := p.monto; end if;
  if p_monto is null or p_monto <= 0 or p_monto >= 1000000000 then perform app.falla('Escribí cuánto fue en dólares.'); end if;
  if p_fecha is null or p_fecha < '2015-01-01' or p_fecha > app.hoy() + 1 then perform app.falla('Revisá la fecha.'); end if;
  perform app.controlar_cierre(p.cliente_id, p_fecha);
  return app.asentar(p, round(p_monto, 2), p_fecha);
end $$;

create function public.guardar_tarifa(p_cliente uuid, p_comision numeric, p_fijo numeric, p_hasta numeric) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); c app.perfiles := app.cliente_de_cuenta(p_cliente);
begin
  if p_comision is null or p_comision not between 0 and 20 or p_fijo is null or p_fijo not between 0 and 10000 or p_hasta is null or p_hasta not between 0 and 999999999 then perform app.falla('Revisá los valores de la comisión.'); end if;
  insert into app.cuenta_corriente (cliente_id, comision, fijo, fijo_hasta) values (c.id, p_comision, p_fijo, p_hasta)
  on conflict (cliente_id) do update set comision = excluded.comision, fijo = excluded.fijo, fijo_hasta = excluded.fijo_hasta;
end $$;

create function public.cerrar_cuenta(p_cliente uuid, p_hasta date) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); c app.perfiles := app.cliente_de_cuenta(p_cliente);
begin
  if p_hasta > app.hoy() then perform app.falla('No se puede cerrar una fecha futura.'); end if;
  insert into app.cuenta_corriente (cliente_id, cerrada_hasta) values (c.id, p_hasta) on conflict (cliente_id) do update set cerrada_hasta = excluded.cerrada_hasta;
end $$;

-- Para mirar antes de aprobar: cuánto tiene el cliente y cómo queda con este pago.
create function public.saldo_para_pago(p_pago uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos;
begin
  select * into p from app.pagos where id = p_pago;
  if p.id is null or not app.alcanza(y, p) then perform app.falla('No encontramos ese pago.'); end if;
  return jsonb_build_object('saldo', app.saldo(p.cliente_id), 'comprometido', app.comprometido(app.fuera_de_cuenta(p.cliente_id), p.id), 'costo', case when p.moneda = 'USD' then app.costo_cable(p.cliente_id, p.monto) end,
    'usada', exists (select 1 from app.movimientos where cliente_id = p.cliente_id));
end $$;

-- El administrador también abre los comprobantes de los ingresos.
create or replace function app.puede_ver_archivo(p_ruta text) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles; d app.documentos; p app.pagos;
begin
  begin y := app.yo(); exception when others then return false; end;
  select * into d from app.documentos where ruta = p_ruta;
  if d.id is null then return y.rol = 'admin' and exists (select 1 from app.movimientos where comp_ruta = p_ruta); end if;
  select * into p from app.pagos where id = d.pago_id;
  if not app.alcanza(y, p) then return false; end if;
  if y.rol = 'admin' then return true; end if;
  if not d.vigente then return false; end if;
  return coalesce(case d.tipo when 'origen' then true
    when 'carta' then p.carta_doc = d.id and app.carta_visible(y, p)
    else app.swift_visible(y, p) end, false);
end $$;

do $$
declare f text;
begin
  revoke execute on function app.anotar_movimiento(), app.tarifa(uuid), app.saldo(uuid), app.cupo_libre(uuid, uuid), app.costo_cable(uuid, numeric), app.asentar(app.pagos, numeric, date), app.hoy(), app.asentar_al_cerrar(), app.cliente_de_cuenta(uuid), app.controlar_cierre(uuid, date), app.fuera_de_cuenta(uuid), app.comprometido(jsonb, uuid) from public;
  foreach f in array array['resumen_cuentas()','ver_cuenta(uuid)','guardar_movimiento(uuid, uuid, jsonb)','anular_movimiento(uuid, text)','pasar_pago(uuid, numeric, date)','guardar_tarifa(uuid, numeric, numeric, numeric)','cerrar_cuenta(uuid, date)','saldo_para_pago(uuid)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
