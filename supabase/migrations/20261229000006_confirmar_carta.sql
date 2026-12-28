-- El cliente revisa la carta antes de que salga la plata: la confirma o pide una corrección.
-- Sin esa confirmación no se copian los datos para el operador ni se sube el SWIFT.
alter table app.pagos add column carta_ok timestamptz, add column carta_ok_por text not null default '', add column carta_obs text not null default '';

-- El cliente final ve la carta recién cuando su cliente la confirmó.
create or replace function app.carta_visible(y app.perfiles, p app.pagos) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p.carta_en is not null and (y.rol <> 'final' or (p.ver_carta and p.carta_ok is not null)), false) $$;

create or replace function app.subir_version() returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.monto, new.moneda, new.datos, new.estado, new.eliminado) is distinct from (old.monto, old.moneda, old.datos, old.estado, old.eliminado) then
    new.version := old.version + 1;
  end if;
  -- Si el pago se vuelve a revisar, la confirmación anterior ya no vale.
  if new.estado = 'en_revision' then new.carta_ok := null; new.carta_ok_por := ''; new.carta_obs := ''; end if;
  return new;
end $$;

create or replace function app.resumen(y app.perfiles, p app.pagos) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'codigo', app.codigo(p.num), 'num', p.num, 'monto', p.monto, 'moneda', p.moneda,
    'estado', app.estado_para(y, p), 'beneficiario', coalesce(p.datos->>'beneficiary',''), 'ref', coalesce(p.datos->>'ref',''),
    'cargado', p.cargado, 'aprobado', p.aprobado,
    'carta_en', case when app.carta_visible(y, p) then p.carta_en end,
    'swift_en', case when app.swift_visible(y, p) then p.swift_en end,
    'leyendo', (select i.lectura_estado in ('pendiente','leyendo') from app.internos i where i.pago_id = p.id))
  || case when y.rol = 'final' then '{}'::jsonb else jsonb_build_object(
    'final_id', p.final_id, 'final', (select f.nombre from app.perfiles f where f.id = p.final_id),
    'ver_carta', p.ver_carta, 'ver_swift', p.ver_swift, 'hay_carta', p.carta_en is not null and p.carta_ok is not null, 'carta_ok', p.carta_ok, 'carta_ok_por', p.carta_ok_por, 'carta_obs', p.carta_obs, 'hay_swift', p.estado = 'cerrada') end
  || case when y.rol <> 'admin' then '{}'::jsonb else jsonb_build_object(
    'cliente_id', p.cliente_id, 'cliente', (select c.nombre from app.perfiles c where c.id = p.cliente_id),
    'recibido', p.recibido, 'titular', coalesce(p.datos->>'holderType','dudoso'), 'eliminado', p.eliminado, 'eliminado_por', p.eliminado_por,
    'sociedad_id', p.sociedad_id, 'fecha_envio', p.fecha_envio, 'version', p.version,
    'swift_estado', (select i.swift_estado from app.internos i where i.pago_id = p.id)) end $$;

create or replace function public.mostrar_al_final(p_id uuid, p_que text, p_si boolean) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['cliente']); p app.pagos := app.tomar(y, p_id); f text;
begin
  if p.final_id is null or p_que is null or p_que not in ('carta','swift') or p_si is null then perform app.falla('No se puede hacer esto en este pago.'); end if;
  if (p_que = 'carta' and p.ver_carta = p_si) or (p_que = 'swift' and p.ver_swift = p_si) then return; end if;
  select nombre into f from app.perfiles where id = p.final_id;
  if p_que = 'carta' then update app.pagos set ver_carta = p_si where id = p.id; else update app.pagos set ver_swift = p_si where id = p.id; end if;
  perform app.anotar(p.id, y.nombre, case when p_que = 'swift' then case when p_si then 'Le envió el SWIFT a ' else 'Le quitó el SWIFT a ' end
    else case when p_si then 'Le mostró la carta de pago a ' else 'Le ocultó la carta de pago a ' end end || f, 'cliente');
  perform app.retirar_aviso(p.id, p_que, p.final_id);
  if p_si and (p_que = 'carta' and p.carta_en is not null and p.carta_ok is not null or p_que = 'swift' and p.estado = 'cerrada') then
    perform app.avisar(p.final_id, p.id, p_que, case p_que when 'swift' then 'Ya podés ver el SWIFT' else 'Ya podés ver la carta de pago' end);
  end if;
