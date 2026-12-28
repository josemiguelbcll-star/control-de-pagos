// Función de Supabase. Usa la clave secreta del proyecto, que nunca llega al navegador.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0'
import { textoDe } from '../_shared/texto.ts'
import { Aviso, atender, type Medios } from '../_shared/nucleo.ts'

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void }
const env = (k: string) => Deno.env.get(k) ?? ''
const clave = (nuevas: string, vieja: string) => { try { return JSON.parse(env(nuevas)).default as string || env(vieja) } catch { return env(vieja) } }
const URL_ = env('SUPABASE_URL'), PUBLICA = clave('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'), SECRETA = clave('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
const sinSesion = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
const sr = createClient(URL_, SECRETA, sinSesion)
const rpc = async (c: any, fn: string, args = {}) => { const { data, error } = await c.rpc(fn, args); if (error) throw error.code === 'P0001' ? new Aviso(error.message) : new Error(`${fn}: ${error.message}`); return data }

const medios: Medios = {
  usuario: (token, fn, args) => rpc(createClient(URL_, PUBLICA, { ...sinSesion, global: { headers: { Authorization: `Bearer ${token}` } } }), fn, args),
  servidor: (fn, args) => rpc(sr, fn, args),
  descargar: async ruta => { const { data, error } = await sr.storage.from('documentos').download(ruta); if (error) throw error; return new Uint8Array(await data.arrayBuffer()) },
  aTexto: textoDe,
  entrar: async (email, password) => { const { data, error } = await createClient(URL_, PUBLICA, sinSesion).auth.signInWithPassword({ email, password }); if (error && error.code !== 'invalid_credentials') throw error; return data.session && { access_token: data.session.access_token, refresh_token: data.session.refresh_token } },
  crear: async (email, password) => { const { data, error } = await sr.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error; return data.user.id },
  borrar: async id => { await sr.auth.admin.deleteUser(id) },
  cambiarClave: async (id, password) => { const { error } = await sr.auth.admin.updateUserById(id, { password }); if (error) throw error },
  correoDe: async id => { const { data, error } = await sr.auth.admin.getUserById(id); if (error) throw error; return data.user.email! },
  segundoPlano: p => EdgeRuntime.waitUntil(p),
  ia: env('ANTHROPIC_API_KEY') ? { clave: env('ANTHROPIC_API_KEY'), modelo: env('ANTHROPIC_MODEL') || 'claude-sonnet-5-6', url: env('ANTHROPIC_BASE_URL') || undefined } : null,
}

const cors = { 'Access-Control-Allow-Origin': env('ORIGEN') || '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const dar = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { ...cors, 'content-type': 'application/json' } })
  try {
    const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
    return dar({ ok: await atender(medios, token === PUBLICA ? '' : token, await req.json()) })
  } catch (e) {
    if (e instanceof Aviso) return dar({ error: e.message })
    console.error(e); return dar({ error: 'Algo falló en el servidor. Probá de nuevo.' })
  }
})
