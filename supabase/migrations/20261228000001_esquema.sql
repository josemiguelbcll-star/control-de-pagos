-- Control de pagos: tablas.
-- Todo vive en el esquema "app", que la API no expone. El navegador solo puede
-- llamar a las funciones de "public", y cada una valida quién es y qué puede hacer.

create schema if not exists app;
revoke all on schema app from public;

create table app.ajustes (
  id boolean primary key default true check (id),
  exige_segundo_factor boolean not null default true,
  zona text not null default 'America/Argentina/Salta'
);
insert into app.ajustes default values;

create table app.perfiles (
  id uuid primary key references auth.users(id) on delete restrict,
  rol text not null check (rol in ('admin','cliente','final')),
  cliente_id uuid references app.perfiles(id) on delete restrict,
  nombre text not null check (length(btrim(nombre)) between 2 and 120),
  contacto text not null default '' check (length(contacto) <= 200),
  usuario text not null unique check (usuario ~ '^[a-z0-9][a-z0-9._@-]{3,39}$'),
  puede_abrir boolean not null default false,
  activo boolean not null default true,
  debe_cambiar boolean not null default true,
  intentos int not null default 0,
  bloqueado_hasta timestamptz,
  ultimo_ingreso timestamptz,
  valido_desde timestamptz not null default date_trunc('second', now()),
  creado timestamptz not null default now(),
  check ((rol = 'final') = (cliente_id is not null))
);
create index on app.perfiles (cliente_id);

create table app.sociedades (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (length(btrim(nombre)) between 2 and 120),
  cuenta text not null default '' check (length(cuenta) <= 80),
  activa boolean not null default true,
  creado timestamptz not null default now()
);

create table app.pagos (
  id uuid primary key default gen_random_uuid(),
  num int generated always as identity (start with 101) unique,
  cliente_id uuid not null references app.perfiles(id),
  final_id uuid references app.perfiles(id),
  creado_por uuid not null references app.perfiles(id),
  monto numeric(14,2) not null check (monto > 0 and monto < 1000000000),
  moneda text not null check (moneda in ('USD','EUR')),
  estado text not null check (estado in ('por_enviar','corregir','en_revision','observada','aprobada','carta','cerrada','incidente','rechazada')),
  datos jsonb not null default '{}',
  mensaje_cliente text not null default '',
  mensaje_final text not null default '',
  ver_carta boolean not null default true,
  ver_swift boolean not null default false,
  sociedad_id uuid references app.sociedades(id),
  fecha_envio date,
  carta jsonb,
  carta_doc uuid,
  cargado timestamptz not null default now(),
  recibido timestamptz,
  aprobado timestamptz,
  aprobado_por uuid references app.perfiles(id),
  carta_en timestamptz,
  swift_en timestamptz,
  eliminado timestamptz,
  eliminado_por text,
  version int not null default 1
);
create index on app.pagos (cliente_id, cargado);
create index on app.pagos (final_id);
create index on app.pagos (estado);

-- Lo que nunca sale hacia un cliente: lectura, dudas, comparación, copias.
create table app.internos (
  pago_id uuid primary key references app.pagos(id),
  lectura jsonb,
  dudas text[] not null default '{}',
  lectura_estado text not null default 'pendiente' check (lectura_estado in ('pendiente','leyendo','ok','error')),
  lectura_error text not null default '',
  lectura_inicio timestamptz,
  corregido boolean not null default false,
  monto_antes numeric(14,2),
  moneda_antes text,
  monto_por text,
  advertencias_aprobadas jsonb,
  swift jsonb,
  swift_estado text check (swift_estado in ('leyendo','error','coincide','difiere')),
  swift_inicio timestamptz,
  carta_propia jsonb,
  copiado timestamptz
);

create table app.documentos (
  id uuid primary key default gen_random_uuid(),
  pago_id uuid not null references app.pagos(id),
  tipo text not null check (tipo in ('origen','carta','swift')),
  ruta text not null unique,
  nombre text not null,
  mime text not null default '',
  bytes bigint not null default 0,
  huella text not null default '',
  vigente boolean not null default true,
  subido_por uuid not null references app.perfiles(id),
  subido timestamptz not null default now()
);
create index on app.documentos (pago_id);
create index on app.documentos (huella);

create table app.historial (
  id bigint generated always as identity primary key,
  pago_id uuid not null references app.pagos(id),
  actor uuid,
  quien text not null,
  accion text not null,
  -- admin: solo el administrador. cliente: administrador y cliente. todos: también el cliente final.
  alcance text not null check (alcance in ('admin','cliente','todos')),
  en timestamptz not null default now()
);
create index on app.historial (pago_id);

create table app.historial_cuentas (
  id bigint generated always as identity primary key,
  perfil_id uuid not null references app.perfiles(id),
  quien text not null,
  accion text not null,
  en timestamptz not null default now()
);
create index on app.historial_cuentas (perfil_id);

create table app.novedades (
  id bigint generated always as identity primary key,
  para uuid references app.perfiles(id), -- null: administrador
  pago_id uuid not null references app.pagos(id),
  tipo text not null,
  titulo text not null,
  detalle text not null default '',
  en timestamptz not null default now(),
  leida timestamptz
);
create index on app.novedades (para, id desc);

create table app.kyc (
  clave text primary key,
  nombre text not null,
  ficha jsonb not null,
  en timestamptz not null default now()
);

-- El historial solo se agrega.
create function app.no_tocar() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'El historial no se puede modificar ni borrar.'; end $$;
create trigger fijo before update or delete on app.historial for each row execute function app.no_tocar();
create trigger fijo before update or delete on app.historial_cuentas for each row execute function app.no_tocar();

-- La versión cambia cada vez que cambia algo que el administrador tiene que mirar antes de aprobar.
create function app.subir_version() returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.monto, new.moneda, new.datos, new.estado, new.eliminado) is distinct from (old.monto, old.moneda, old.datos, old.estado, old.eliminado) then
    new.version := old.version + 1;
  end if;
  return new;
end $$;
create trigger version before update on app.pagos for each row execute function app.subir_version();

-- Segunda barrera: aunque alguien exponga el esquema por error, sin políticas no se lee nada.
alter table app.ajustes enable row level security;
alter table app.perfiles enable row level security;
alter table app.sociedades enable row level security;
alter table app.pagos enable row level security;
alter table app.internos enable row level security;
alter table app.documentos enable row level security;
alter table app.historial enable row level security;
alter table app.historial_cuentas enable row level security;
alter table app.novedades enable row level security;
alter table app.kyc enable row level security;

