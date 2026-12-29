-- Personas del equipo, con permisos que configura el administrador.
-- Después de que el cliente confirma la carta: el administrador mira los fondos y da el OK, alguien del equipo aprueba y otro transfiere.
-- Mientras nadie del equipo apruebe o transfiera, esos pasos no existen y todo funciona como antes.
alter table app.perfiles drop constraint perfiles_rol_check;
alter table app.perfiles add constraint perfiles_rol_check check (rol in ('admin','cliente','final','equipo')),
  add column aprueba boolean not null default false, add column transfiere boolean not null default false, add column sigue boolean not null default false,
  add column ve_cliente boolean not null default false, add column ve_kyc boolean not null default false, add column ve_saldos boolean not null default false;
alter table app.ajustes add column admin_aprueba boolean not null default false;
alter table app.pagos add column fondos_ok timestamptz, add column fondos_por uuid references app.perfiles(id), add column espera_visto boolean not null default false, add column visto timestamptz, add column visto_por uuid references app.perfiles(id),
  add column enviada timestamptz, add column enviada_por uuid references app.perfiles(id), add column sin_fondos boolean not null default false,
  add column nota_equipo text not null default '', add column problema text not null default '';

-- Cambia un pedazo de una función existente. Corta si no encuentra exactamente uno.
create function app.parchar(f regprocedure, a text, b text) returns void language plpgsql set search_path = '' as $$
declare d text := pg_catalog.pg_get_functiondef(f);
begin
  if (length(d) - length(replace(d, a, ''))) <> length(a) then raise exception 'No se pudo cambiar %: %', f, a; end if;
  execute replace(d, a, b);
end $$;

-- Tiene el OK de fondos y falta que alguien del equipo apruebe.
create function app.falta_visto(p app.pagos) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p.estado in ('carta','incidente') and p.carta_ok is not null and p.fondos_ok is not null and p.espera_visto and p.visto is null, false) $$;
create function app.habilitada(p app.pagos) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p.carta_ok is not null and p.fondos_ok is not null and (not p.espera_visto or p.visto is not null), false) $$;
create function app.equipo_con(p_que text) returns setof uuid language sql stable security definer set search_path = '' as $$
  select id from app.perfiles where rol = 'equipo' and activo and case p_que when 'aprueba' then aprueba when 'transfiere' then transfiere else false end $$;
create function app.hay_equipo() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.perfiles where rol = 'equipo' and activo and (aprueba or transfiere)) $$;
create function app.falta_fondos(p app.pagos) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(p.estado in ('carta','incidente') and p.eliminado is null and p.carta_ok is not null and p.fondos_ok is null and app.hay_equipo(), false) $$;
-- El administrador aprueba en lugar de su equipo si lo eligió, o si no quedó nadie que lo haga.
create function app.puede_aprobar(y app.perfiles) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(case y.rol when 'equipo' then y.aprueba when 'admin' then (select admin_aprueba from app.ajustes) or not exists (select 1 from app.equipo_con('aprueba')) end, false) $$;
create function app.firma(y app.perfiles) returns text language sql immutable set search_path = '' as $$ select case y.rol when 'admin' then 'Administrador' else y.nombre end $$;

create or replace function app.alcanza(y app.perfiles, p app.pagos) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(case y.rol
    when 'admin' then p.recibido is not null and p.estado not in ('por_enviar','corregir')
    when 'cliente' then p.cliente_id = y.id and p.eliminado is null
    when 'final' then p.final_id = y.id and p.eliminado is null
    when 'equipo' then p.recibido is not null and p.eliminado is null and p.estado not in ('por_enviar','corregir')
      and (y.sigue or (y.aprueba and app.falta_visto(p)) or (y.transfiere and (p.estado = 'cerrada' or (p.estado in ('carta','incidente') and app.habilitada(p))))) end, false) $$;
