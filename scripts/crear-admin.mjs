// Crea el primer administrador. Pide la clave secreta del proyecto: no la guarda ni la muestra.
//   npm run crear-admin
import { createInterface } from 'node:readline/promises'
import { randomInt, randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

const l = createInterface({ input: process.stdin, output: process.stdout }), preguntar = async (t, d) => (await l.question(t)).trim() || d
const url = process.env.SUPABASE_URL ?? await preguntar('URL del proyecto (https://….supabase.co): '), secreta = process.env.SUPABASE_SECRET ?? await preguntar('Clave secreta (sb_secret_… o service_role): ')
const nombre = await preguntar('Tu nombre: '), usuario = (await preguntar('Usuario para ingresar: ')).toLowerCase(); l.close()
if (!/^[a-z0-9][a-z0-9._@-]{3,39}$/.test(usuario) || nombre.length < 2) { console.error('El usuario necesita de 4 a 40 caracteres, y el nombre al menos 2.'); process.exit(1) }
const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789', clave = Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => a[randomInt(a.length)]).join('')).join('-')
const sb = createClient(url, secreta, { auth: { persistSession: false } })
const { data, error } = await sb.auth.admin.createUser({ email: randomUUID() + '@acceso.invalid', password: clave, email_confirm: true })
if (error) { console.error('No se pudo crear:', error.message); process.exit(1) }
const r = await sb.rpc('srv_crear_admin', { p_id: data.user.id, p_nombre: nombre, p_usuario: usuario })
if (r.error) { await sb.auth.admin.deleteUser(data.user.id); console.error('No se pudo crear:', r.error.message); process.exit(1) }
console.log(`\nListo. Usuario: ${usuario}\nContraseña temporal: ${clave}\n\nAl entrar configurás la verificación en dos pasos y elegís tu contraseña.`)
