// Acciones del servidor, sin depender de dónde corren: en Supabase o en el entorno local de pruebas.
import { type Archivo, bloques, type Config, investigar, leerGiro, leerPago } from './lectura.ts'

export type Sesion = { access_token: string; refresh_token: string }
export type Medios = {
  usuario: (token: string, fn: string, args?: Record<string, unknown>) => Promise<any>
  servidor: (fn: string, args?: Record<string, unknown>) => Promise<any>
  descargar: (ruta: string) => Promise<Uint8Array>
  aTexto: (a: Archivo) => Promise<string>
  /** null si la clave es incorrecta. Cualquier otro problema se lanza como error. */
  entrar: (correo: string, clave: string) => Promise<Sesion | null>
  crear: (correo: string, clave: string) => Promise<string>
  borrar: (id: string) => Promise<void>
  cambiarClave: (id: string, clave: string) => Promise<void>
  correoDe: (id: string) => Promise<string>
  segundoPlano: (p: Promise<unknown>) => void
  ia: Config | null
  /** Solo para la demo local, cuando no hay clave de Claude. */
  simular?: { pago: () => any; giro: (doc: any) => any; kyc: () => any }
}
export class Aviso extends Error {}
const MAL = 'Usuario o contraseña incorrectos. Después de 5 intentos seguidos el acceso se bloquea y lo libera quien te lo dio.'
const txt = (v: unknown, max = 300) => typeof v === 'string' ? v.slice(0, max) : ''

function claveValida(c: unknown, usuario: string): string {
  if (typeof c !== 'string' || c.length < 10) throw new Aviso('La contraseña necesita al menos 10 caracteres.')
  if (c.length > 72) throw new Aviso('La contraseña puede tener hasta 72 caracteres.')
  if (c.toLowerCase().includes(usuario.toLowerCase())) throw new Aviso('La contraseña no puede incluir el usuario.')
  return c
}