create or replace function app.swift_visible(y app.perfiles, p app.pagos) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(y.rol = 'admin' or (p.estado = 'cerrada' and (y.rol in ('cliente','equipo') or p.ver_swift)), false) $$;
create or replace function app.subir_version() returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.monto, new.moneda, new.datos, new.estado, new.eliminado) is distinct from (old.monto, old.moneda, old.datos, old.estado, old.eliminado) then
    new.version := old.version + 1;
  end if;
  -- Si el pago se vuelve a revisar, la confirmación anterior ya no vale. Sin confirmación, tampoco los pasos que siguen.
  if new.estado = 'en_revision' then new.carta_ok := null; new.carta_ok_por := ''; new.carta_obs := ''; end if;
  if new.carta_ok is null then
    new.fondos_ok := null; new.fondos_por := null; new.sin_fondos := false; new.espera_visto := false; new.visto := null; new.visto_por := null; new.enviada := null; new.enviada_por := null; new.problema := ''; new.nota_equipo := '';
  end if;
  return new;
end $$;

-- El equipo ve el mismo estado que el cliente. La regla de abajo, la de "ver SWIFT", es solo para los clientes finales.
create or replace function app.estado_para(y app.perfiles, p app.pagos) returns text language plpgsql immutable set search_path = '' as $$
declare e text := p.estado;
begin
  if y.rol = 'admin' then return e; end if;
  if e = 'incidente' then e := case when p.carta_en is null then 'aprobada' else 'carta' end; end if;
  if y.rol in ('cliente','equipo') then return e; end if;
  if e = 'cerrada' and not p.ver_swift then e := 'carta'; end if;
  if e = 'carta' and not app.carta_visible(y, p) then e := 'aprobada'; end if;
  if e = 'observada' then e := 'en_revision'; end if;
  return e;
end $$;

create or replace function app.resumen(y app.perfiles, p app.pagos) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'codigo', app.codigo(p.num), 'num', p.num, 'monto', p.monto, 'moneda', p.moneda,
    'estado', app.estado_para(y, p), 'beneficiario', coalesce(p.datos->>'beneficiary',''), 'ref', coalesce(p.datos->>'ref',''),
    'plaza', coalesce(p.datos->>'bankCity',''), 'cuenta', case when length(app.limpio(p.datos->>'account')) > 6 then right(app.limpio(p.datos->>'account'), 4) else '' end,
    'cargado', p.cargado, 'aprobado', p.aprobado,
    'carta_en', case when app.carta_visible(y, p) then p.carta_en end,
    'swift_en', case when app.swift_visible(y, p) then p.swift_en end,
    'leyendo', (select i.lectura_estado in ('pendiente','leyendo') from app.internos i where i.pago_id = p.id))
  || case when y.rol in ('admin','cliente') then jsonb_build_object(
    'final_id', p.final_id, 'final', (select f.nombre from app.perfiles f where f.id = p.final_id),
    'ver_carta', p.ver_carta, 'ver_swift', p.ver_swift, 'hay_carta', p.carta_en is not null and p.carta_ok is not null, 'carta_ok', p.carta_ok, 'carta_ok_por', p.carta_ok_por, 'carta_obs', p.carta_obs, 'hay_swift', p.estado = 'cerrada') else '{}'::jsonb end
  || case when y.rol <> 'admin' then '{}'::jsonb else jsonb_build_object(
    'cliente_id', p.cliente_id, 'cliente', (select c.nombre from app.perfiles c where c.id = p.cliente_id),
    'titular', coalesce(p.datos->>'holderType','dudoso'), 'eliminado', p.eliminado, 'eliminado_por', p.eliminado_por,
    'sociedad_id', p.sociedad_id, 'nota_equipo', p.nota_equipo,
    'swift_estado', (select i.swift_estado from app.internos i where i.pago_id = p.id)) end
  || case when y.rol not in ('admin','equipo') then '{}'::jsonb else jsonb_build_object(
    'recibido', p.recibido, 'version', p.version, 'fecha_envio', p.fecha_envio, 'falta_fondos', app.falta_fondos(p), 'fondos_ok', p.fondos_ok, 'falta_visto', app.falta_visto(p), 'visto', p.visto, 'enviada', p.enviada, 'problema', p.problema, 'sin_fondos', p.sin_fondos,
    'ok_por', (select a.nombre from app.perfiles a where a.id = p.fondos_por), 'visto_por', (select a.nombre from app.perfiles a where a.id = p.visto_por), 'enviada_por', (select a.nombre from app.perfiles a where a.id = p.enviada_por)) end
  || case when y.rol <> 'equipo' then '{}'::jsonb else jsonb_build_object('carta_ok', p.carta_ok, 'carta_obs', case when y.ve_cliente then p.carta_obs when p.carta_obs <> '' then 'Pidieron un cambio.' else '' end,
    'sociedad', (select s.nombre || case when s.cuenta <> '' then ' (' || s.cuenta || ')' else '' end from app.sociedades s where s.id = p.sociedad_id)) end
  || case when y.rol = 'equipo' and y.ve_cliente then jsonb_build_object('cliente', (select c.nombre from app.perfiles c where c.id = p.cliente_id), 'final', (select f.nombre from app.perfiles f where f.id = p.final_id)) else '{}'::jsonb end $$;