end $$;

create or replace function public.subir_carta(p_id uuid, p_sociedad uuid, p_fecha date, p_propia boolean default false, p_igual boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['aprobada','cerrada','incidente']); s app.sociedades := app.sociedad(p_sociedad); i app.internos; doc uuid;
begin
  if p.carta_en is not null then perform app.falla('La carta ya está subida.'); end if;
  if p_fecha is null then perform app.falla('Elegí la fecha de envío.'); end if;
  select * into i from app.internos where pago_id = p.id;
  if p_propia then
    if i.carta_propia is null then perform app.falla('Primero subí tu carta.'); end if;
    if i.carta_propia->>'estado' = 'leyendo' and (i.carta_propia->>'inicio')::timestamptz > now() - interval '3 minutes' then perform app.falla('La carta que subiste todavía se está leyendo.'); end if;
    if i.carta_propia->>'estado' is distinct from 'coincide' and p_igual is not true then perform app.falla('La carta que subiste no coincide con lo aprobado.'); end if;
    doc := (i.carta_propia->>'doc')::uuid;
    if i.carta_propia->>'estado' <> 'coincide' then perform app.anotar(p.id, 'Administrador', 'Usó una carta propia que no se pudo leer o no coincide', 'admin'); end if;
  end if;
  update app.pagos set estado = case when estado = 'aprobada' then 'carta' else estado end, sociedad_id = s.id, fecha_envio = p_fecha, carta_en = now(), carta_doc = doc, carta_obs = '',
    carta_ok = case when p.estado = 'aprobada' and i.swift_estado is null then null else carta_ok end, carta_ok_por = case when p.estado = 'aprobada' and i.swift_estado is null then '' else carta_ok_por end,
    carta = case when p_propia then null else app.armar_carta(p, s, p_fecha) end where id = p.id;
  perform app.anotar(p.id, 'Administrador', 'Subió la carta de pago', 'cliente');
  select * into p from app.pagos where id = p.id;
  if p.carta_ok is null then perform app.avisar(p.cliente_id, p.id, 'carta', 'Revisá y confirmá la carta de pago', 'El pago se hace cuando la confirmes.');
  else
    perform app.avisar(p.cliente_id, p.id, 'carta', 'Ya podés ver la carta de pago');
    if p.ver_carta then perform app.avisar_final(p, 'carta', 'Ya podés ver la carta de pago'); end if;
  end if;
end $$;

create or replace function public.quitar_carta(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['carta','cerrada','incidente']);
begin
  if p.carta_en is null then return; end if;
  update app.pagos set estado = case when estado = 'carta' then 'aprobada' else estado end, carta_en = null, carta = null, carta_doc = null, carta_obs = '',
    carta_ok = case when estado = 'carta' then null else carta_ok end, carta_ok_por = case when estado = 'carta' then '' else carta_ok_por end where id = p.id;
  perform app.anotar(p.id, 'Administrador', 'Quitó la carta de pago', 'cliente');
  perform app.retirar_aviso(p.id, 'carta');
end $$;

