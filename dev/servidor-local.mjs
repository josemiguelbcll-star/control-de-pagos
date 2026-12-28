// Todo el sistema en tu computadora, sin Supabase: base de datos real en memoria, archivos, ingreso y segundo factor.
//   npm run demo        → abre http://localhost:5173
// Los datos se borran al cerrar. No usar para operar.
import { createServer } from 'node:http'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { atender, Aviso } from '../supabase/functions/_shared/nucleo.ts'

const PUERTO = 54329, SECRETO = randomBytes(32), b64 = x => Buffer.from(x).toString('base64url')
const db = new PGlite(); await db.exec(readFileSync('dev/supabase-minimo.sql', 'utf8'))
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'))
const factores = new Map()
const firmar = (sub, aal, session_id) => { const iat = Math.floor(Date.now() / 1000), c = b64('{"alg":"HS256","typ":"JWT"}') + '.' + b64(JSON.stringify({ sub, aal, session_id, role: 'authenticated', iat, exp: iat + 3600, amr: [{ method: 'password', timestamp: iat }] })); return c + '.' + createHmac('sha256', SECRETO).update(c).digest('base64url') }
const leerToken = t => { const [h, p, f] = String(t).split('.'); if (!f || createHmac('sha256', SECRETO).update(h + '.' + p).digest('base64url') !== f) return null; const c = JSON.parse(Buffer.from(p, 'base64url')); return c.exp > Date.now() / 1000 ? c : null }
const usuario = async id => ({ id, aud: 'authenticated', role: 'authenticated', email: (await db.query('select email from auth.users where id=$1', [id])).rows[0]?.email, factors: (factores.get(id) ?? []).map(({ secreto, ...f }) => f), app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() })
const sesion = async (id, aal = 'aal1', sid) => { sid ??= (await db.query('insert into auth.sessions (user_id) values ($1) returning id', [id])).rows[0].id; return { access_token: firmar(id, aal, sid), refresh_token: sid + '.' + aal, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: await usuario(id) } }
const rpc = (rol, claims, fn, a = {}) => { if (!/^[a-z_]+$/.test(fn)) throw new Aviso('?'); const k = Object.keys(a).filter(x => /^[a-z_]+$/.test(x)); return db.transaction(async t => { await t.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify(claims ?? {})]); await t.exec('set local role ' + rol); return (await t.query(`select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(',')}) as r`, k.map(x => a[x]))).rows[0]?.r ?? null }) }
const totp = (s, d = 0) => { const n = Buffer.alloc(8); n.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + d)); const h = createHmac('sha1', s).update(n).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0') }
const b32 = b => { let r = '', v = 0, n = 0; for (const x of b) { v = v << 8 | x; n += 8; while (n >= 5) { r += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[v >> (n -= 5) & 31]; v &= (1 << n) - 1 } } return r }

