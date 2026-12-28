-- Lo que puede llamar el navegador. Cada función valida sesión, rol y estado antes de tocar nada.

create function public.yo() returns jsonb language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(null, true);
begin
  return jsonb_build_object('id', y.id, 'rol', y.rol, 'nombre', y.nombre, 'usuario', y.usuario, 'puede_abrir', y.puede_abrir, 'debe_cambiar', y.debe_cambiar,
    'segundo_factor', y.rol = 'admin' and (select exige_segundo_factor from app.ajustes) and coalesce(auth.jwt()->>'aal','') <> 'aal2',
    'de', (select nombre from app.perfiles where id = y.cliente_id));
end $$;

create function public.listar_pagos() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo();
begin
  return coalesce((select jsonb_agg(app.resumen(y, p) order by p.num) from app.pagos p where app.alcanza(y, p)), '[]');
end $$;

create function public.ver_pago(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo(); p app.pagos; i app.internos; r jsonb;
begin
  select * into p from app.pagos where id = p_id;
  if p.id is null or not app.alcanza(y, p) then perform app.falla('No encontramos ese pago.'); end if;
  select * into i from app.internos where pago_id = p.id;
  r := app.resumen(y, p) || jsonb_build_object(
    'datos', case when y.rol = 'admin' then p.datos else p.datos - 'holderType' end,
    'mensaje', case y.rol when 'final' then case when p.estado = 'corregir' then p.mensaje_final else '' end
                          else case when p.estado in ('observada','rechazada') then p.mensaje_cliente else '' end end,
    'mensaje_final', case when y.rol = 'cliente' and p.estado = 'corregir' then p.mensaje_final else '' end,
    'carta', case when app.carta_visible(y, p) then p.carta end,
    'documentos', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'tipo', d.tipo, 'nombre', d.nombre, 'ruta', d.ruta, 'mime', d.mime, 'subido', d.subido,
          'publicado', d.tipo = 'carta' and p.carta_doc = d.id) order by d.subido)
        from app.documentos d where d.pago_id = p.id and d.vigente and (y.rol = 'admin' or case d.tipo when 'origen' then true when 'carta' then p.carta_doc = d.id and app.carta_visible(y, p) else app.swift_visible(y, p) end)), '[]'),
    'historial', coalesce((select jsonb_agg(jsonb_build_object('en', h.en, 'quien', h.quien, 'accion', h.accion, 'interno', h.alcance = 'admin') order by h.id)
        from app.historial h where h.pago_id = p.id and (y.rol = 'admin' or h.alcance = 'todos' or (y.rol = 'cliente' and h.alcance = 'cliente'))), '[]'));
  if y.rol = 'admin' then
    r := r || jsonb_build_object('interno', jsonb_build_object(
      'lectura', i.lectura, 'dudas', to_jsonb(i.dudas), 'lectura_estado', i.lectura_estado, 'lectura_error', i.lectura_error, 'corregido', i.corregido,
      'demorada', i.lectura_estado = 'pendiente' or (i.lectura_estado = 'leyendo' and i.lectura_inicio < now() - interval '3 minutes'),
      'monto_antes', i.monto_antes, 'moneda_antes', i.moneda_antes, 'monto_por', i.monto_por, 'swift', i.swift, 'swift_estado', i.swift_estado,
      'swift_demorado', i.swift_estado = 'leyendo' and i.swift_inicio < now() - interval '3 minutes', 'carta_propia', i.carta_propia, 'copiado', i.copiado,
      'faltas', to_jsonb(app.faltas(p.datos)), 'antecedentes', app.antecedentes(p),
      'kyc', (select k.ficha || jsonb_build_object('en', k.en) from app.kyc k where k.clave = app.norma(p.datos->>'beneficiary') and k.clave <> '')));
  end if;
  return r;
end $$;

