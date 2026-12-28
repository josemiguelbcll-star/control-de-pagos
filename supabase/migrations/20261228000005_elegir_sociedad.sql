-- La cuenta que paga queda guardada al elegirla: la carta y los datos para el operador salen siempre de la misma.
create function public.elegir_sociedad(p_id uuid, p_sociedad uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['aprobada','cerrada','incidente']); s app.sociedades := app.sociedad(p_sociedad);
begin
  if p.carta_en is not null then perform app.falla('La carta ya está subida. Quitásela al cliente para cambiar la cuenta.'); end if;
  if p.sociedad_id is not distinct from s.id then return; end if;
  update app.pagos set sociedad_id = s.id where id = p.id;
  perform app.anotar(p.id, 'Administrador', 'Eligió pagar desde ' || s.nombre || case when s.cuenta <> '' then ' - ' || s.cuenta else '' end, 'admin');
end $$;
revoke execute on function public.elegir_sociedad(uuid, uuid) from public, anon, authenticated;
grant execute on function public.elegir_sociedad(uuid, uuid) to authenticated;

-- Si hay una sola cuenta activa se usa esa. Si hay varias, la elige el administrador.
create or replace function public.aprobar_pago(p_id uuid, p_version int, p_advertencias text[] default '{}') returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['en_revision']); i app.internos; f text[];
begin
  if p_version is distinct from p.version then perform app.falla('El pago cambió mientras lo mirabas. Revisalo de nuevo antes de aprobar.'); end if;
  select * into i from app.internos where pago_id = p.id;
  if i.lectura_estado = 'leyendo' and not i.corregido and i.lectura_inicio > now() - interval '3 minutes' then perform app.falla('El sistema todavía está leyendo el documento.'); end if;
  f := app.faltas(p.datos);
  if cardinality(f) > 0 then perform app.falla('No se puede aprobar. ' || array_to_string(f, ' ')); end if;
  update app.pagos set estado = 'aprobada', aprobado = now(), aprobado_por = y.id, mensaje_cliente = '',
    sociedad_id = coalesce(sociedad_id, (select min(id::text)::uuid from app.sociedades where activa having count(*) = 1)) where id = p.id;
  update app.internos set advertencias_aprobadas = to_jsonb(coalesce(p_advertencias,'{}')) where pago_id = p.id;
  perform app.anotar(p.id, 'Administrador', 'Aprobó el pago', 'todos');
  if cardinality(coalesce(p_advertencias,'{}')) > 0 then perform app.anotar(p.id, 'Administrador', 'Aprobó viendo estas advertencias: ' || left(array_to_string(p_advertencias, ' '), 3000), 'admin'); end if;
  perform app.avisar(p.cliente_id, p.id, 'aprobado', 'Tu pago está aprobado');
  perform app.avisar_final(p, 'aprobado', 'Tu pago está en proceso');
end $$;
