-- Reglas internas: identidad, validaciones, comparación y vistas por rol.

create function app.falla(p text) returns void language plpgsql set search_path = '' as $$
begin raise exception '%', p using errcode = 'P0001'; end $$;

-- Quién llama. Corta si está suspendido, si le cambiaron la clave o si le falta el segundo factor.
create function app.yo(p_roles text[] default null, p_basico boolean default false) returns app.perfiles
language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles; p app.perfiles; j jsonb := auth.jwt();
begin
  select * into y from app.perfiles where id = auth.uid();
  if y.id is null or not y.activo or coalesce((j->>'iat')::bigint, 0) < floor(extract(epoch from y.valido_desde)) then
    raise exception 'sesion_vencida' using errcode = 'P0001';
  end if;
  if y.rol = 'final' then
    select * into p from app.perfiles where id = y.cliente_id;
    if not p.activo or not p.puede_abrir then raise exception 'sesion_vencida' using errcode = 'P0001'; end if;
  end if;
  if not p_basico then
    if y.debe_cambiar then raise exception 'cambiar_clave' using errcode = 'P0001'; end if;
    if y.rol = 'admin' and (select exige_segundo_factor from app.ajustes) and coalesce(j->>'aal','') <> 'aal2' then
      raise exception 'segundo_factor' using errcode = 'P0001';
    end if;
  end if;
  if p_roles is not null and not (y.rol = any (p_roles)) then
    raise exception 'No tenés permiso para hacer esto.' using errcode = 'P0001';
  end if;
  return y;
end $$;

create function app.limpio(t text) returns text language sql immutable set search_path = '' as $$
  select upper(regexp_replace(coalesce(t,''), '[\s.\-]', '', 'g')) $$;

-- Nombre sin acentos, puntuación ni forma societaria, para comparar razones sociales.
create function app.norma(t text) returns text language sql immutable set search_path = '' as $$
  select coalesce(string_agg(w, '' order by n), '') from (
    select w, n from regexp_split_to_table(
      replace(lower(regexp_replace(normalize(coalesce(t,''), NFD), '[\u0300-\u036f]', '', 'g')), '.', ''),
      '[^a-z0-9\u0080-\uffff]+') with ordinality as x(w, n)
    where w <> '' and w <> all (array['co','ltd','limited','company','inc','llc','sa','srl','sl','sac','bv','gmbh','ou','oy','ab','corp','corporation','the','and','spa'])
  ) q $$;

create function app.igual(a text, b text) returns boolean language sql immutable set search_path = '' as $$
  select case when x = '' or y = '' then false
    else x = y or (length(x) > 7 and left(y, length(x)) = x) or (length(y) > 7 and left(x, length(y)) = y) end
  from (select app.norma(a) x, app.norma(b) y) q $$;

create function app.iban_ok(a text) returns boolean language plpgsql immutable set search_path = '' as $$
declare r int := 0; c text; s text := substr(a, 5) || left(a, 4); v text;
begin
  foreach c in array regexp_split_to_array(s, '') loop
    v := case when c between 'A' and 'Z' then (ascii(c) - 55)::text else c end;
    for i in 1..length(v) loop r := (r * 10 + substr(v, i, 1)::int) % 97; end loop;
  end loop;
  return r = 1;
end $$;

-- Lo único que impide aprobar: un dato faltante o inválido.
create function app.faltas(d jsonb) returns text[] language plpgsql immutable set search_path = '' as $$
declare o text[] := '{}'; ac text := app.limpio(d->>'account'); bic text := app.limpio(d->>'swift'); ab text := app.limpio(d->>'bankCode'); t int := 0;
begin
  if btrim(coalesce(d->>'beneficiary','')) = '' then o := o || 'Falta el beneficiario.'::text; end if;
  if ac = '' then o := o || 'Falta la cuenta o el IBAN.'::text; end if;
  if bic = '' then o := o || 'Falta el SWIFT/BIC.'::text;
  elsif bic !~ '^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$' then o := o || 'El SWIFT/BIC debe tener 8 u 11 caracteres.'::text; end if;
  if ac ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$' and not app.iban_ok(ac) then o := o || 'El IBAN no pasa el dígito verificador.'::text; end if;
  if substr(bic,5,2) = 'US' and ab ~ '^[0-9]{9}$' then
    for i in 1..9 loop t := t + substr(ab,i,1)::int * (array[3,7,1])[(i-1) % 3 + 1]; end loop;
    if t % 10 <> 0 then o := o || 'El código ABA no pasa el dígito verificador.'::text; end if;
  end if;
  return o;