-- A quién del equipo le toca. No nombra al cliente: puede que esa persona no lo pueda ver.
create function app.avisar_equipo(p_que text, p uuid, tipo text, titulo text, detalle text default '') returns void language sql security definer set search_path = '' as $$
  select app.avisar(e, p, tipo, titulo, detalle) from app.equipo_con(p_que) e $$;
create function app.seguir_equipo() returns trigger language plpgsql security definer set search_path = '' as $$
declare v0 boolean := app.falta_visto(old) and old.eliminado is null; v1 boolean := app.falta_visto(new) and new.eliminado is null;
  t0 boolean := old.estado = 'carta' and app.habilitada(old) and old.enviada is null and old.eliminado is null; t1 boolean := new.estado = 'carta' and app.habilitada(new) and new.enviada is null and new.eliminado is null;
begin
  if v1 and not v0 then perform app.avisar_equipo('aprueba', new.id, 'visto', 'Tenés una transferencia para aprobar'); end if;
  if v0 and not v1 then perform app.retirar_aviso(new.id, 'visto'); end if;
  if t1 and not t0 then perform app.avisar_equipo('transfiere', new.id, 'transferir', 'Tenés una transferencia para hacer'); end if;
  if t0 and not t1 then perform app.retirar_aviso(new.id, 'transferir'); end if;
  return null;
end $$;
create trigger equipo after update on app.pagos for each row execute function app.seguir_equipo();

create or replace function app.puede_ver_archivo(p_ruta text) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles; d app.documentos; p app.pagos;
begin
  begin y := app.yo(); exception when others then return false; end;
  if y.rol = 'admin' and exists (select 1 from app.movimientos where comp_ruta = p_ruta) then return true; end if;
  select * into d from app.documentos where ruta = p_ruta;
  if d.id is null then return false; end if;
  select * into p from app.pagos where id = d.pago_id;
  if not app.alcanza(y, p) then return false; end if;
  if y.rol = 'admin' then return true; end if;
  if not d.vigente then return false; end if;
  return coalesce(case d.tipo when 'origen' then y.rol <> 'equipo' or y.ve_cliente -- la proforma nombra al cliente
    when 'carta' then p.carta_doc = d.id and app.carta_visible(y, p)
    else app.swift_visible(y, p) end, false);
end $$;

create or replace function public.yo() returns jsonb language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(null, true);
begin
  return jsonb_build_object('id', y.id, 'rol', y.rol, 'nombre', y.nombre, 'usuario', y.usuario, 'puede_abrir', y.puede_abrir, 'debe_cambiar', y.debe_cambiar,
    'segundo_factor', y.rol = 'admin' and (select exige_segundo_factor from app.ajustes) and coalesce(auth.jwt()->>'aal','') <> 'aal2',
    'de', (select nombre from app.perfiles where id = y.cliente_id))
  || case when y.rol = 'equipo' then jsonb_build_object('permisos', jsonb_build_object('aprueba', y.aprueba, 'transfiere', y.transfiere, 'sigue', y.sigue, 'cliente', y.ve_cliente, 'kyc', y.ve_kyc, 'saldos', y.ve_saldos)) else '{}'::jsonb end
  || case when y.rol in ('admin','equipo') then jsonb_build_object('equipo', jsonb_build_object(
    'admin', (select nombre from app.perfiles where rol = 'admin' limit 1), 'aprueba', coalesce((select jsonb_agg(nombre order by nombre) from app.perfiles where id in (select app.equipo_con('aprueba'))), '[]'), 'transfiere', coalesce((select jsonb_agg(nombre order by nombre) from app.perfiles where id in (select app.equipo_con('transfiere'))), '[]'),
    'admin_aprueba', (select admin_aprueba from app.ajustes))) else '{}'::jsonb end;
