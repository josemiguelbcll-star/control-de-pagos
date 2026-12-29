-- El listado muestra la ciudad del banco y los últimos 4 de la cuenta, para reconocer el destino sin abrir el pago.
create or replace function app.resumen(y app.perfiles, p app.pagos) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'codigo', app.codigo(p.num), 'num', p.num, 'monto', p.monto, 'moneda', p.moneda,
    'estado', app.estado_para(y, p), 'beneficiario', coalesce(p.datos->>'beneficiary',''), 'ref', coalesce(p.datos->>'ref',''),
    'plaza', coalesce(p.datos->>'bankCity',''), 'cuenta', case when length(app.limpio(p.datos->>'account')) > 6 then right(app.limpio(p.datos->>'account'), 4) else '' end,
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