-- ---------- carga ----------
create function public.enviar_pago(p_monto numeric, p_moneda text, p_documentos jsonb, p_final uuid default null, p_reemplaza uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['cliente','final']); p app.pagos; f app.perfiles; est text;
begin
  if p_monto is null or p_monto <= 0 or p_monto >= 1000000000 then perform app.falla('Escribí un monto válido.'); end if;
  if p_moneda is null or p_moneda not in ('USD','EUR') then perform app.falla('Elegí USD o EUR.'); end if;
  if (select count(*) from app.documentos where subido_por = y.id and subido > now() - interval '1 day') >= 150 then perform app.falla('Llegaste al límite de cargas por día. Consultá con quien te dio el acceso.'); end if;
  est := case when y.rol = 'final' then 'por_enviar' else 'en_revision' end;
  if p_reemplaza is not null then
    p := app.tomar(y, p_reemplaza, case when y.rol = 'final' then array['corregir'] else array['observada'] end, 'Este pago ya no se puede corregir.');
    update app.pagos set monto = round(p_monto,2), moneda = p_moneda, estado = est, datos = '{}', mensaje_cliente = '', mensaje_final = '' where id = p.id returning * into p;
    update app.internos set lectura = null, dudas = '{}', lectura_estado = 'pendiente', lectura_error = '', corregido = false, monto_antes = null, moneda_antes = null, monto_por = null where pago_id = p.id;
    perform app.anotar(p.id, y.nombre, 'Corrigió y reenvió el pago', 'todos');
    if y.rol = 'final' then perform app.avisar(p.cliente_id, p.id, 'nuevo', y.nombre || ' corrigió su pago');
    else perform app.avisar(null, p.id, 'nuevo', y.nombre || ' corrigió su pago'); end if;
  else
    if y.rol = 'cliente' and p_final is not null then
      select * into f from app.perfiles where id = p_final and cliente_id = y.id;
      if f.id is null then perform app.falla('Ese cliente final no es tuyo.'); end if;
    end if;
    insert into app.pagos (cliente_id, final_id, creado_por, monto, moneda, estado, recibido)
    values (coalesce(y.cliente_id, y.id), case when y.rol = 'final' then y.id else f.id end, y.id, round(p_monto,2), p_moneda, est, case when y.rol = 'cliente' then now() end)
    returning * into p;
    insert into app.internos (pago_id) values (p.id);
    perform app.anotar(p.id, y.nombre, 'Envió el pago', 'todos');
    if y.rol = 'final' then perform app.avisar(p.cliente_id, p.id, 'nuevo', y.nombre || ' cargó un pago');
    else
      perform app.avisar(null, p.id, 'nuevo', 'Nuevo pago de ' || y.nombre);
      perform app.avisar_final(p, 'nuevo', y.nombre || ' cargó un pago tuyo');
    end if;
  end if;
  perform app.adjuntar(y, p.id, 'origen', p_documentos);
  return jsonb_build_object('id', p.id, 'codigo', app.codigo(p.num));
end $$;

create function public.cambiar_monto(p_id uuid, p_monto numeric, p_moneda text) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['cliente','final']); p app.pagos; t text;
begin
  p := app.tomar(y, p_id, case when y.rol = 'final' then array['por_enviar','corregir'] else array['por_enviar','en_revision','observada'] end, 'Este pago ya no se puede editar.');
  if p_monto is null or p_monto <= 0 or p_monto >= 1000000000 or p_moneda is null or p_moneda not in ('USD','EUR') then perform app.falla('Escribí un monto válido.'); end if;
  if round(p_monto,2) = p.monto and p_moneda = p.moneda then perform app.falla('Es el mismo monto que ya está cargado.'); end if;
  t := 'Antes ' || app.importe(p.monto, p.moneda) || ', ahora ' || app.importe(round(p_monto,2), p_moneda);
  if p.recibido is not null then
    update app.internos set monto_antes = p.monto, moneda_antes = p.moneda, monto_por = y.nombre where pago_id = p.id;
  end if;
  update app.pagos set monto = round(p_monto,2), moneda = p_moneda, estado = case estado when 'observada' then 'en_revision' when 'corregir' then 'por_enviar' else estado end,
    mensaje_cliente = '', mensaje_final = '' where id = p.id;
  perform app.anotar(p.id, y.nombre, 'Cambió el monto. ' || t, 'todos');
  if y.rol = 'final' then perform app.avisar(p.cliente_id, p.id, 'monto', y.nombre || ' cambió el monto', t);
  else
    if p.estado <> 'por_enviar' then perform app.avisar(null, p.id, 'monto', y.nombre || ' cambió el monto', t); end if;
    perform app.avisar_final(p, 'monto', 'Cambió el monto de tu pago', t);
  end if;