export async function atender(m: Medios, token: string, b: Record<string, any>): Promise<any> {
  if (b.accion === 'ingreso') {
    const c = await m.servidor('srv_ingreso', { p_usuario: txt(b.usuario, 60) })
    let s: Sesion | null = null
    if (c?.correo) try { s = await m.entrar(c.correo, txt(b.clave, 100)) } catch (e) { console.error('ingreso', e); await m.servidor('srv_ingreso_anular', { p_id: c.id }); throw new Aviso('El ingreso está demorado. Esperá un minuto y probá de nuevo.') }
    if (!s || !(await m.servidor('srv_ingreso_ok', { p_id: c.id }))) throw new Aviso(MAL)
    return s
  }
  if (!token) throw new Aviso('sesion_vencida')

  if (b.accion === 'crear_cuenta') {
    const a = await m.usuario(token, 'autorizar_cuenta', { p_accion: 'crear', p_usuario: txt(b.usuario, 60), p_nombre: txt(b.nombre) })
    const clave = claveValida(b.clave, a.usuario)
    // El correo es interno y al azar: conocer el usuario no alcanza para probar claves por fuera de este ingreso.
    const id = await m.crear(crypto.randomUUID() + '@acceso.invalid', clave)
    try { await m.servidor('srv_crear_perfil', { p_id: id, p_quien: a.quien, p_nombre: txt(b.nombre), p_contacto: txt(b.contacto), p_usuario: a.usuario, p_debe: b.debe !== false }) }
    catch (e) { await m.borrar(id); throw e }
    return { id }
  }
  if (b.accion === 'cambiar_clave') {
    const a = await m.usuario(token, 'autorizar_cuenta', { p_accion: 'clave', p_id: b.id })
    await m.cambiarClave(b.id, claveValida(b.clave, a.usuario))
    await m.servidor('srv_clave_cambiada', { p_id: b.id, p_quien: a.quien, p_debe: b.debe !== false })
    return { ok: true }
  }
  if (b.accion === 'mi_clave') {
    const y = await m.usuario(token, 'yo'), clave = claveValida(b.nueva, y.usuario), correo = await m.correoDe(y.id)
    if (!y.debe_cambiar) {
      const c = await m.servidor('srv_ingreso', { p_usuario: y.usuario })
      if (!c || !(await m.entrar(correo, txt(b.actual, 100)))) throw new Aviso('La contraseña actual no es correcta.')
    }
    if (await m.entrar(correo, clave)) throw new Aviso('Elegí una contraseña distinta de la actual.')
    await m.cambiarClave(y.id, clave)
    await m.servidor('srv_clave_cambiada', { p_id: y.id, p_quien: y.id, p_debe: false })
    return m.entrar(correo, clave)
  }
  if (b.accion === 'leer') {
    await m.usuario(token, 'ver_pago', { p_id: b.id }) // corta si no es suyo
    const y = await m.usuario(token, 'yo'), t = await m.servidor('srv_tomar_lectura', { p_id: b.id, p_reintento: y.rol === 'admin' && !!b.reintento })
    if (t) m.segundoPlano(leer(m, b.id, t))
    return { ok: true }
  }

  // De acá en adelante, solo el administrador con segundo factor.
  await m.usuario(token, 'listar_sociedades')
  if (b.accion === 'comprobante') {
    const d = await m.servidor('srv_documento', { p_doc: b.doc })
    if (!d) throw new Aviso('No encontramos ese documento.')
    m.segundoPlano(comprobante(m, d)); return { ok: true }
  }
  if (b.accion === 'kyc') {
    const p = await m.usuario(token, 'ver_pago', { p_id: b.id })
    if (p.datos.holderType !== 'empresa' || !p.datos.beneficiary) throw new Aviso('El KYC automático es solo para empresas.')
    if (p.interno.kyc && !b.forzar) return p.interno.kyc
    if (!m.ia && !m.simular) throw new Aviso('Falta configurar la clave de Claude en el servidor.')
    let f: any
    try { f = m.ia ? await investigar(m.ia, p.datos.beneficiary, p.datos.address) : m.simular!.kyc() } catch (e) { console.error('kyc', e); throw new Aviso('No se pudo completar el KYC. Probá de nuevo.') }
    await m.servidor('srv_kyc_guardar', { p_nombre: p.datos.beneficiary, p_ficha: f }); return f
  }
  throw new Aviso('Acción desconocida.')
}

const traer = (m: Medios, docs: any[]) => Promise.all(docs.map(async d => ({ nombre: d.nombre, mime: d.mime, bytes: await m.descargar(d.ruta) })))
const porque = (e: unknown) => { console.error('lectura', e); return e instanceof Error && !e.message.startsWith('Claude') && e.message.length < 120 ? e.message : 'No se pudo leer el documento.' }

async function leer(m: Medios, id: string, t: any) {
  const guardar = (l: any, dudas: string[], error: string | null) => m.servidor('srv_guardar_lectura', { p_id: id, p_inicio: t.inicio, p_lectura: l, p_dudas: dudas, p_error: error })
  try {
    if (!m.ia && !m.simular) throw new Error('Falta configurar la clave de Claude en el servidor.')
    const r = m.ia ? await leerPago(m.ia, await bloques(await traer(m, t.documentos), m.aTexto)) : { lectura: m.simular!.pago(), dudas: [] }
    await guardar(r.lectura, r.dudas, null)
  } catch (e) { await guardar(null, [], porque(e)) }
}
async function comprobante(m: Medios, d: any) {
  try {
    if (!m.ia && !m.simular) throw new Error('Falta configurar la clave de Claude en el servidor.')
    const l = m.ia ? await leerGiro(m.ia, await bloques(await traer(m, [d]), m.aTexto)) : await m.simular!.giro(d)
    await m.servidor('srv_guardar_comprobante', { p_doc: d.id, p_lectura: l, p_error: null })
  } catch (e) { await m.servidor('srv_guardar_comprobante', { p_doc: d.id, p_lectura: null, p_error: porque(e) }) }
}