const ejemplo = { docType: 'proforma', issuer: 'Ningbo Ejemplo Pump Co., Ltd.', beneficiary: 'Ningbo Ejemplo Pump Co., Ltd.', holderType: 'empresa', address: '88 Muestra Road, Ningbo, Zhejiang, China', street: '88 Muestra Road', city: 'Ningbo', province: 'Zhejiang', country: 'CHN', bankCity: 'Ningbo', bankCountry: 'CHN', bank: 'Example Harbour Bank, Ningbo Branch', bankAddress: '12 Demo Avenue, Ningbo, China', account: '3901 0000 1234 5678 901', swift: 'EXMPCN22XXX', bankCode: '', intermediary: '', currency: 'USD', ref: 'PI NH-2041', total: 18450, terms: '30% anticipo, 70% antes del embarque', validUntil: '', buyer: 'Importadora Demo', goods: 'Bombas centrífugas' }
const llamarUsuario = async (token, fn, args) => { const c = leerToken(token); if (!c) throw new Aviso('sesion_vencida'); try { return await rpc('authenticated', c, fn, args) } catch (e) { throw e.code === 'P0001' ? new Aviso(e.message) : e } }
const medios = {
  usuario: llamarUsuario,
  servidor: async (fn, args) => { try { return await rpc('service_role', {}, fn, args) } catch (e) { throw e.code === 'P0001' ? new Aviso(e.message) : e } },
  descargar: async r => (await db.query('select contenido from storage.objects where name=$1', [r])).rows[0].contenido,
  aTexto: async a => new TextDecoder().decode(a.bytes),
  entrar: async (correo, clave) => { const u = (await db.query('select id from auth.users where email=$1 and clave=$2', [correo, clave])).rows[0]; if (!u) return null; const s = await sesion(u.id); return { access_token: s.access_token, refresh_token: s.refresh_token } },
  crear: async (correo, clave) => (await db.query('insert into auth.users (email, clave) values ($1,$2) returning id', [correo, clave])).rows[0].id,
  borrar: async id => { await db.query('delete from auth.users where id=$1', [id]) },
  cambiarClave: async (id, clave) => { await db.query('update auth.users set clave=$2 where id=$1', [id, clave]) },
  correoDe: async id => (await usuario(id)).email,
  segundoPlano: p => { p.catch(console.error) },
  ia: process.env.ANTHROPIC_API_KEY ? { clave: process.env.ANTHROPIC_API_KEY, modelo: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-6' } : null,
  // Sin clave de Claude, la lectura se simula: devuelve siempre la proforma de ejemplo. Un SWIFT con "mal" en el nombre no coincide.
  simular: { pago: () => ejemplo, kyc: () => ({ nivel: 'consistente', resumen: 'KYC simulado de la demo local.', registro: 'Activa', constitucion: 'Marzo de 2009', direccion: 'Coincide', actividad: 'Fabricación', web: 'No encontrado', sanciones: 'Sin menciones', alertas: [], fuentes: [] }),
    giro: async d => { const p = (await db.query('select monto::text, moneda, datos from app.pagos where id=$1', [d.pago_id])).rows[0]; return { amount: Number(p.monto), currency: p.moneda, beneficiary: p.datos.beneficiary, account: p.datos.account + (/mal/i.test(d.nombre) ? '9' : ''), swift: p.datos.swift, ref: '', uetr: '', charges: 'SHA' } } },
}
const CLAVE = 'demo-clave-2026', alta = async (quien, usuario, nombre) => { const id = await medios.crear(randomUUID() + '@acceso.invalid', CLAVE); quien ? await medios.servidor('srv_crear_perfil', { p_id: id, p_quien: quien, p_nombre: nombre, p_contacto: '', p_usuario: usuario, p_debe: false }) : await medios.servidor('srv_crear_admin', { p_id: id, p_nombre: nombre, p_usuario: usuario }); await db.query('update app.perfiles set debe_cambiar=false where id=$1', [id]); return id }
const ad = await alta(null, 'admin', 'Administrador'), cl = await alta(ad, 'importadora.demo', 'Importadora Demo'); await alta(ad, 'andina.demo', 'Andina Demo')
await db.query('update app.perfiles set puede_abrir=true where id=$1', [cl]); await alta(cl, 'ferreteria.demo', 'Ferretería Demo')
await db.query(`insert into app.sociedades (nombre, cuenta, creado) values ('EMPRESA UNO LLC','Checking - *00','2026-01-01'), ('EMPRESA DOS LLC','','2026-01-02')`)
if (process.env.SIN_2FA) await db.exec('update app.ajustes set exige_segundo_factor=false')

createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x'), dar = (x, s = 200) => { r.writeHead(s, { 'content-type': 'application/json' }); r.end(JSON.stringify(x)) }
  r.setHeader('access-control-allow-origin', '*'); r.setHeader('access-control-allow-headers', '*'); r.setHeader('access-control-allow-methods', '*'); if (q.method === 'OPTIONS') return r.end()
  const partes = []; for await (const c of q) partes.push(c); const crudo = Buffer.concat(partes), cuerpo = () => { try { return JSON.parse(crudo) } catch { return {} } }
  const token = (q.headers.authorization ?? '').replace('Bearer ', ''), yo = leerToken(token), p = u.pathname
  // Con FUNCION=http://… el navegador usa la función de producción (Deno) y acá se atiende a su clave secreta.
  const interno = !!process.env.FUNCION && token === 'secreta-local'
  try {
    if (p === '/functions/v1/servidor' && process.env.FUNCION) { const x = await fetch(process.env.FUNCION, { method: 'POST', headers: { authorization: q.headers.authorization ?? '', 'content-type': 'application/json' }, body: crudo }); return dar(await x.json(), x.status) }
    if (interno && p.startsWith('/rest/v1/rpc/')) return dar(await rpc('service_role', {}, p.slice(13), cuerpo()))
    if (interno && p === '/auth/v1/admin/users') { const c = cuerpo(); return dar({ id: await medios.crear(c.email, c.password), email: c.email }) }
    if (interno && p.startsWith('/auth/v1/admin/users/')) { const id = p.split('/').pop(); if (q.method === 'PUT') await medios.cambiarClave(id, cuerpo().password); if (q.method === 'DELETE') await medios.borrar(id); return dar(await usuario(id)) }
    if (interno && q.method === 'GET' && p.startsWith('/storage/v1/object/documentos/')) { const o = (await db.query('select contenido, mime from storage.objects where name=$1', [decodeURIComponent(p.slice(30))])).rows[0]; r.writeHead(200, { 'content-type': o.mime }); return r.end(o.contenido) }
    if (p === '/auth/v1/token' && u.searchParams.get('grant_type') === 'password') { const c = cuerpo(), s = await medios.entrar(c.email, c.password); return s ? dar({ ...s, token_type: 'bearer', expires_in: 3600, user: await usuario(leerToken(s.access_token).sub) }) : dar({ code: 'invalid_credentials', error_code: 'invalid_credentials', message: 'x' }, 400) }
    if (p.startsWith('/rest/v1/rpc/')) { if (!yo) return dar({ message: 'sesion_vencida', code: 'P0001' }, 401); return dar(await rpc('authenticated', yo, p.slice(13), cuerpo())) }
    if (p === '/functions/v1/servidor') { try { return dar({ ok: await atender(medios, yo ? token : '', cuerpo()) }) } catch (e) { if (!(e instanceof Aviso)) console.error(e); return dar({ error: e instanceof Aviso ? e.message : 'Algo falló en el servidor.' }) } }
    if (p === '/auth/v1/token') { const [sid, aal] = String(cuerpo().refresh_token).split('.'), s = (await db.query('select user_id from auth.sessions where id::text=$1', [sid])).rows[0]; return s ? dar(await sesion(s.user_id, aal, sid)) : dar({ code: 'refresh_token_not_found', message: 'x' }, 400) }
    if (p === '/auth/v1/logout') return dar({})
    if (p.startsWith('/auth/v1/')) {
      if (!yo) return dar({ message: 'x' }, 401); const l = factores.get(yo.sub) ?? [], id = p.split('/')[4], f = l.find(x => x.id === id)
      if (p === '/auth/v1/user') return dar(await usuario(yo.sub))
      if (p === '/auth/v1/factors') { const secreto = randomBytes(20), n = { id: randomUUID(), factor_type: 'totp', status: 'unverified', friendly_name: '', created_at: '', updated_at: '' }; factores.set(yo.sub, [...l, { ...n, secreto }]); return dar({ ...n, type: 'totp', totp: { qr_code: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#fff"/><path d="M1 1h3v3H1zM6 1h3v3H6zM1 6h3v3H1zM6 6h1v1H6z"/></svg>', secret: b32(secreto), uri: 'otpauth://' } }) }
      if (f && q.method === 'DELETE') { factores.set(yo.sub, l.filter(x => x !== f)); return dar({ id }) }
      if (f && p.endsWith('/challenge')) return dar({ id: randomUUID(), type: 'totp', expires_at: 0 })
      if (f && p.endsWith('/verify')) { if (![0, -1, 1].some(d => totp(f.secreto, d) === cuerpo().code)) return dar({ code: 'mfa_verification_failed', message: 'x' }, 400); f.status = 'verified'; return dar(await sesion(yo.sub, 'aal2', yo.session_id)) }
    }
    if (p.startsWith('/storage/v1/object/')) {
      const ruta = decodeURIComponent(p.replace(/^\/storage\/v1\/object\/(sign\/)?documentos\//, ''))
      if (q.method === 'GET') { const c = leerToken(u.searchParams.get('token')); const o = (await db.query('select contenido, mime from storage.objects where name=$1', [ruta])).rows[0]; if (c?.sub !== ruta || !o) return dar({}, 400); r.writeHead(200, { 'content-type': o.mime, ...(u.searchParams.has('download') ? { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(u.searchParams.get('download'))}` } : {}) }); return r.end(o.contenido) }
      if (!yo) return dar({ message: 'x' }, 401)
      const con = async f => db.transaction(async t => { await t.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify(yo)]); await t.exec('set local role authenticated'); return f(t) })
      if (p.includes('/object/sign/')) { const o = await con(t => t.query('select 1 from storage.objects where name=$1', [ruta])); return o.rows.length ? dar({ signedURL: `/object/sign/documentos/${ruta}?token=${firmar(ruta, '', '')}` }) : dar({ message: 'Object not found' }, 400) }
      let bytes = crudo, mime = q.headers['content-type']; if (mime?.startsWith('multipart/')) { const a = [...(await new Response(crudo, { headers: { 'content-type': mime } }).formData()).values()].find(v => typeof v !== 'string'); bytes = Buffer.from(await a.arrayBuffer()); mime = a.type }
      await con(t => t.query(`insert into storage.objects (bucket_id, name, contenido, mime) values ('documentos',$1,$2,$3)`, [ruta, bytes, mime])); return dar({ Key: ruta, Id: randomUUID() })
    }
    dar({ message: 'no existe ' + p }, 404)
  } catch (e) { dar({ message: e.message, code: e.code }, 400) }
}).listen(PUERTO)

process.env.VITE_SUPABASE_URL = `http://localhost:${PUERTO}`; process.env.VITE_SUPABASE_KEY = 'local'
const { createServer: vite } = await import('vite'); const v = await vite({ server: { port: +(process.env.PUERTO_WEB ?? 5173), strictPort: true } }); await v.listen(); v.printUrls()
console.log(`\nUsuarios de ejemplo, todos con la contraseña ${CLAVE}:\n  admin             administrador\n  importadora.demo  cliente con cuentas para sus clientes\n  andina.demo       cliente\n  ferreteria.demo   cliente final de importadora.demo\n${medios.ia ? '\nLectura real con Claude.' : '\nLectura simulada: definí ANTHROPIC_API_KEY para leer documentos de verdad.'}\n`)