create or replace function public.adjuntar_documento(p_id uuid, p_tipo text, p_documento jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos; d uuid;
begin
  if p_tipo = 'swift' then p := app.tomar(y, p_id, array['aprobada','carta','incidente']);
    if p.carta_ok is null then perform app.falla('Todavía falta que el cliente confirme la carta de pago.'); end if;
  elsif p_tipo = 'carta' then p := app.tomar(y, p_id, array['aprobada','cerrada','incidente']);
    if p.carta_en is not null then perform app.falla('Primero quitale al cliente la carta actual.'); end if;
  else perform app.falla('Tipo de documento inválido.'); end if;
  d := app.adjuntar(y, p.id, p_tipo, jsonb_build_array(p_documento));
  if p_tipo = 'swift' then
    update app.internos set swift = null, swift_estado = 'leyendo', swift_inicio = now() where pago_id = p.id;
    update app.pagos set estado = case when carta_en is null then 'aprobada' else 'carta' end where id = p.id and estado = 'incidente';
    perform app.anotar(p.id, 'Administrador', 'Subió un archivo como SWIFT', 'admin');
  else
    update app.internos set carta_propia = jsonb_build_object('doc', d, 'estado', 'leyendo', 'inicio', now()) where pago_id = p.id;
    perform app.anotar(p.id, 'Administrador', 'Subió una carta propia', 'admin');
  end if;
  return d;
end $$;

create or replace function public.marcar_copiado(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['aprobada','carta','incidente','cerrada'], 'Un pago sin aprobar no se puede copiar.');
begin
  if p.carta_ok is null then perform app.falla('Todavía falta que el cliente confirme la carta de pago.'); end if;
  update app.internos set copiado = now() where pago_id = p.id;
  perform app.anotar(p.id, 'Administrador', 'Copió los datos para el operador', 'admin');
end $$;

-- p_carta_en identifica la carta que se estaba mirando: si la cambiaron mientras tanto, no se confirma.
create function public.confirmar_carta(p_id uuid, p_carta_en timestamptz) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['cliente','admin']); p app.pagos := app.tomar(y, p_id, array['carta'], 'Esta carta ya no se puede confirmar. Actualizá la pantalla.');
begin
  if p.carta_ok is not null then return; end if;
  if p_carta_en is distinct from p.carta_en then perform app.falla('La carta cambió mientras la mirabas. Revisala de nuevo.'); end if;
  update app.pagos set carta_ok = now(), carta_ok_por = case y.rol when 'admin' then 'Administrador' else y.nombre end, carta_obs = '' where id = p.id returning * into p;
  if y.rol = 'admin' then
    perform app.anotar(p.id, 'Administrador', 'Registró que el cliente confirmó la carta por otro medio', 'cliente');
    perform app.retirar_aviso(p.id, 'carta');
    perform app.avisar(p.cliente_id, p.id, 'carta', 'La carta de pago quedó confirmada', 'La registró el administrador.');
  else
    perform app.anotar(p.id, y.nombre, 'Confirmó la carta y autorizó el pago', 'cliente');
    perform app.avisar(null, p.id, 'carta_ok', y.nombre || ' confirmó la carta: podés pagar');
  end if;
  if p.ver_carta then perform app.avisar_final(p, 'carta', 'Ya podés ver la carta de pago'); end if;
end $$;

create function public.observar_carta(p_id uuid, p_mensaje text) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['cliente']); p app.pagos := app.tomar(y, p_id, array['carta'], 'Esta carta ya no se puede corregir. Actualizá la pantalla.');
begin
  if p.carta_ok is not null then perform app.falla('Ya confirmaste esta carta. Si hay un error, avisale al administrador ahora.'); end if;
  if length(btrim(coalesce(p_mensaje,''))) < 5 then perform app.falla('Escribí qué hay que corregir.'); end if;
  update app.pagos set carta_obs = left(btrim(p_mensaje),500) where id = p.id;
  perform app.anotar(p.id, y.nombre, 'Pidió corregir la carta: ' || left(btrim(p_mensaje),500), 'cliente');
  perform app.avisar(null, p.id, 'carta_obs', y.nombre || ' pide corregir la carta', p_mensaje);
end $$;
revoke execute on function public.confirmar_carta(uuid, timestamptz), public.observar_carta(uuid, text) from public, anon, authenticated;
grant execute on function public.confirmar_carta(uuid, timestamptz), public.observar_carta(uuid, text) to authenticated;
