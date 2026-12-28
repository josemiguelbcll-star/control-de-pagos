// Revisa un proyecto ya publicado desde afuera, como lo haría un extraño. Usa solo la clave pública.
//   VITE_SUPABASE_URL=… VITE_SUPABASE_KEY=… npm run verificar
import { createClient } from '@supabase/supabase-js'
const url = process.env.VITE_SUPABASE_URL, k = process.env.VITE_SUPABASE_KEY; if (!url || !k) { console.error('Faltan VITE_SUPABASE_URL y VITE_SUPABASE_KEY.'); process.exit(1) }
const sb = createClient(url, k, { auth: { persistSession: false } }); let mal = 0
const ver = (t, ok, d = '') => { console.log(ok ? 'ok   ' : 'MAL  ', t, ok ? '' : d); if (!ok) mal++ }
for (const [f, a] of [['listar_pagos', {}], ['yo', {}], ['srv_ingreso', { p_usuario: 'x' }], ['srv_kyc_guardar', { p_nombre: 'x', p_ficha: {} }]]) { const { error } = await sb.rpc(f, a); ver(`${f} no se puede llamar sin sesión`, !!error && error.code !== 'PGRST202', error ? 'la función no existe: ¿corriste las migraciones?' : 'respondió') }
{ const { error } = await sb.schema('app').from('pagos').select('*').limit(1); ver('las tablas no están expuestas', !!error, 'se pudo leer app.pagos') }
{ const { error } = await sb.auth.signUp({ email: `prueba-${Date.now()}@acceso.invalid`, password: 'Prueba-1234-abcd' }); ver('no se puede crear una cuenta desde afuera', !!error, 'desactivá "Allow new users to sign up" y borrá el usuario de prueba') }
{ const { data } = await sb.storage.from('documentos').list(); ver('los archivos no se listan', !data?.length, 'el bucket responde') }
{ const r = await fetch(`${url}/storage/v1/object/public/documentos/x`); ver('el bucket es privado', !r.ok) }
{ const { data, error } = await sb.functions.invoke('servidor', { body: { accion: 'ingreso', usuario: 'no-existe-' + Date.now(), clave: 'x' } }); ver('el servidor responde y no dice si el usuario existe', !error && /Usuario o contraseña/.test(data?.error ?? ''), error?.message ?? JSON.stringify(data)) }
{ const { data } = await sb.functions.invoke('servidor', { body: { accion: 'kyc', id: 'x' } }); ver('el servidor no hace nada sin sesión', !!data?.error, JSON.stringify(data)) }
console.log(mal ? `\n${mal} punto(s) para corregir antes de abrir la app.` : '\nTodo en orden.'); process.exit(mal ? 1 : 0)