end $$;

-- Deja pasar solo los campos conocidos, como texto y con largo máximo.
create function app.sanear(d jsonb) returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_object_agg(k, case when k = 'holderType' then case when d->>k in ('empresa','persona') then d->>k else 'dudoso' end
                                  else left(btrim(coalesce(d->>k,'')), 400) end)
  from unnest(array['beneficiary','holderType','address','street','city','province','country','bank','bankAddress','bankCity','bankCountry','account','swift','bankCode','intermediary','ref']) k $$;

create function app.codigo(n int) returns text language sql immutable set search_path = '' as $$ select 'OP-' || n $$;
create function app.importe(n numeric, m text) returns text language sql immutable set search_path = '' as $$
  select m || ' ' || translate(to_char(n, 'FM999,999,999,990.00'), ',.', '.,') $$;

create function app.anotar(p uuid, q text, a text, alc text) returns void language sql security definer set search_path = '' as $$
  insert into app.historial (pago_id, actor, quien, accion, alcance) values (p, auth.uid(), q, a, alc) $$;

create function app.avisar(destino uuid, p uuid, tipo text, titulo text, detalle text default '') returns void
language sql security definer set search_path = '' as $$
  insert into app.novedades (para, pago_id, tipo, titulo, detalle) values (destino, p, tipo, titulo, left(coalesce(detalle,''), 500)) $$;

create function app.avisar_final(p app.pagos, tipo text, titulo text, detalle text default '') returns void
language plpgsql security definer set search_path = '' as $$
begin if p.final_id is not null then perform app.avisar(p.final_id, p.id, tipo, titulo, detalle); end if; end $$;

-- Una novedad que dejó de ser cierta (por ejemplo, una carta retirada) se saca.
create function app.retirar_aviso(p uuid, t text, solo uuid default null) returns void language sql security definer set search_path = '' as $$
  delete from app.novedades where pago_id = p and tipo = t and para is not null and (solo is null or para = solo) $$;

-- ¿Existe este pago para esta persona? Siempre true o false: un null acá dejaría pasar un "if not".
create function app.alcanza(y app.perfiles, p app.pagos) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(case y.rol
    when 'admin' then p.recibido is not null and p.estado not in ('por_enviar','corregir')
    when 'cliente' then p.cliente_id = y.id and p.eliminado is null
    when 'final' then p.final_id = y.id and p.eliminado is null end, false) $$;

create function app.carta_visible(y app.perfiles, p app.pagos) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p.carta_en is not null and (y.rol <> 'final' or p.ver_carta), false) $$;
create function app.swift_visible(y app.perfiles, p app.pagos) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(y.rol = 'admin' or (p.estado = 'cerrada' and (y.rol = 'cliente' or p.ver_swift)), false) $$;

-- Estado que ve cada uno. El cliente no ve incidentes; el final no se entera de lo que su cliente no le mostró.
create function app.estado_para(y app.perfiles, p app.pagos) returns text language plpgsql immutable set search_path = '' as $$
declare e text := p.estado;
begin
  if y.rol = 'admin' then return e; end if;
  if e = 'incidente' then e := case when p.carta_en is null then 'aprobada' else 'carta' end; end if;
  if y.rol = 'cliente' then return e; end if;
  if e = 'cerrada' and not p.ver_swift then e := 'carta'; end if;
  if e = 'carta' and not app.carta_visible(y, p) then e := 'aprobada'; end if;
  if e = 'observada' then e := 'en_revision'; end if;
  return e;
end $$;

