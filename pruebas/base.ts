import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

export async function crearBase() {
  const db = new PGlite()
  await db.exec(readFileSync('dev/supabase-minimo.sql', 'utf8'))
  for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'))
  await db.exec(`insert into app.sociedades (nombre, cuenta) values ('EMPRESA UNO LLC', 'Checking - *00')`)
  const srv = async (fn: string, args: Record<string, unknown> = {}) => llamar(db, 'service_role', {}, fn, args)
  const nuevo = async (quien: string | null, nombre: string, usuario: string) => {
    const id = randomUUID()
    await db.query('insert into auth.users (id, email) values ($1, $2)', [id, id + '@acceso.invalid'])
    if (quien) await srv('srv_crear_perfil', { p_id: id, p_quien: quien, p_nombre: nombre, p_contacto: '', p_usuario: usuario, p_debe: false })
    else { await srv('srv_crear_admin', { p_id: id, p_nombre: nombre, p_usuario: usuario }); await db.query('update app.perfiles set debe_cambiar = false where id = $1', [id]) }
    return id
  }
  const como = (sub: string, aal = 'aal2', iat = Math.floor(Date.now() / 1000) + 5) => (fn: string, args: Record<string, unknown> = {}) => llamar(db, 'authenticated', { sub, aal, iat }, fn, args)
  const archivo = async (sub: string, nombre = 'proforma.pdf', huella = '') => {
    const ruta = `${sub}/${randomUUID()}/${nombre}`
    await db.query(`insert into storage.objects (bucket_id, name) values ('documentos', $1)`, [ruta])
    return { ruta, nombre, mime: 'application/pdf', bytes: 1000, huella }
  }
  const ve = async (sub: string, ruta: string) => {
    return db.transaction(async t => {
      await t.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, aal: 'aal2', iat: Math.floor(Date.now() / 1000) + 5 })])
      await t.exec('set local role authenticated')
      return (await t.query('select 1 from storage.objects where name = $1', [ruta])).rows.length === 1
    })
  }
  const admin = await nuevo(null, 'Administrador', 'admin')
  const a = await nuevo(admin, 'Importadora Prueba', 'importadora')
  const b = await nuevo(admin, 'Otra Empresa', 'otra.empresa')
  await como(admin)('cambiar_acceso', { p_id: a, p_accion: 'permitir_cuentas' })
  const f = await nuevo(a, 'Ferretería Prueba', 'ferreteria')
  return { db, srv, nuevo, como, archivo, ve, admin, a, b, f }
}

async function llamar(db: PGlite, rol: string, claims: object, fn: string, args: Record<string, unknown>): Promise<any> {
  const k = Object.keys(args)
  return db.transaction(async t => {
    await t.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
    await t.exec(`set local role ${rol}`)
    const r = await t.query<any>(`select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(', ')}) as r`, k.map(x => args[x]))
    return r.rows[0]?.r
  })
}

export const LECTURA = {
  docType: 'proforma', issuer: 'Ningbo Ejemplo Pump Co., Ltd.', beneficiary: 'Ningbo Ejemplo Pump Co., Ltd.', holderType: 'empresa', address: '88 Muestra Road, Ningbo, China',
  street: '88 Muestra Road', city: 'Ningbo', province: 'Zhejiang', country: 'CHN', bankCity: 'Ningbo', bankCountry: 'CHN', bank: 'Example Harbour Bank', bankAddress: '12 Demo Avenue',
  account: '3901 0000 1234 5678 901', swift: 'EXMPCN22XXX', bankCode: '', intermediary: '', currency: 'USD', ref: 'PI NH-2041', total: 18450, terms: '30% anticipo, 70% antes del embarque', validUntil: '', buyer: '', goods: 'Bombas',
}
export const SWIFT = { amount: 5535, currency: 'USD', beneficiary: 'NINGBO EJEMPLO PUMP CO LTD', account: '3901000012345678901', swift: 'EXMPCN22', ref: '', uetr: '', charges: 'SHA' }