end $$;

create or replace function public.ver_pago(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo(); p app.pagos; i app.internos; r jsonb; a jsonb;
begin
  select * into p from app.pagos where id = p_id;
  if p.id is null or not app.alcanza(y, p) then perform app.falla('No encontramos ese pago.'); end if;
  select * into i from app.internos where pago_id = p.id;
  r := app.resumen(y, p) || jsonb_build_object(
    'datos', case when y.rol = 'admin' then p.datos else p.datos - 'holderType' end,
    'mensaje', case y.rol when 'final' then case when p.estado = 'corregir' then p.mensaje_final else '' end when 'equipo' then ''
                          else case when p.estado in ('observada','rechazada') then p.mensaje_cliente else '' end end,
    'mensaje_final', case when y.rol = 'cliente' and p.estado = 'corregir' then p.mensaje_final else '' end,
    'carta', case when app.carta_visible(y, p) then p.carta end,
    'documentos', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'tipo', d.tipo, 'nombre', d.nombre, 'ruta', d.ruta, 'mime', d.mime, 'subido', d.subido,
          'publicado', d.tipo = 'carta' and p.carta_doc = d.id) order by d.subido)
        from app.documentos d where d.pago_id = p.id and d.vigente and (y.rol = 'admin' or case d.tipo when 'origen' then y.rol <> 'equipo' or y.ve_cliente when 'carta' then p.carta_doc = d.id and app.carta_visible(y, p) else app.swift_visible(y, p) end)), '[]'),
    -- Al cliente no se le nombra a nadie del equipo. El equipo no recibe el historial: ahí figura el cliente.
    'historial', case when y.rol = 'equipo' then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('en', h.en, 'quien', case when y.rol <> 'admin' and q.rol = 'equipo' then 'Administrador' else h.quien end, 'accion', h.accion, 'interno', h.alcance = 'admin') order by h.id)
        from app.historial h left join app.perfiles q on q.id = h.actor where h.pago_id = p.id and (y.rol = 'admin' or h.alcance = 'todos' or (y.rol = 'cliente' and h.alcance = 'cliente'))), '[]') end);
  if y.rol = 'admin' then
    r := r || jsonb_build_object('interno', jsonb_build_object(
      'lectura', i.lectura, 'dudas', to_jsonb(i.dudas), 'lectura_estado', i.lectura_estado, 'lectura_error', i.lectura_error, 'corregido', i.corregido,
      'demorada', i.lectura_estado = 'pendiente' or (i.lectura_estado = 'leyendo' and i.lectura_inicio < now() - interval '3 minutes'),
      'monto_antes', i.monto_antes, 'moneda_antes', i.moneda_antes, 'monto_por', i.monto_por, 'swift', i.swift, 'swift_estado', i.swift_estado,
      'swift_demorado', i.swift_estado = 'leyendo' and i.swift_inicio < now() - interval '3 minutes', 'carta_propia', i.carta_propia, 'copiado', i.copiado,
      'faltas', to_jsonb(app.faltas(p.datos)), 'antecedentes', app.antecedentes(p),
      'kyc', (select k.ficha || jsonb_build_object('en', k.en) from app.kyc k where k.clave = app.norma(p.datos->>'beneficiary') and k.clave <> '')));
  elsif y.rol = 'equipo' then
    a := app.antecedentes(p);
    r := r || jsonb_build_object('copiado', i.copiado, 'otra_cuenta', (a->>'pagos_previos')::int > 0 and (a->>'misma_cuenta')::int = 0);
    if y.ve_kyc then r := r || jsonb_build_object('kyc', (select k.ficha || jsonb_build_object('en', k.en) from app.kyc k where k.clave = app.norma(p.datos->>'beneficiary') and k.clave <> '')); end if;
  end if;
  return r;