create function app.resumen(y app.perfiles, p app.pagos) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'codigo', app.codigo(p.num), 'num', p.num, 'monto', p.monto, 'moneda', p.moneda,
    'estado', app.estado_para(y, p), 'beneficiario', coalesce(p.datos->>'beneficiary',''), 'ref', coalesce(p.datos->>'ref',''),
    'cargado', p.cargado, 'aprobado', p.aprobado,
    'carta_en', case when app.carta_visible(y, p) then p.carta_en end,
    'swift_en', case when app.swift_visible(y, p) then p.swift_en end,
    'leyendo', (select i.lectura_estado in ('pendiente','leyendo') from app.internos i where i.pago_id = p.id))
  || case when y.rol = 'final' then '{}'::jsonb else jsonb_build_object(
    'final_id', p.final_id, 'final', (select f.nombre from app.perfiles f where f.id = p.final_id),
    'ver_carta', p.ver_carta, 'ver_swift', p.ver_swift, 'hay_carta', p.carta_en is not null, 'hay_swift', p.estado = 'cerrada') end
  || case when y.rol <> 'admin' then '{}'::jsonb else jsonb_build_object(
    'cliente_id', p.cliente_id, 'cliente', (select c.nombre from app.perfiles c where c.id = p.cliente_id),
    'recibido', p.recibido, 'titular', coalesce(p.datos->>'holderType','dudoso'), 'eliminado', p.eliminado, 'eliminado_por', p.eliminado_por,
    'sociedad_id', p.sociedad_id, 'fecha_envio', p.fecha_envio, 'version', p.version,
    'swift_estado', (select i.swift_estado from app.internos i where i.pago_id = p.id)) end $$;

