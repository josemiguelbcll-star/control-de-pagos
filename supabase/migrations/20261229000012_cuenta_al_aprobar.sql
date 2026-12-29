-- La carta ya no dice de qué cuenta ni de qué empresa sale el dinero. Eso lo elige quien aprueba la transferencia.
-- Las cartas que ya se subieron quedan como estaban.
create or replace function app.armar_carta(p app.pagos, s app.sociedades, f date) returns jsonb language plpgsql stable set search_path = '' as $$
declare d jsonb := p.datos; bic text := app.limpio(p.datos->>'swift');
begin
  return jsonb_build_object('codigo', app.codigo(p.num), 'empresa', '', 'secciones', jsonb_build_array(
    jsonb_build_object('titulo','Información de la transferencia','filas', jsonb_build_array(
      jsonb_build_array('Tipo de transferencia bancaria', p.moneda || ' international wire'),
      jsonb_build_array('Fecha de envío', to_char(f, 'MM/DD/YYYY')),
      jsonb_build_array('Cantidad', to_char(p.monto, 'FM999,999,999,990.00')),
      jsonb_build_array('Moneda', p.moneda),
      jsonb_build_array('Estado', 'Programada'))),
    jsonb_build_object('titulo','Información del destinatario','filas',
      jsonb_build_array(
        jsonb_build_array('Tipo de identificación del banco','SWIFT'),
        jsonb_build_array('Identificación bancaria', bic),
        jsonb_build_array('Nombre del banco', d->>'bank'),
        jsonb_build_array('Ciudad/Pueblo', d->>'bankCity'),
        jsonb_build_array('País', d->>'bankCountry'),
        jsonb_build_array('Cuenta del destinatario (Si corresponde, introduzca el IBAN)', d->>'account'))
      || case when coalesce(d->>'bankCode','') <> '' then jsonb_build_array(jsonb_build_array('Bank Code', d->>'bankCode')) else '[]'::jsonb end
      || case when coalesce(d->>'intermediary','') <> '' then jsonb_build_array(jsonb_build_array('Banco intermediario', d->>'intermediary')) else '[]'::jsonb end
      || jsonb_build_array(
        jsonb_build_array('Nombre del destinatario', d->>'beneficiary'),
        jsonb_build_array('Calle', coalesce(nullif(d->>'street',''), d->>'address')),
        jsonb_build_array('Localidad', d->>'city'),
        jsonb_build_array('Estado/Provincia', d->>'province'),
        jsonb_build_array('País', d->>'country')))));
end $$;

-- Anita es el sistema de gestión: ahí cada cliente tiene una cuenta comitente, y quien transfiere carga el pago en esa cuenta.
alter table app.perfiles add column anita text not null default '';

create function app.nombre_cuenta(p_id uuid) returns text language sql stable security definer set search_path = '' as $$
  select case when cuenta <> '' then cuenta || ', ' else '' end || nombre from app.sociedades where id = p_id $$;

-- Solo las cuentas en uso, para quien aprueba o transfiere. La lista completa sigue siendo del administrador.
create function public.cuentas_para_pagar() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin','equipo']);
begin
  if y.rol = 'equipo' and not (y.aprueba or y.transfiere) then perform app.falla('No tenés permiso para hacer esto.'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre, 'cuenta', cuenta, 'activa', activa) order by creado, nombre, cuenta) from app.sociedades where activa), '[]');
end $$;