end $$;

-- ---------- OK de fondos ----------
-- El pago ya se descontó de la cuenta cuando el cliente confirmó la carta. Para decidir, se muestra el dinero sin los que esperan el OK.
create function app.esperando_ok(p_cliente uuid, p_sin uuid[] default '{}') returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(-sum(m.neto), 0) from app.movimientos m join app.pagos p on p.id = m.pago_id where m.cliente_id = p_cliente and m.anulado is null and app.falta_fondos(p) and not (p.id = any (p_sin)) $$;
create function app.con_ingresos(p_cliente uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from app.movimientos where cliente_id = p_cliente and anulado is null and clase <> 'cable') $$;

create function public.para_ok() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre, 'usada', app.con_ingresos(c.id), 'disponible', app.saldo(c.id) + app.esperando_ok(c.id),
      'pagos', (select jsonb_agg(jsonb_build_object('id', p.id, 'costo', -m.neto, 'falta_comision', coalesce(m.falta_comision, false)) order by p.num) from app.pagos p left join app.movimientos m on m.pago_id = p.id and m.anulado is null where p.cliente_id = c.id and app.falta_fondos(p))) order by c.nombre)
    from app.perfiles c where c.rol = 'cliente' and exists (select 1 from app.pagos p where p.cliente_id = c.id and app.falta_fondos(p))), '[]');
end $$;

-- Da el OK a varios juntos: entran todos o ninguno. Si a un cliente no le alcanza, hay que decirlo expresamente.
create function public.dar_ok(p_ids uuid[], p_igual boolean default false) returns int language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); x uuid; p app.pagos; c uuid; queda numeric; n int := 0; v boolean := exists (select 1 from app.equipo_con('aprueba'));
begin
  if coalesce(cardinality(p_ids), 0) not between 1 and 100 then perform app.falla('Marcá al menos un pago.'); end if;
  for x in select distinct u from unnest(p_ids) u order by u loop
    p := app.tomar(y, x, array['carta','incidente'], 'Uno de los pagos cambió. Actualizá la pantalla.');
    if p.carta_ok is null then perform app.falla(app.codigo(p.num) || ': todavía falta que el cliente confirme la carta.'); end if;
    if p.fondos_ok is not null then perform app.falla(app.codigo(p.num) || ' ya tiene tu OK.'); end if;
    update app.pagos set fondos_ok = now(), fondos_por = y.id, espera_visto = v, nota_equipo = '', problema = '' where id = p.id;
    perform app.anotar(p.id, 'Administrador', 'Dio el OK para transferir', 'admin'); n := n + 1;
  end loop;
  for c in select distinct q.cliente_id from app.pagos q join app.movimientos m on m.pago_id = q.id and m.anulado is null where q.id = any (p_ids) loop
    queda := app.saldo(c) + app.esperando_ok(c);
    if app.con_ingresos(c) and queda < 0 then
      if p_igual is not true then perform app.falla('A ' || (select nombre from app.perfiles where id = c) || ' le faltan ' || app.importe(-queda, 'USD') || '.'); end if;
      update app.pagos set sin_fondos = true where id = any (p_ids) and cliente_id = c;
      perform app.anotar(q.id, 'Administrador', 'Dio el OK como excepción: al cliente le faltaban ' || app.importe(-queda, 'USD'), 'admin') from app.pagos q where q.id = any (p_ids) and q.cliente_id = c;
    end if;
  end loop;
  return n;
end $$;