end $$;

create function public.enviar_a_aprobacion(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['cliente']); p app.pagos := app.tomar(y, p_id, array['por_enviar']);
begin
  update app.pagos set estado = 'en_revision', recibido = now(), mensaje_final = '' where id = p.id;
  perform app.anotar(p.id, y.nombre, 'Lo envió a aprobación', 'todos');
  perform app.avisar(null, p.id, 'nuevo', 'Nuevo pago de ' || y.nombre, 'De su cliente ' || (select nombre from app.perfiles where id = p.final_id));
end $$;

create function public.devolver_al_final(p_id uuid, p_mensaje text) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['cliente']); p app.pagos := app.tomar(y, p_id, array['por_enviar','observada']);
begin
  if p.final_id is null then perform app.falla('Este pago no es de un cliente final.'); end if;
  if length(btrim(coalesce(p_mensaje,''))) < 5 then perform app.falla('Escribí qué tiene que corregir.'); end if;
  update app.pagos set estado = 'corregir', mensaje_final = left(btrim(p_mensaje),500), mensaje_cliente = '' where id = p.id;
  perform app.anotar(p.id, y.nombre, 'Lo devolvió para corregir: ' || left(btrim(p_mensaje),500), 'todos');
  perform app.avisar(p.final_id, p.id, 'corregir', 'Tenés que corregir tu pago', p_mensaje);
end $$;

create function public.mostrar_al_final(p_id uuid, p_que text, p_si boolean) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['cliente']); p app.pagos := app.tomar(y, p_id); f text;
begin
  if p.final_id is null or p_que is null or p_que not in ('carta','swift') or p_si is null then perform app.falla('No se puede hacer esto en este pago.'); end if;
  if (p_que = 'carta' and p.ver_carta = p_si) or (p_que = 'swift' and p.ver_swift = p_si) then return; end if;
  select nombre into f from app.perfiles where id = p.final_id;
  if p_que = 'carta' then update app.pagos set ver_carta = p_si where id = p.id; else update app.pagos set ver_swift = p_si where id = p.id; end if;
  perform app.anotar(p.id, y.nombre, case when p_que = 'swift' then case when p_si then 'Le envió el SWIFT a ' else 'Le quitó el SWIFT a ' end
    else case when p_si then 'Le mostró la carta de pago a ' else 'Le ocultó la carta de pago a ' end end || f, 'cliente');
  perform app.retirar_aviso(p.id, p_que, p.final_id);
  if p_si and (p_que = 'carta' and p.carta_en is not null or p_que = 'swift' and p.estado = 'cerrada') then
    perform app.avisar(p.final_id, p.id, p_que, case p_que when 'swift' then 'Ya podés ver el SWIFT' else 'Ya podés ver la carta de pago' end);
  end if;
end $$;

