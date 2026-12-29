-- El SWIFT se carga directo, sin lectura ni costo: la operación termina en el momento.
-- La lectura automática (adjuntar_documento con 'swift') queda en la base, pero la app ya no la usa.
create function public.subir_swift(p_id uuid, p_documento jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['aprobada','carta','incidente','cerrada']); otra text;
begin
  if p.carta_ok is null then perform app.falla('Todavía falta que el cliente confirme la carta de pago.'); end if;
  -- El mismo archivo en dos operaciones es casi siempre un error, y un cliente vería el SWIFT de otro.
  select app.codigo(o.num) into otra from app.documentos d join app.pagos o on o.id = d.pago_id
    where d.tipo = 'swift' and d.vigente and d.huella <> '' and d.huella = p_documento->>'huella' and o.id <> p.id and o.eliminado is null limit 1;
  if otra is not null then perform app.falla('Ese archivo ya es el SWIFT de ' || otra || '. Fijate de elegir el correcto.'); end if;
  perform app.adjuntar(y, p.id, 'swift', jsonb_build_array(p_documento));
  update app.internos set swift = null, swift_estado = null, swift_inicio = null where pago_id = p.id;
  perform app.anotar(p.id, 'Administrador', case when p.estado = 'cerrada' then 'Cambió el SWIFT' else 'Subió el SWIFT' end, 'cliente');
  perform app.cerrar(p);
end $$;

-- Si se subió a la operación equivocada: deja de verse y el pago vuelve a esperar su SWIFT.
create function public.quitar_swift(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin']); p app.pagos := app.tomar(y, p_id, array['cerrada']);
begin
  update app.documentos set vigente = false where pago_id = p.id and tipo = 'swift' and vigente;
  update app.internos set swift = null, swift_estado = null, swift_inicio = null where pago_id = p.id;
  update app.pagos set estado = case when carta_en is null then 'aprobada' else 'carta' end, swift_en = null where id = p.id;
  perform app.anotar(p.id, 'Administrador', 'Quitó el SWIFT', 'cliente');
  perform app.retirar_aviso(p.id, 'swift');
end $$;
revoke execute on function public.subir_swift(uuid, jsonb), public.quitar_swift(uuid) from public, anon, authenticated;
grant execute on function public.subir_swift(uuid, jsonb), public.quitar_swift(uuid) to authenticated;