create function public.avisar_faltante(p_ids uuid[]) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); c uuid; queda numeric; x uuid;
begin
  if (select count(distinct cliente_id) from app.pagos where id = any (p_ids)) <> 1 or exists (select 1 from app.pagos p where p.id = any (p_ids) and not app.falta_fondos(p)) then perform app.falla('Uno de los pagos cambió. Actualizá la pantalla.'); end if;
  select cliente_id, id into c, x from app.pagos where id = any (p_ids) order by num limit 1;
  queda := app.saldo(c) + app.esperando_ok(c, p_ids);
  if queda >= 0 or not app.con_ingresos(c) then perform app.falla('A este cliente le alcanza el dinero.'); end if;
  perform app.avisar(c, x, 'fondos', 'Falta dinero para hacer tu transferencia', 'Faltan ' || app.importe(-queda, 'USD') || ' para que salga.');
  perform app.anotar(x, 'Administrador', 'Le avisó al cliente que faltan ' || app.importe(-queda, 'USD'), 'cliente');
end $$;

-- ---------- segunda aprobación ----------
create function public.visto_pago(p_id uuid, p_version int) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin','equipo']); p app.pagos := app.tomar(y, p_id, array['carta','incidente']);
begin
  if not app.puede_aprobar(y) then perform app.falla('No tenés permiso para hacer esto.'); end if;
  if p.visto is not null then perform app.falla('Esta transferencia ya está aprobada.'); end if;
  if not app.falta_visto(p) then perform app.falla('Primero falta el OK de fondos.'); end if;
  if p_version is distinct from p.version then perform app.falla('El pago cambió mientras lo mirabas. Revisalo de nuevo antes de aprobar.'); end if;
  update app.pagos set visto = now(), visto_por = y.id where id = p.id;
  perform app.anotar(p.id, app.firma(y), 'Aprobó la transferencia', 'admin');
  if y.rol = 'equipo' then perform app.avisar(null, p.id, 'visto', y.nombre || ' aprobó la transferencia'); end if;
end $$;

create function public.devolver_al_admin(p_id uuid, p_mensaje text) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['equipo']); p app.pagos := app.tomar(y, p_id, array['carta','incidente']);
begin
  if not y.aprueba or not app.falta_visto(p) then perform app.falla('No tenés permiso para hacer esto.'); end if;
  if length(btrim(coalesce(p_mensaje,''))) < 5 then perform app.falla('Escribí por qué la devolvés.'); end if;
  update app.pagos set fondos_ok = null, fondos_por = null, espera_visto = false, sin_fondos = false, nota_equipo = y.nombre || ' la devolvió: ' || left(btrim(p_mensaje),500) where id = p.id;
  perform app.anotar(p.id, y.nombre, 'Devolvió la transferencia: ' || left(btrim(p_mensaje),500), 'admin');
  perform app.avisar(null, p.id, 'devuelto', y.nombre || ' devolvió una transferencia', p_mensaje);
end $$;

-- ---------- la transferencia ----------
-- Corta si todavía no se puede transferir. Sin equipo alcanza con la confirmación del cliente, como siempre.
create function app.controlar_salida(p app.pagos) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p.carta_ok is null then perform app.falla('Todavía falta que el cliente confirme la carta de pago.'); end if;
  if app.falta_fondos(p) then perform app.falla('Primero falta tu OK para transferir.'); end if;
  if app.falta_visto(p) then perform app.falla('Todavía falta la segunda aprobación.'); end if;
  if p.problema <> '' then perform app.falla('Esta transferencia está frenada por un problema. Primero hay que resolverlo.'); end if;
end $$;
create function public.marcar_enviada(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin','equipo']); p app.pagos := app.tomar(y, p_id, array['carta','incidente']);
begin
  if y.rol = 'equipo' and not y.transfiere then perform app.falla('No tenés permiso para hacer esto.'); end if;
  perform app.controlar_salida(p);
  if p.enviada is not null then return; end if;
  update app.pagos set enviada = now(), enviada_por = y.id where id = p.id;
  perform app.anotar(p.id, app.firma(y), 'Hizo la transferencia', 'admin');
  if y.rol = 'equipo' then perform app.avisar(null, p.id, 'enviada', y.nombre || ' hizo la transferencia', 'Falta el SWIFT.'); end if;
end $$;
create function public.avisar_problema(p_id uuid, p_mensaje text) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['equipo']); p app.pagos := app.tomar(y, p_id, array['carta','incidente']);
begin
  if not y.transfiere then perform app.falla('No tenés permiso para hacer esto.'); end if;
  perform app.controlar_salida(p);
  if length(btrim(coalesce(p_mensaje,''))) < 5 then perform app.falla('Escribí qué pasó.'); end if;
  update app.pagos set problema = y.nombre || ' avisó: ' || left(btrim(p_mensaje),500) where id = p.id;
  perform app.anotar(p.id, y.nombre, 'Avisó un problema: ' || left(btrim(p_mensaje),500), 'admin');
  perform app.avisar(null, p.id, 'problema', y.nombre || ' avisó un problema', p_mensaje);