create function public.eliminar_pago(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(); p app.pagos;
begin
  p := app.tomar(y, p_id, case y.rol when 'admin' then null when 'cliente' then array['por_enviar','corregir','en_revision','observada','rechazada'] else array['por_enviar','corregir','rechazada'] end,
    'El pago ya fue aprobado: solo el administrador puede eliminarlo.');
  update app.pagos set eliminado = now(), eliminado_por = case y.rol when 'admin' then 'Administrador' else y.nombre end where id = p.id;
  perform app.anotar(p.id, case y.rol when 'admin' then 'Administrador' else y.nombre end, 'Eliminó la operación', 'todos');
  if y.rol = 'admin' then
    perform app.avisar(p.cliente_id, p.id, 'eliminado', 'El administrador eliminó un pago', app.codigo(p.num) || ', ' || app.importe(p.monto, p.moneda));
    perform app.avisar_final(p, 'eliminado', 'Se eliminó tu pago', app.codigo(p.num) || ', ' || app.importe(p.monto, p.moneda));
  elsif y.rol = 'final' then perform app.avisar(p.cliente_id, p.id, 'eliminado', y.nombre || ' eliminó su pago', app.codigo(p.num) || ', ' || app.importe(p.monto, p.moneda));
  else
    if p.recibido is not null and p.estado not in ('por_enviar','corregir') then perform app.avisar(null, p.id, 'eliminado', y.nombre || ' eliminó un pago', app.codigo(p.num) || ', ' || app.importe(p.monto, p.moneda)); end if;
    perform app.avisar_final(p, 'eliminado', 'Se eliminó tu pago', app.codigo(p.num) || ', ' || app.importe(p.monto, p.moneda));
  end if;
end $$;

-- ---------- administrador ----------
create function public.restaurar_pago(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos;
begin
  select * into p from app.pagos where id = p_id for update;
  if p.id is null or p.eliminado is null or not app.alcanza(y, p) then perform app.falla('No encontramos ese pago eliminado.'); end if;
  update app.pagos set eliminado = null, eliminado_por = null where id = p.id;
  perform app.anotar(p.id, 'Administrador', 'Restauró la operación', 'todos');
end $$;

create function public.modificar_pago(p_id uuid, p_monto numeric, p_moneda text, p_datos jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['en_revision','aprobada'], 'Este pago ya no se puede modificar. Si la carta está subida, quitásela primero al cliente.');
  n jsonb := app.sanear(p_datos); cambios text; t text; mo boolean;
begin
  if p_monto is null or p_monto <= 0 or p_monto >= 1000000000 or p_moneda is null or p_moneda not in ('USD','EUR') then perform app.falla('Escribí un monto válido, en USD o EUR.'); end if;
  mo := round(p_monto,2) <> p.monto or p_moneda <> p.moneda;
  select string_agg(k || ': "' || coalesce(p.datos->>k,'') || '" por "' || (n->>k) || '"', '; ') into cambios from jsonb_object_keys(n) k where coalesce(p.datos->>k,'') <> n->>k;
  if cambios is null and not mo then return; end if;
  update app.pagos set datos = n, monto = round(p_monto,2), moneda = p_moneda, estado = 'en_revision', aprobado = null, aprobado_por = null where id = p.id;
  if cambios is not null then
    update app.internos set corregido = true, lectura_error = '', lectura_estado = 'ok' where pago_id = p.id;
    perform app.anotar(p.id, 'Administrador', 'Modificó ' || cambios, 'admin');
  end if;
  if mo then
    t := 'Antes ' || app.importe(p.monto, p.moneda) || ', ahora ' || app.importe(round(p_monto,2), p_moneda);
    update app.internos set monto_antes = p.monto, moneda_antes = p.moneda, monto_por = 'Administrador' where pago_id = p.id;
    perform app.anotar(p.id, 'Administrador', 'Cambió el monto. ' || t, 'todos');
    perform app.avisar(p.cliente_id, p.id, 'monto', 'El administrador cambió el monto', t);
    perform app.avisar_final(p, 'monto', 'Cambió el monto de tu pago', t);
  end if;
  if p.estado = 'aprobada' then
    update app.internos set copiado = null, advertencias_aprobadas = null, carta_propia = null where pago_id = p.id;
    perform app.anotar(p.id, 'Administrador', 'Volvió el pago a aprobación por una modificación', 'cliente');
    perform app.retirar_aviso(p.id, 'aprobado');
    perform app.avisar(p.cliente_id, p.id, 'revision', 'Tu pago volvió a aprobación');
  end if;
end $$;

-- p_version: la versión que el administrador tenía en pantalla. Si algo cambió mientras miraba, no se aprueba.
create function public.aprobar_pago(p_id uuid, p_version int, p_advertencias text[] default '{}') returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['en_revision']); i app.internos; f text[];
begin
  if p_version is distinct from p.version then perform app.falla('El pago cambió mientras lo mirabas. Revisalo de nuevo antes de aprobar.'); end if;
  select * into i from app.internos where pago_id = p.id;
  if i.lectura_estado = 'leyendo' and not i.corregido and i.lectura_inicio > now() - interval '3 minutes' then perform app.falla('El sistema todavía está leyendo el documento.'); end if;
  f := app.faltas(p.datos);
  if cardinality(f) > 0 then perform app.falla('No se puede aprobar. ' || array_to_string(f, ' ')); end if;
  update app.pagos set estado = 'aprobada', aprobado = now(), aprobado_por = y.id, mensaje_cliente = '',
    sociedad_id = coalesce(sociedad_id, (select id from app.sociedades where activa order by creado, nombre limit 1)) where id = p.id;
  update app.internos set advertencias_aprobadas = to_jsonb(coalesce(p_advertencias,'{}')) where pago_id = p.id;
  perform app.anotar(p.id, 'Administrador', 'Aprobó el pago', 'todos');
  if cardinality(coalesce(p_advertencias,'{}')) > 0 then perform app.anotar(p.id, 'Administrador', 'Aprobó viendo estas advertencias: ' || left(array_to_string(p_advertencias, ' '), 3000), 'admin'); end if;
  perform app.avisar(p.cliente_id, p.id, 'aprobado', 'Tu pago está aprobado');
  perform app.avisar_final(p, 'aprobado', 'Tu pago está en proceso');
end $$;

create function public.devolver_pago(p_id uuid, p_mensaje text) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['en_revision']);
begin
  if length(btrim(coalesce(p_mensaje,''))) < 5 then perform app.falla('Escribí qué tiene que corregir el cliente.'); end if;
  update app.pagos set estado = 'observada', mensaje_cliente = left(btrim(p_mensaje),500) where id = p.id;
  perform app.anotar(p.id, 'Administrador', 'Devolvió el pago: ' || left(btrim(p_mensaje),500), 'cliente');
  perform app.avisar(p.cliente_id, p.id, 'corregir', 'Tenés que corregir tu pago', p_mensaje);
