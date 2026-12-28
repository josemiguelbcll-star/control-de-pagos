-- Solo para las funciones del servidor (clave secreta). El navegador no las puede llamar.

create function public.srv_ingreso(p_usuario text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c app.perfiles; e text;
begin
  select * into c from app.perfiles where usuario = lower(btrim(coalesce(p_usuario,''))) for update;
  if c.id is null then return null; end if;
  -- Cuenta el intento antes de comprobar la clave, para que probar en paralelo no sirva.
  if c.rol = 'admin' then
    if c.bloqueado_hasta > now() then return null; end if;
    update app.perfiles set intentos = case when intentos >= 5 then 1 else intentos + 1 end, bloqueado_hasta = case when intentos + 1 >= 5 and intentos < 5 then now() + interval '15 minutes' end where id = c.id;
  else
    if c.intentos >= 5 then return null; end if;
    update app.perfiles set intentos = intentos + 1 where id = c.id;
    if c.intentos + 1 = 5 then insert into app.historial_cuentas (perfil_id, quien, accion) values (c.id, 'Sistema', 'Quinto intento seguido: si falla, el acceso queda bloqueado'); end if;
  end if;
  select email into e from auth.users where id = c.id;
  return jsonb_build_object('id', c.id, 'correo', e);
end $$;

create function public.srv_ingreso_ok(p_id uuid) returns boolean language plpgsql security definer set search_path = '' as $$
declare c app.perfiles; d app.perfiles;
begin
  update app.perfiles set intentos = 0, bloqueado_hasta = null where id = p_id returning * into c;
  if c.rol = 'final' then select * into d from app.perfiles where id = c.cliente_id; end if;
  if not c.activo or (c.rol = 'final' and not (d.activo and d.puede_abrir)) then return false; end if;
  update app.perfiles set ultimo_ingreso = now() where id = p_id;
  insert into app.historial_cuentas (perfil_id, quien, accion) values (p_id, c.nombre, 'Ingresó');
  return true;
end $$;

-- El intento no llegó a comprobarse (por ejemplo, el servicio de ingreso estaba saturado): no cuenta.
create function public.srv_ingreso_anular(p_id uuid) returns void language sql security definer set search_path = '' as $$
  update app.perfiles set intentos = greatest(intentos - 1, 0), bloqueado_hasta = null where id = p_id $$;

create function public.srv_crear_perfil(p_id uuid, p_quien uuid, p_nombre text, p_contacto text, p_usuario text, p_debe boolean) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles;
begin
  select * into y from app.perfiles where id = p_quien;
  if y.id is null or y.rol = 'final' then perform app.falla('No autorizado.'); end if;
  insert into app.perfiles (id, rol, cliente_id, nombre, contacto, usuario, debe_cambiar)
  values (p_id, case y.rol when 'admin' then 'cliente' else 'final' end, case y.rol when 'cliente' then y.id end, btrim(p_nombre), left(btrim(coalesce(p_contacto,'')),200), p_usuario, p_debe);
  perform app.anotar_cuenta(p_id, y, 'Creó el acceso');
end $$;

-- Primer administrador. Solo funciona si todavía no hay ninguno.
create function public.srv_crear_admin(p_id uuid, p_nombre text, p_usuario text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from app.perfiles where rol = 'admin') then perform app.falla('Ya existe un administrador.'); end if;
  insert into app.perfiles (id, rol, nombre, usuario, debe_cambiar) values (p_id, 'admin', p_nombre, lower(p_usuario), true);
end $$;

create function public.srv_clave_cambiada(p_id uuid, p_quien uuid, p_debe boolean) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles;
begin
  select * into y from app.perfiles where id = p_quien;
  update app.perfiles set debe_cambiar = p_debe, intentos = 0, bloqueado_hasta = null, valido_desde = date_trunc('second', now()) where id = p_id;
  delete from auth.sessions where user_id = p_id;
  insert into app.historial_cuentas (perfil_id, quien, accion) values (p_id, case when y.rol = 'admin' then 'Administrador' else y.nombre end, case when p_id = p_quien then 'Cambió su contraseña' else 'Le cambió la contraseña' end);
end $$;

-- Reserva la lectura: si dos pantallas la piden a la vez, corre una sola.
create function public.srv_tomar_lectura(p_id uuid, p_reintento boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update app.internos i set lectura_estado = 'leyendo', lectura_inicio = now(), lectura_error = '' from app.pagos p
  where i.pago_id = p_id and p.id = p_id and p.eliminado is null and p.estado in ('por_enviar','corregir','en_revision','observada')
    and (i.lectura_estado = 'pendiente' or (p_reintento and i.lectura_estado in ('error','ok') and not i.corregido) or (i.lectura_estado = 'leyendo' and i.lectura_inicio < now() - interval '3 minutes'));
  get diagnostics n = row_count;
  if n = 0 then return null; end if;
  return (select jsonb_build_object('inicio', (select lectura_inicio from app.internos where pago_id = p_id),
    'documentos', jsonb_agg(jsonb_build_object('id', id, 'ruta', ruta, 'nombre', nombre, 'mime', mime) order by subido, id)) from app.documentos where pago_id = p_id and tipo = 'origen' and vigente);
end $$;

-- p_inicio identifica la lectura: si mientras tanto el cliente reemplazó el archivo, este resultado se descarta.
create function public.srv_guardar_lectura(p_id uuid, p_inicio timestamptz, p_lectura jsonb, p_dudas text[], p_error text default null) returns boolean language plpgsql security definer set search_path = '' as $$
declare i app.internos; e text;
begin
  select estado into e from app.pagos where id = p_id for update;
  select * into i from app.internos where pago_id = p_id for update;
  if i.lectura_estado <> 'leyendo' or i.lectura_inicio is distinct from p_inicio then return false; end if;
  if p_error is not null or p_lectura is null then
    update app.internos set lectura_estado = 'error', lectura_error = left(coalesce(p_error,'No se pudo leer el documento.'),300) where pago_id = p_id;
    return true;
  end if;
  update app.internos set lectura = p_lectura, dudas = coalesce(p_dudas,'{}'), lectura_estado = 'ok', lectura_error = '' where pago_id = p_id;
  if e in ('por_enviar','corregir','en_revision','observada') and not i.corregido then update app.pagos set datos = app.sanear(p_lectura) where id = p_id; end if;
  return true;
end $$;

create function public.srv_documento(p_doc uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', d.id, 'pago_id', d.pago_id, 'tipo', d.tipo, 'ruta', d.ruta, 'nombre', d.nombre, 'mime', d.mime) from app.documentos d where d.id = p_doc and d.vigente and d.tipo in ('swift','carta') $$;

create function public.srv_guardar_comprobante(p_doc uuid, p_lectura jsonb, p_error text default null) returns text language plpgsql security definer set search_path = '' as $$
declare d app.documentos; p app.pagos; i app.internos; c jsonb; r text;
begin
  select * into d from app.documentos where id = p_doc;
  select * into p from app.pagos where id = d.pago_id for update;
  select * into i from app.internos where pago_id = p.id for update;
  if d.id is null or not exists (select 1 from app.documentos where id = p_doc and vigente) or p.eliminado is not null then return 'descartado'; end if;
  r := case when p_error is not null or p_lectura is null then 'error' else 'ok' end;
  if r = 'ok' then c := app.comparar(p, p_lectura); r := case when app.todo_ok(c) then 'coincide' else 'difiere' end; end if;
  if d.tipo = 'carta' then
    if i.carta_propia->>'doc' is distinct from d.id::text or i.carta_propia->>'estado' <> 'leyendo' then return 'descartado'; end if;
    update app.internos set carta_propia = carta_propia || jsonb_build_object('estado', r, 'comparacion', c) where pago_id = p.id;
    return r;
  end if;
  if i.swift_estado is distinct from 'leyendo' or p.estado not in ('aprobada','carta') then return 'descartado'; end if;
  update app.internos set swift = case when p_lectura is null then null else p_lectura || jsonb_build_object('comparacion', c) end, swift_estado = r where pago_id = p.id;
  if r = 'coincide' then
    perform app.anotar(p.id, 'Sistema', 'El SWIFT está subido y coincide con lo aprobado', 'cliente');
    perform app.cerrar(p);
  elsif r = 'difiere' then
    update app.pagos set estado = 'incidente' where id = p.id;
    perform app.anotar(p.id, 'Sistema', 'El SWIFT no coincide en: ' || (select string_agg(x->>'campo', ', ') from jsonb_array_elements(c) x where not (x->>'ok')::boolean), 'admin');
    perform app.avisar(null, p.id, 'incidente', 'El SWIFT no coincide con lo aprobado');
  end if;
  return r;
end $$;

create function public.srv_kyc_guardar(p_nombre text, p_ficha jsonb) returns void language sql security definer set search_path = '' as $$
  insert into app.kyc (clave, nombre, ficha) select app.norma(p_nombre), left(p_nombre,300), p_ficha where app.norma(p_nombre) <> ''
  on conflict (clave) do update set nombre = excluded.nombre, ficha = excluded.ficha, en = now() $$;

-- ---------- permisos ----------
do $$
declare f record;
begin
  revoke execute on all functions in schema app from public;
  for f in select p.oid::regprocedure::text as s, p.proname as n from pg_proc p join pg_namespace x on x.oid = p.pronamespace
    where x.nspname = 'public' and p.proowner = (select oid from pg_roles where rolname = current_user)
      and p.proname = any (array['yo','listar_pagos','ver_pago','enviar_pago','cambiar_monto','enviar_a_aprobacion','devolver_al_final','mostrar_al_final','eliminar_pago','restaurar_pago','modificar_pago','aprobar_pago','devolver_pago','rechazar_pago','volver_a_revision','previsualizar_carta','subir_carta','quitar_carta','adjuntar_documento','descartar_carta','aceptar_swift','marcar_copiado','exportar_pagos','listar_sociedades','guardar_sociedad','listar_novedades','leer_novedades','listar_cuentas','editar_cuenta','cambiar_acceso','autorizar_cuenta',
        'srv_ingreso','srv_ingreso_ok','srv_ingreso_anular','srv_crear_perfil','srv_crear_admin','srv_clave_cambiada','srv_tomar_lectura','srv_guardar_lectura','srv_documento','srv_guardar_comprobante','srv_kyc_guardar'])
  loop
    execute 'revoke execute on function ' || f.s || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f.s || ' to ' || case when f.n like 'srv\_%' then 'service_role' else 'authenticated' end;
  end loop;
end $$;

grant usage on schema app to authenticated;
grant execute on function app.puede_ver_archivo(text), app.puede_subir_archivo(text) to authenticated;

-- ---------- archivos ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('documentos', 'documentos', false, 20971520, array[
  'application/pdf','image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif','text/plain','text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do nothing;
create policy "subir a la carpeta propia" on storage.objects for insert to authenticated with check (bucket_id = 'documentos' and app.puede_subir_archivo(name));
create policy "ver solo lo permitido" on storage.objects for select to authenticated using (bucket_id = 'documentos' and app.puede_ver_archivo(name));