end $$;
create function public.resolver_problema(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id);
begin
  if p.problema = '' then return; end if;
  update app.pagos set problema = '' where id = p.id;
  perform app.anotar(p.id, 'Administrador', 'Marcó el problema como resuelto', 'admin');
  if p.estado in ('carta','incidente') then perform app.avisar_equipo('transfiere', p.id, 'transferir', 'Se resolvió el problema: podés seguir'); end if;
end $$;

-- Lo sube quien transfiere o el administrador, y queda el primero. Cambiarlo después es una corrección: solo el administrador, y a propósito.
drop function public.subir_swift(uuid, jsonb);
create function public.subir_swift(p_id uuid, p_documento jsonb, p_cambiar boolean default false) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin','equipo']); p app.pagos := app.tomar(y, p_id, array['aprobada','carta','incidente','cerrada']); otra text;
begin
  if y.rol = 'equipo' and not y.transfiere then perform app.falla('No tenés permiso para hacer esto.'); end if;
  if p.estado = 'cerrada' and not (y.rol = 'admin' and p_cambiar is true) then
    perform app.falla('El SWIFT ya está subido' || coalesce((select case when q.id = y.id then ': lo subiste vos' else ': lo subió ' || q.nombre end from app.documentos d join app.perfiles q on q.id = d.subido_por where d.pago_id = p.id and d.tipo = 'swift' and d.vigente limit 1), '') || '. Queda ese.');
  end if;
  if p.estado <> 'cerrada' then perform app.controlar_salida(p); end if;
  -- El mismo archivo en dos operaciones es casi siempre un error, y un cliente vería el SWIFT de otro.
  select app.codigo(o.num) into otra from app.documentos d join app.pagos o on o.id = d.pago_id
    where d.tipo = 'swift' and d.vigente and d.huella <> '' and d.huella = p_documento->>'huella' and o.id <> p.id and o.eliminado is null limit 1;
  if otra is not null then perform app.falla('Ese archivo ya es el SWIFT de ' || otra || '. Fijate de elegir el correcto.'); end if;
  perform app.adjuntar(y, p.id, 'swift', jsonb_build_array(p_documento));
  update app.internos set swift = null, swift_estado = null, swift_inicio = null where pago_id = p.id;
  if p.enviada is null and p.estado <> 'cerrada' then update app.pagos set enviada = now(), enviada_por = y.id where id = p.id returning * into p; end if;
  perform app.anotar(p.id, app.firma(y), case when p.estado = 'cerrada' then 'Cambió el SWIFT' else 'Subió el SWIFT' end, 'cliente');
  if y.rol = 'equipo' then perform app.avisar(null, p.id, 'swift_ok', y.nombre || ' subió el SWIFT'); end if;
  perform app.cerrar(p);