end $$;

create function public.rechazar_pago(p_id uuid, p_mensaje text default '') returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['en_revision']); m text;
begin
  m := coalesce(nullif(left(btrim(coalesce(p_mensaje,'')),500),''), 'No podemos procesar este pago.');
  update app.pagos set estado = 'rechazada', mensaje_cliente = m where id = p.id;
  perform app.anotar(p.id, 'Administrador', 'Rechazó el pago', 'todos');
  if p.datos->>'holderType' is distinct from 'empresa' then perform app.anotar(p.id, 'Administrador', 'Motivo interno: la cuenta no es de una empresa', 'admin'); end if;
  perform app.avisar(p.cliente_id, p.id, 'rechazado', 'Tu pago fue rechazado', m);
  perform app.avisar_final(p, 'rechazado', 'Tu pago fue rechazado');
end $$;

create function public.volver_a_revision(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['aprobada','rechazada']);
begin
  update app.pagos set estado = 'en_revision', aprobado = null, aprobado_por = null, mensaje_cliente = '' where id = p.id;
  update app.internos set copiado = null, carta_propia = null, advertencias_aprobadas = null where pago_id = p.id;
  perform app.anotar(p.id, 'Administrador', 'Volvió el pago a revisión', 'cliente');
  perform app.retirar_aviso(p.id, 'aprobado'); perform app.retirar_aviso(p.id, 'rechazado');
  perform app.avisar(p.cliente_id, p.id, 'revision', 'Tu pago volvió a aprobación');
end $$;

create function app.sociedad(p_id uuid) returns app.sociedades language plpgsql stable security definer set search_path = '' as $$
declare s app.sociedades;
begin
  select * into s from app.sociedades where id = p_id and activa;
  if s.id is null then perform app.falla('Elegí la sociedad que paga.'); end if;
  return s;
end $$;

