-- Corregir errores de carga: el SWIFT lo puede cambiar el administrador o quien transfiere, lo haya subido quien lo haya subido.
-- Al subirlo por primera vez sigue quedando el primero: para reemplazarlo hay que pedirlo a propósito.
do $do$
declare c record; d text;
begin
  for c in select * from (values
    ('p.estado = ''cerrada'' and not (y.rol = ''admin'' and p_cambiar is true) then', 'p.estado = ''cerrada'' and p_cambiar is not true then'),
    ('if y.rol = ''equipo'' then perform app.avisar(null, p.id, ''swift_ok'', y.nombre || '' subió el SWIFT''); end if;',
     'if y.rol = ''equipo'' then perform app.avisar(null, p.id, ''swift_ok'', y.nombre || case when p.estado = ''cerrada'' then '' cambió el SWIFT'' else '' subió el SWIFT'' end);
  elsif p.estado = ''cerrada'' then perform app.avisar_equipo(''transfiere'', p.id, ''swift_ok'', y.nombre || '' cambió el SWIFT''); end if;'),
    ('  perform app.cerrar(p);', '  perform app.cerrar(p);
  -- Pudo haber descargado el anterior: el aviso le dice que es otro.
  if p.estado = ''cerrada'' then update app.novedades set titulo = ''Se corrigió el SWIFT: usá el nuevo'' where pago_id = p.id and para is not null and tipo = ''swift'' and leida is null; end if;')) v(a, b)
  loop
    d := pg_get_functiondef('public.subir_swift(uuid,jsonb,boolean)'::regprocedure);
    if length(d) - length(replace(d, c.a, '')) <> length(c.a) then raise exception 'No se pudo cambiar: %', c.a; end if;
    execute replace(d, c.a, c.b);
  end loop;
end $do$;

-- Se marcó como hecha por error y el dinero no salió. Con el SWIFT subido ya no se puede: primero hay que quitarlo.
create function public.deshacer_enviada(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare y app.perfiles := app.yo(array['admin','equipo']); p app.pagos := app.tomar(y, p_id, array['carta','incidente']);
begin
  if y.rol = 'equipo' and not y.transfiere then perform app.falla('No tenés permiso para hacer esto.'); end if;
  if p.enviada is null then return; end if;
  update app.pagos set enviada = null, enviada_por = null where id = p.id;
  update app.novedades set leida = coalesce(leida, now()) where pago_id = p.id and para = y.id and tipo = 'transferir';
  perform app.anotar(p.id, app.firma(y), 'Marcó que la transferencia todavía no se hizo', 'admin');
  if y.rol = 'equipo' then perform app.avisar(null, p.id, 'enviada', y.nombre || ' corrigió: la transferencia todavía no se hizo'); end if;
end $$;
revoke execute on function public.deshacer_enviada(uuid) from public, anon, authenticated;
grant execute on function public.deshacer_enviada(uuid) to authenticated;