create function app.armar_carta(p app.pagos, s app.sociedades, f date) returns jsonb language plpgsql stable set search_path = '' as $$
declare d jsonb := p.datos; bic text := app.limpio(p.datos->>'swift');
begin
  return jsonb_build_object('codigo', app.codigo(p.num), 'empresa', s.nombre, 'secciones', jsonb_build_array(
    jsonb_build_object('titulo','Información del débito','filas', jsonb_build_array(
      jsonb_build_array('Cuenta', s.nombre || case when s.cuenta <> '' then ' - ' || s.cuenta else '' end),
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

-- Compara un SWIFT o una carta leída con lo aprobado, dato por dato. Lo que no se pudo leer cuenta como diferencia.
create function app.comparar(p app.pagos, l jsonb) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_array(
    jsonb_build_object('campo','Monto y moneda','esperado', app.importe(p.monto, p.moneda),
      'leido', case when (l->>'amount') ~ '^[0-9]+(\.[0-9]+)?$' then app.importe((l->>'amount')::numeric, coalesce(l->>'currency','')) else '' end,
      'ok', coalesce(case when (l->>'amount') ~ '^[0-9]+(\.[0-9]+)?$' then round((l->>'amount')::numeric, 2) = p.monto and app.limpio(l->>'currency') = p.moneda end, false)),
    jsonb_build_object('campo','Beneficiario','esperado', p.datos->>'beneficiary','leido', coalesce(l->>'beneficiary',''),'ok', app.igual(l->>'beneficiary', p.datos->>'beneficiary')),
    jsonb_build_object('campo','Cuenta','esperado', p.datos->>'account','leido', coalesce(l->>'account',''),'ok', app.limpio(l->>'account') <> '' and app.limpio(l->>'account') = app.limpio(p.datos->>'account')),
    jsonb_build_object('campo','SWIFT/BIC','esperado', p.datos->>'swift','leido', coalesce(l->>'swift',''),'ok', app.limpio(l->>'swift') <> '' and regexp_replace(app.limpio(l->>'swift'),'XXX$','') = regexp_replace(app.limpio(p.datos->>'swift'),'XXX$',''))) $$;

create function app.todo_ok(c jsonb) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(bool_and(coalesce((x->>'ok')::boolean, false)), false) from jsonb_array_elements(c) x $$;

-- Lo que otras operaciones dicen de este proveedor, esta cuenta, esta proforma y este archivo.
create function app.antecedentes(p app.pagos) returns jsonb language sql stable security definer set search_path = '' as $$
  with otros as (
    select o.* from app.pagos o where o.id <> p.id and o.estado in ('en_revision','aprobada','carta','cerrada','incidente')
      and (o.eliminado is null or o.estado in ('carta','cerrada','incidente'))),
  mismo as (select * from otros o where app.igual(o.datos->>'beneficiary', p.datos->>'beneficiary')),
  ref as (select * from mismo o where app.limpio(p.datos->>'ref') <> '' and app.limpio(o.datos->>'ref') = app.limpio(p.datos->>'ref'))
  select jsonb_build_object(
    'pagos_previos', (select count(*) from mismo where estado in ('carta','cerrada')),
    'misma_cuenta', (select count(*) from mismo where estado in ('carta','cerrada') and app.limpio(datos->>'account') = app.limpio(p.datos->>'account')),
    'pagado', (select coalesce(sum(monto),0) from ref where moneda = p.moneda),
    'duplicados', (select coalesce(jsonb_agg(app.codigo(num) order by num),'[]') from ref where monto = p.monto),
    'mismo_archivo', (select coalesce(jsonb_agg(distinct app.codigo(o.num)),'[]') from app.documentos a join app.documentos b on b.huella = a.huella and b.huella <> '' and b.tipo = 'origen' join otros o on o.id = b.pago_id
      where a.pago_id = p.id and a.tipo = 'origen' and a.vigente)) $$;

-- Archivos privados: quién puede abrir cada uno.
create function app.puede_ver_archivo(p_ruta text) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles; d app.documentos; p app.pagos;
begin
  begin y := app.yo(); exception when others then return false; end;
  select * into d from app.documentos where ruta = p_ruta;
  if d.id is null then return false; end if;
  select * into p from app.pagos where id = d.pago_id;
  if not app.alcanza(y, p) then return false; end if;
  if y.rol = 'admin' then return true; end if;
  if not d.vigente then return false; end if;
  return coalesce(case d.tipo when 'origen' then true
    when 'carta' then p.carta_doc = d.id and app.carta_visible(y, p)
    else app.swift_visible(y, p) end, false);
end $$;

create function app.puede_subir_archivo(p_ruta text) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare y app.perfiles;
begin
  begin y := app.yo(); exception when others then return false; end;
  return split_part(p_ruta, '/', 1) = y.id::text and p_ruta !~ '\.\.';
end $$;

-- Registra archivos ya subidos. Solo los propios y solo si existen.
create function app.adjuntar(y app.perfiles, p uuid, t text, docs jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare d jsonb; ult uuid;
begin
  if jsonb_typeof(docs) <> 'array' or jsonb_array_length(docs) not between 1 and 5 then perform app.falla('Subí entre 1 y 5 archivos.'); end if;
  update app.documentos set vigente = false where pago_id = p and tipo = t and vigente;
  for d in select * from jsonb_array_elements(docs) loop
    if split_part(d->>'ruta', '/', 1) <> y.id::text or not exists (select 1 from storage.objects where bucket_id = 'documentos' and name = d->>'ruta') then
      perform app.falla('El archivo no terminó de subirse. Probá de nuevo.');
    end if;
    insert into app.documentos (pago_id, tipo, ruta, nombre, mime, bytes, huella, subido_por)
    values (p, t, d->>'ruta', left(coalesce(nullif(btrim(d->>'nombre'),''),'documento'), 200), left(coalesce(d->>'mime',''),100), coalesce((d->>'bytes')::bigint,0),
      case when d->>'huella' ~ '^[0-9a-f]{64}$' then d->>'huella' else '' end, y.id) returning id into ult;
  end loop;
  return ult;
end $$;

-- Trae el pago bloqueado para modificarlo, si existe para quien llama.
create function app.tomar(y app.perfiles, p_id uuid, estados text[] default null, aviso text default null) returns app.pagos
language plpgsql security definer set search_path = '' as $$
declare p app.pagos;
begin
  select * into p from app.pagos where id = p_id for update;
  if p.id is null or not app.alcanza(y, p) then perform app.falla('No encontramos ese pago.'); end if;
  if p.eliminado is not null then perform app.falla('El pago está eliminado.'); end if;
  if estados is not null and not (p.estado = any (estados)) then perform app.falla(coalesce(aviso,'El pago cambió de estado. Actualizá la pantalla.')); end if;
  return p;
end $$;