create function public.previsualizar_carta(p_id uuid, p_sociedad uuid, p_fecha date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos;
begin
  select * into p from app.pagos where id = p_id;
  if p.id is null or p.estado not in ('aprobada','carta','cerrada','incidente') then perform app.falla('La carta se arma cuando el pago está aprobado.'); end if;
  return app.armar_carta(p, app.sociedad(p_sociedad), p_fecha);
end $$;

create function public.subir_carta(p_id uuid, p_sociedad uuid, p_fecha date, p_propia boolean default false, p_igual boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['aprobada','cerrada','incidente']); s app.sociedades := app.sociedad(p_sociedad); i app.internos; doc uuid;
begin
  if p.carta_en is not null then perform app.falla('La carta ya está subida.'); end if;
  if p_fecha is null then perform app.falla('Elegí la fecha de envío.'); end if;
  if p_propia then
    select * into i from app.internos where pago_id = p.id;
    if i.carta_propia is null then perform app.falla('Primero subí tu carta.'); end if;
    if i.carta_propia->>'estado' = 'leyendo' and (i.carta_propia->>'inicio')::timestamptz > now() - interval '3 minutes' then perform app.falla('La carta que subiste todavía se está leyendo.'); end if;
    if i.carta_propia->>'estado' is distinct from 'coincide' and p_igual is not true then perform app.falla('La carta que subiste no coincide con lo aprobado.'); end if;
    doc := (i.carta_propia->>'doc')::uuid;
    if i.carta_propia->>'estado' <> 'coincide' then perform app.anotar(p.id, 'Administrador', 'Usó una carta propia que no se pudo leer o no coincide', 'admin'); end if;
  end if;
  update app.pagos set estado = case when estado = 'aprobada' then 'carta' else estado end, sociedad_id = s.id, fecha_envio = p_fecha, carta_en = now(), carta_doc = doc,
    carta = case when p_propia then null else app.armar_carta(p, s, p_fecha) end where id = p.id;
  perform app.anotar(p.id, 'Administrador', 'Subió la carta de pago', 'cliente');
  perform app.avisar(p.cliente_id, p.id, 'carta', 'Ya podés ver la carta de pago');
  if p.ver_carta then perform app.avisar_final(p, 'carta', 'Ya podés ver la carta de pago'); end if;
end $$;

create function public.quitar_carta(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['carta','cerrada','incidente']);
begin
  if p.carta_en is null then return; end if;
  update app.pagos set estado = case when estado = 'carta' then 'aprobada' else estado end, carta_en = null, carta = null, carta_doc = null where id = p.id;
  perform app.anotar(p.id, 'Administrador', 'Quitó la carta de pago', 'cliente');
  perform app.retirar_aviso(p.id, 'carta');
end $$;

-- Sube un SWIFT o una carta propia. Queda en lectura hasta que el servidor lo compara.
create function public.adjuntar_documento(p_id uuid, p_tipo text, p_documento jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos; d uuid;
begin
  if p_tipo = 'swift' then p := app.tomar(y, p_id, array['aprobada','carta','incidente']);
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

create function public.descartar_carta(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id);
begin
  if p.carta_doc is not null then perform app.falla('Primero quitale al cliente la carta actual.'); end if;
  update app.internos set carta_propia = null where pago_id = p.id;
  update app.documentos set vigente = false where pago_id = p.id and tipo = 'carta';
end $$;

create function app.cerrar(p app.pagos) returns void language plpgsql security definer set search_path = '' as $$
begin
  update app.pagos set estado = 'cerrada', swift_en = now() where id = p.id;
  perform app.retirar_aviso(p.id, 'swift');
  update app.novedades set leida = coalesce(leida, now()) where pago_id = p.id and para is null and tipo = 'incidente';
  perform app.avisar(p.cliente_id, p.id, 'swift', 'Ya podés ver el SWIFT');
  if p.ver_swift then perform app.avisar_final(p, 'swift', 'Ya podés ver el SWIFT'); end if;
end $$;

-- El administrador revisó el SWIFT con sus ojos: se leyó mal, o la diferencia no es un error.
create function public.aceptar_swift(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['aprobada','carta','incidente']); i app.internos; dif text;
begin
  select * into i from app.internos where pago_id = p.id;
  if i.swift_estado is null or i.swift_estado = 'coincide' or (i.swift_estado = 'leyendo' and i.swift_inicio > now() - interval '3 minutes') then perform app.falla('Primero subí el SWIFT y esperá la lectura.'); end if;
  select string_agg(x->>'campo', ', ') into dif from jsonb_array_elements(coalesce(i.swift->'comparacion','[]')) x where not (x->>'ok')::boolean;
  perform app.anotar(p.id, 'Administrador', case when i.swift_estado = 'difiere' then 'Aceptó el SWIFT con diferencias en: ' || dif else 'Aceptó el SWIFT revisado a mano: no se pudo leer' end, 'admin');
  perform app.anotar(p.id, 'Administrador', 'El SWIFT está subido', 'cliente');
  perform app.cerrar(p);
end $$;

create function public.marcar_copiado(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['aprobada','carta','incidente','cerrada'], 'Un pago sin aprobar no se puede copiar.');
begin
  update app.internos set copiado = now() where pago_id = p.id;
  perform app.anotar(p.id, 'Administrador', 'Copió los datos para el operador', 'admin');
end $$;

-- Datos completos de las operaciones aprobadas elegidas, para Excel y PDF.
create function public.exportar_pagos(p_ids uuid[]) returns jsonb language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); r jsonb;
begin
  select coalesce(jsonb_agg(app.resumen(y, p) || jsonb_build_object('datos', p.datos, 'sociedad', (select s.nombre || case when s.cuenta <> '' then ' (' || s.cuenta || ')' else '' end from app.sociedades s where s.id = p.sociedad_id)) order by p.aprobado, p.num), '[]')
  into r from app.pagos p where p.id = any (p_ids) and p.eliminado is null and p.estado in ('aprobada','carta','incidente','cerrada');
  return r;
end $$;

create function public.listar_sociedades() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']);
begin return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre, 'cuenta', cuenta, 'activa', activa) order by creado, nombre) from app.sociedades), '[]'); end $$;