-- La elige el administrador si nadie de su equipo aprueba, o para corregirla después de la aprobación.
-- Quien transfiere también la puede cambiar cuando ya está aprobada: se entera el administrador y quien aprueba.
create or replace function public.elegir_sociedad(p_id uuid, p_sociedad uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin','equipo']); p app.pagos := app.tomar(y, p_id, array['carta','incidente']); s app.sociedades := app.sociedad(p_sociedad); antes text;
begin
  if y.rol = 'equipo' and not (y.transfiere and app.habilitada(p)) then perform app.falla('No tenés permiso para hacer esto.'); end if;
  if p.carta_ok is null then perform app.falla('Se elige cuando el cliente confirma la carta.'); end if;
  if p.enviada is not null then perform app.falla('La transferencia ya está hecha: la cuenta no se puede cambiar.'); end if;
  if p.visto is null and exists (select 1 from app.equipo_con('aprueba')) then perform app.falla('La cuenta se elige al aprobar la transferencia.'); end if;
  if p.sociedad_id is not distinct from s.id then return; end if;
  antes := app.nombre_cuenta(p.sociedad_id);
  update app.pagos set sociedad_id = s.id where id = p.id;
  perform app.anotar(p.id, app.firma(y), case when antes is null then 'Eligió pagar desde ' else 'Cambió la cuenta que paga, de ' || antes || ' a ' end || app.nombre_cuenta(s.id), 'admin');
  if y.rol = 'equipo' then
    perform app.avisar(q, p.id, 'cuenta', y.nombre || ' cambió la cuenta que paga', 'De ' || coalesce(antes, 'sin elegir') || ' a ' || app.nombre_cuenta(s.id) || '.') from (select null::uuid q union all select e from app.equipo_con('aprueba') e where e <> y.id) a;
  elsif app.habilitada(p) then perform app.avisar_equipo('transfiere', p.id, 'cuenta', 'Cambió la cuenta de una transferencia', 'Ahora sale de ' || app.nombre_cuenta(s.id) || '.'); end if;
end $$;

drop function public.visto_pago(uuid, int);
create function public.visto_pago(p_id uuid, p_version int, p_sociedad uuid default null) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin','equipo']); p app.pagos := app.tomar(y, p_id, array['carta','incidente']); s app.sociedades; dice text;
begin
  if not app.puede_aprobar(y) then perform app.falla('No tenés permiso para hacer esto.'); end if;
  if p.visto is not null then perform app.falla('Esta transferencia ya está aprobada.'); end if;
  if not app.falta_visto(p) then perform app.falla('Primero falta el OK de fondos.'); end if;
  if p_version is distinct from p.version then perform app.falla('El pago cambió mientras lo mirabas. Revisalo de nuevo antes de aprobar.'); end if;
  if p_sociedad is null then perform app.falla('Elegí de qué cuenta sale.'); end if;
  s := app.sociedad(p_sociedad);
  -- Solo las cartas anteriores a este cambio nombran a la empresa que paga.
  dice := nullif(p.carta->>'empresa', '');
  if dice = s.nombre then dice := null; end if;
  update app.pagos set visto = now(), visto_por = y.id, sociedad_id = s.id where id = p.id;
  perform app.anotar(p.id, app.firma(y), 'Aprobó la transferencia. Sale de ' || app.nombre_cuenta(s.id) || coalesce('. La carta que confirmó el cliente dice ' || dice, ''), 'admin');
  if y.rol = 'equipo' then perform app.avisar(null, p.id, 'visto', y.nombre || ' aprobó la transferencia', 'Sale de ' || app.nombre_cuenta(s.id) || '.' || coalesce(' La carta dice ' || dice || '.', '')); end if;
end $$;

create or replace function app.controlar_salida(p app.pagos) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p.carta_ok is null then perform app.falla('Todavía falta que el cliente confirme la carta de pago.'); end if;
  if app.falta_fondos(p) then perform app.falla('Primero falta tu OK para transferir.'); end if;
  if app.falta_visto(p) then perform app.falla('Todavía falta la segunda aprobación.'); end if;
  if p.problema <> '' then perform app.falla('Esta transferencia está frenada por un problema. Primero hay que resolverlo.'); end if;
  if p.sociedad_id is null then perform app.falla('Primero elegí de qué cuenta sale.'); end if;
end $$;

-- Cambia un pedazo de una función existente. Corta si no encuentra exactamente uno.
do $do$
declare c record; d text;
begin
  for c in select * from (values
    ('public.previsualizar_carta(uuid,uuid,date)', 'app.armar_carta(p, app.sociedad(p_sociedad), p_fecha)', 'app.armar_carta(p, null, p_fecha)'),
    ('public.subir_carta(uuid,uuid,date,boolean,boolean)', '; s app.sociedades := app.sociedad(p_sociedad); i app.internos', '; i app.internos'),
    ('public.subir_carta(uuid,uuid,date,boolean,boolean)', 'sociedad_id = s.id, ', ''),
    ('public.subir_carta(uuid,uuid,date,boolean,boolean)', 'app.armar_carta(p, s, p_fecha)', 'app.armar_carta(p, null, p_fecha)'),
    ('public.dar_ok(uuid[],boolean)', 'ya tiene tu OK.''); end if;', 'ya tiene tu OK.''); end if;
    if not v and p.sociedad_id is null then perform app.falla(app.codigo(p.num) || '': primero elegí de qué cuenta sale, en el pago.''); end if;'),
    ('app.resumen(app.perfiles,app.pagos)', '''sociedad'', (select s.nombre || case when s.cuenta <> '''' then '' ('' || s.cuenta || '')'' else '''' end from app.sociedades s where s.id = p.sociedad_id)',
      '''sociedad'', case when app.habilitada(p) or p.estado = ''cerrada'' then (select s.nombre from app.sociedades s where s.id = p.sociedad_id) end, ''sociedad_cuenta'', case when app.habilitada(p) or p.estado = ''cerrada'' then (select s.cuenta from app.sociedades s where s.id = p.sociedad_id) end,
      ''sociedad_id'', case when (y.aprueba and coalesce(p.carta->>''empresa'','''') <> '''') or (y.transfiere and app.habilitada(p)) then p.sociedad_id end, ''anita'', case when y.transfiere and (app.habilitada(p) or p.estado = ''cerrada'') then (select c.anita from app.perfiles c where c.id = p.cliente_id) end'),
    ('app.resumen(app.perfiles,app.pagos)', '''sociedad_id'', p.sociedad_id, ''nota_equipo''', '''sociedad_id'', p.sociedad_id, ''anita'', (select c.anita from app.perfiles c where c.id = p.cliente_id), ''nota_equipo'''),
    ('public.listar_cuentas()', '''permisos'', case', '''anita'', case when y.rol = ''admin'' then c.anita end, ''permisos'', case')) v(f, a, b)
  loop
    d := pg_get_functiondef(c.f::regprocedure);
    if length(d) - length(replace(d, c.a, '')) <> length(c.a) then raise exception 'No se pudo cambiar %: %', c.f, c.a; end if;
    execute replace(d, c.a, c.b);
  end loop;
end $do$;

create function public.configurar_anita(p_id uuid, p_cuenta text) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); c app.perfiles; n text := btrim(coalesce(p_cuenta, ''));
begin
  select * into c from app.perfiles where id = p_id and rol = 'cliente' for update;
  if c.id is null then perform app.falla('No encontramos a ese cliente.'); end if;
  if n !~ '^[0-9A-Za-z./-]{0,20}$' then perform app.falla('Escribí solo el número de la cuenta comitente.'); end if;
  if n = c.anita then return; end if;
  if n <> '' and exists (select 1 from app.perfiles where anita = n and id <> c.id) then perform app.falla('Esa cuenta comitente ya es de ' || (select nombre from app.perfiles where anita = n and id <> c.id limit 1) || '.'); end if;
  update app.perfiles set anita = n where id = c.id;
  perform app.anotar_cuenta(c.id, y, 'Cuenta comitente en Anita: ' || coalesce(nullif(n, ''), 'sin cargar') || case when c.anita <> '' then ' (antes ' || c.anita || ')' else '' end);
end $$;

revoke execute on function public.configurar_anita(uuid, text), app.nombre_cuenta(uuid), public.cuentas_para_pagar(), public.visto_pago(uuid, int, uuid) from public, anon, authenticated;
grant execute on function public.configurar_anita(uuid, text), public.cuentas_para_pagar(), public.visto_pago(uuid, int, uuid) to authenticated;