end $$;
create or replace function public.marcar_copiado(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin','equipo']); p app.pagos := app.tomar(y, p_id, array['aprobada','carta','incidente','cerrada'], 'Un pago sin aprobar no se puede copiar.');
begin
  if y.rol = 'equipo' and not y.transfiere then perform app.falla('No tenés permiso para hacer esto.'); end if;
  if p.estado <> 'cerrada' then perform app.controlar_salida(p); end if;
  update app.internos set copiado = now() where pago_id = p.id;
  perform app.anotar(p.id, app.firma(y), case y.rol when 'admin' then 'Copió los datos para el operador' else 'Copió los datos de la transferencia' end, 'admin');
end $$;

-- ---------- configuración ----------
create function public.configurar_persona(p_id uuid, p_permisos jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); c app.perfiles; b boolean[]; t text;
begin
  select * into c from app.perfiles where id = p_id for update;
  if c.id is null or c.rol not in ('cliente','equipo') then perform app.falla('No encontramos a esa persona.'); end if;
  -- El acceso se crea y enseguida se suma al equipo. Un cliente que ya se usó no se puede convertir.
  if c.rol = 'cliente' and (c.creado < now() - interval '10 minutes' or c.ultimo_ingreso is not null or c.puede_abrir or exists (select 1 from app.pagos where cliente_id = c.id) or exists (select 1 from app.movimientos where cliente_id = c.id)
    or exists (select 1 from app.cuenta_corriente where cliente_id = c.id) or exists (select 1 from app.perfiles where cliente_id = c.id)) then perform app.falla('Esa cuenta es de un cliente. Creá un acceso nuevo para tu equipo.'); end if;
  b := array(select coalesce((p_permisos->>k)::boolean, false) from unnest(array['aprueba','transfiere','sigue','cliente','kyc','saldos']) with ordinality u(k, n) order by n);
  update app.perfiles set rol = 'equipo', aprueba = b[1], transfiere = b[2], sigue = b[3], ve_cliente = b[4], ve_kyc = b[5], ve_saldos = b[6] where id = c.id;
  select string_agg(q.t, ', ' order by q.n) into t from unnest(array['aprueba','transfiere','sigue todos los pagos','ve los clientes','ve el KYC','ve los saldos'], b) with ordinality q(t, si, n) where q.si;
  perform app.anotar_cuenta(c.id, y, 'Permisos: ' || coalesce(t, 'ninguno'));
end $$;
create function public.configurar_suplencia(p_aprueba boolean) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']);
begin update app.ajustes set admin_aprueba = coalesce(p_aprueba, false) where id; end $$;
create function public.ver_saldos() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['equipo']);
begin
  if not y.ve_saldos then perform app.falla('No tenés permiso para hacer esto.'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre, 'saldo', app.saldo(c.id), 'esperando', app.esperando_ok(c.id)) order by c.nombre) from app.perfiles c where c.rol = 'cliente' and app.con_ingresos(c.id)), '[]');
end $$;

-- ---------- ajustes a lo que ya existía ----------
select app.parchar('public.eliminar_pago(uuid)', 'y app.perfiles := app.yo();', 'y app.perfiles := app.yo(array[''admin'',''cliente'',''final'']);');
select app.parchar('public.adjuntar_documento(uuid,text,jsonb)', 'if p.carta_ok is null then perform app.falla(''Todavía falta que el cliente confirme la carta de pago.''); end if;', 'perform app.controlar_salida(p);');
select app.parchar('public.confirmar_carta(uuid,timestamptz)', '|| '' confirmó la carta: podés pagar'')', '|| case when app.hay_equipo() then '' confirmó la carta: falta tu OK'' else '' confirmó la carta: podés pagar'' end)');
select app.parchar('public.listar_cuentas()', '''sin_acceso'',', '''permisos'', case when c.rol = ''equipo'' then jsonb_build_object(''aprueba'', c.aprueba, ''transfiere'', c.transfiere, ''sigue'', c.sigue, ''cliente'', c.ve_cliente, ''kyc'', c.ve_kyc, ''saldos'', c.ve_saldos) end, ''sin_acceso'',');
drop function app.parchar(regprocedure, text, text);

do $$
declare f record;
begin
  for f in select p.oid::regprocedure::text s, n.nspname e from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'app' and p.proname = any (array['falta_visto','habilitada','equipo_con','hay_equipo','falta_fondos','puede_aprobar','firma','avisar_equipo','seguir_equipo','esperando_ok','con_ingresos','controlar_salida']))
    or (n.nspname = 'public' and p.proname = any (array['para_ok','dar_ok','avisar_faltante','subir_swift','visto_pago','devolver_al_admin','marcar_enviada','avisar_problema','resolver_problema','configurar_persona','configurar_suplencia','ver_saldos']))
  loop
    execute 'revoke execute on function ' || f.s || ' from public, anon, authenticated';
    if f.e = 'public' then execute 'grant execute on function ' || f.s || ' to authenticated'; end if;
  end loop;
end $$;