create function public.guardar_sociedad(p_id uuid, p_nombre text, p_cuenta text, p_activa boolean default true) returns uuid language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); r uuid;
begin
  if length(btrim(coalesce(p_nombre,''))) not between 2 and 120 then perform app.falla('Escribí el nombre de la sociedad.'); end if;
  if p_id is null then insert into app.sociedades (nombre, cuenta, activa) values (btrim(p_nombre), left(btrim(coalesce(p_cuenta,'')),80), p_activa) returning id into r;
  else update app.sociedades set nombre = btrim(p_nombre), cuenta = left(btrim(coalesce(p_cuenta,'')),80), activa = p_activa where id = p_id returning id into r; end if;
  return r;
end $$;

-- ---------- novedades ----------
create function public.listar_novedades() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'pago_id', n.pago_id, 'codigo', app.codigo(p.num), 'titulo', n.titulo, 'detalle', n.detalle, 'en', n.en, 'leida', n.leida is not null,
      'abre', p.eliminado is null and app.alcanza(y, p), 'beneficiario', coalesce(p.datos->>'beneficiary',''), 'monto', p.monto, 'moneda', p.moneda) order by n.id desc)
    from (select * from app.novedades where case when y.rol = 'admin' then para is null else para = y.id end order by id desc limit 200) n join app.pagos p on p.id = n.pago_id), '[]');
end $$;

create function public.leer_novedades(p_id bigint default null) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo();
begin
  update app.novedades set leida = now() where leida is null and (p_id is null or id = p_id) and case when y.rol = 'admin' then para is null else para = y.id end;
end $$;

-- ---------- cuentas ----------
create function app.gestiona(y app.perfiles, c app.perfiles) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(c.id is not null and (y.rol = 'admin' and c.rol <> 'admin' or y.rol = 'cliente' and y.puede_abrir and c.cliente_id = y.id), false) $$;

create function public.listar_cuentas() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin','cliente']);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'rol', c.rol, 'cliente_id', c.cliente_id, 'nombre', c.nombre, 'contacto', c.contacto, 'usuario', c.usuario,
      'puede_abrir', c.puede_abrir, 'activo', c.activo, 'debe_cambiar', c.debe_cambiar, 'bloqueado', c.intentos >= 5, 'ultimo_ingreso', c.ultimo_ingreso,
      'sin_acceso', c.rol = 'final' and not (select d.activo and d.puede_abrir from app.perfiles d where d.id = c.cliente_id),
      'operaciones', (select count(*) from app.pagos p where p.eliminado is null and (p.cliente_id = c.id or p.final_id = c.id)),
      'historial', coalesce((select jsonb_agg(jsonb_build_object('en', h.en, 'quien', h.quien, 'accion', h.accion) order by h.id desc) from (select * from app.historial_cuentas where perfil_id = c.id order by id desc limit 10) h), '[]')
    ) order by c.nombre) from app.perfiles c where app.gestiona(y, c) or (y.rol = 'cliente' and c.cliente_id = y.id)), '[]');
end $$;

create function app.anotar_cuenta(p uuid, y app.perfiles, a text) returns void language sql security definer set search_path = '' as $$
  insert into app.historial_cuentas (perfil_id, quien, accion) values (p, case y.rol when 'admin' then 'Administrador' else y.nombre end, a) $$;

create function app.echar(p uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  update app.perfiles set valido_desde = date_trunc('second', now()) + interval '1 second' where id = p;
  delete from auth.sessions where user_id = p;
end $$;

create function public.editar_cuenta(p_id uuid, p_nombre text, p_contacto text, p_usuario text) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin','cliente']); c app.perfiles; u text := lower(btrim(coalesce(p_usuario,'')));
begin
  select * into c from app.perfiles where id = p_id for update;
  if not app.gestiona(y, c) then perform app.falla('No encontramos esa cuenta.'); end if;
  if length(btrim(coalesce(p_nombre,''))) not between 2 and 120 then perform app.falla('Escribí el nombre del cliente.'); end if;
  if u !~ '^[a-z0-9][a-z0-9._@-]{3,39}$' then perform app.falla('El usuario necesita de 4 a 40 caracteres: letras sin acento, números, punto, guion o @.'); end if;
  if exists (select 1 from app.perfiles where usuario = u and id <> c.id) then perform app.falla('Ese usuario ya existe. Elegí otro.'); end if;
  update app.perfiles set nombre = btrim(p_nombre), contacto = left(btrim(coalesce(p_contacto,'')),200), usuario = u where id = c.id;
  if btrim(p_nombre) <> c.nombre then perform app.anotar_cuenta(c.id, y, 'Cambió el nombre: antes ' || c.nombre); end if;
  if u <> c.usuario then perform app.anotar_cuenta(c.id, y, 'Cambió el usuario: antes ' || c.usuario); perform app.echar(c.id); end if;
end $$;

create function public.cambiar_acceso(p_id uuid, p_accion text) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin','cliente']); c app.perfiles;
begin
  select * into c from app.perfiles where id = p_id for update;
  if not app.gestiona(y, c) then perform app.falla('No encontramos esa cuenta.'); end if;
  if p_accion = 'suspender' then update app.perfiles set activo = false where id = c.id; perform app.echar(c.id); perform app.anotar_cuenta(c.id, y, 'Suspendió el acceso');
  elsif p_accion = 'reactivar' then update app.perfiles set activo = true where id = c.id; perform app.anotar_cuenta(c.id, y, 'Reactivó el acceso');
  elsif p_accion = 'desbloquear' then update app.perfiles set intentos = 0, bloqueado_hasta = null where id = c.id; perform app.anotar_cuenta(c.id, y, 'Desbloqueó el acceso');
  elsif p_accion in ('permitir_cuentas','quitar_cuentas') and y.rol = 'admin' and c.rol = 'cliente' then
    update app.perfiles set puede_abrir = (p_accion = 'permitir_cuentas') where id = c.id;
    perform app.anotar_cuenta(c.id, y, case p_accion when 'permitir_cuentas' then 'Le permitió abrir cuentas a sus clientes' else 'Le quitó el permiso de abrir cuentas' end);
  else perform app.falla('Acción inválida.'); end if;
end $$;

-- Antes de crear una cuenta o cambiar una clave, el servidor pregunta con la sesión de quien lo pide.
create function public.autorizar_cuenta(p_accion text, p_id uuid default null, p_usuario text default null, p_nombre text default null) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin','cliente']); c app.perfiles; u text := lower(btrim(coalesce(p_usuario,'')));
begin
  if p_accion = 'crear' then
    if y.rol = 'cliente' and not y.puede_abrir then perform app.falla('No tenés permiso para abrir cuentas.'); end if;
    if length(btrim(coalesce(p_nombre,''))) not between 2 and 120 then perform app.falla('Escribí el nombre del cliente.'); end if;
    if u !~ '^[a-z0-9][a-z0-9._@-]{3,39}$' then perform app.falla('El usuario necesita de 4 a 40 caracteres: letras sin acento, números, punto, guion o @.'); end if;
    if exists (select 1 from app.perfiles where usuario = u) then perform app.falla('Ese usuario ya existe. Elegí otro.'); end if;
    return jsonb_build_object('quien', y.id, 'usuario', u);
  elsif p_accion = 'clave' then
    select * into c from app.perfiles where id = p_id;
    if not app.gestiona(y, c) then perform app.falla('No encontramos esa cuenta.'); end if;
    return jsonb_build_object('quien', y.id, 'usuario', c.usuario);
  end if;
  perform app.falla('Acción inválida.');
end $$;
