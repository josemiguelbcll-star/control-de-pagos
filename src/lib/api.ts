import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string, clave = import.meta.env.VITE_SUPABASE_KEY as string
export const configurado = !!(url && clave)
export const sb = createClient(url || 'http://localhost', clave || 'x', { auth: { detectSessionInUrl: false } })

/** Error con un mensaje listo para mostrar. */
export class Falla extends Error {}
/** La sesión dejó de servir, o falta un paso del ingreso: la app vuelve a preguntar quién sos. */
let alCortar: (motivo: string) => void = () => {}
export const cuandoCorte = (f: typeof alCortar) => { alCortar = f }

function traducir(m: string): Falla {
  if (['sesion_vencida', 'cambiar_clave', 'segundo_factor'].includes(m)) { alCortar(m); return new Falla('Tu sesión terminó. Volvé a ingresar.') }
  return new Falla(m)
}
export async function rpc<T = void>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await sb.rpc(fn, args)
  if (error) {
    if (error.code === 'P0001') throw traducir(error.message)
    if (error.code === 'PGRST301' || error.code === 'PGRST303' || /jwt/i.test(error.message)) throw traducir('sesion_vencida')
    console.error(fn, error)
    throw new Falla(navigator.onLine ? 'Algo falló. Probá de nuevo.' : 'No hay conexión. Revisá tu internet y probá de nuevo.')
  }
  return data as T
}
export async function servidor<T = void>(accion: string, cuerpo: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await sb.functions.invoke('servidor', { body: { accion, ...cuerpo } })
  if (error) { console.error(accion, error); throw new Falla(navigator.onLine ? 'Algo falló. Probá de nuevo.' : 'No hay conexión. Revisá tu internet y probá de nuevo.') }
  if (data.error) throw traducir(data.error)
  return data.ok as T
}

// ---------- archivos ----------
const TIPOS: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain', csv: 'text/csv' }
export const ACEPTA = 'image/*,.pdf,.xlsx,.xls,.csv,.docx,.txt'

/** Las fotos muy pesadas, o en un formato que no se puede leer (HEIC), pasan a JPG. El resto queda intacto. */
export async function preparar(f: File): Promise<File> {
  const ext = f.name.split('.').pop()?.toLowerCase() ?? '', foto = f.type.startsWith('image/') || ['heic', 'heif'].includes(ext)
  if (foto && (f.size > 3.5e6 || !/^image\/(jpeg|png|webp|gif)$/.test(f.type))) {
    let b: ImageBitmap
    try { b = await createImageBitmap(f) } catch { throw new Falla('No se pudo abrir la foto. Sacá una captura de pantalla y subila.') }
    const k = Math.min(1, 2600 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k
    c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height)
    const j = await new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', 0.9)); if (!j) throw new Falla('No se pudo procesar la foto.')
    return new File([j], f.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
  }
  if (!foto && !TIPOS[ext]) throw new Falla('Ese formato no se acepta. Subí PDF, foto, Excel o Word (.docx).')
  if (f.size > 20e6) throw new Falla('El archivo supera los 20 MB.')
  if (!f.size) throw new Falla('El archivo está vacío.')
  return f
}
const INVISIBLES = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u00AD]/g
/** Saca los caracteres invisibles que agrega WhatsApp: pueden quedar metidos en el número de cuenta. */
export const limpiarMensaje = (t: string) => t.replace(INVISIBLES, '').replace(/\u00A0/g, ' ').replace(/\r\n?/g, '\n').trim()
export const mensajeAArchivo = (t: string) => new File([limpiarMensaje(t)], 'Mensaje de WhatsApp.txt', { type: 'text/plain' })
/** Lo último que se copió: una imagen o un texto. Si el teléfono no da permiso, devuelve null y se pega a mano. */
export async function loCopiado(): Promise<File | string | null> {
  try {
    if (navigator.clipboard.read) {
      const l = await navigator.clipboard.read()
      for (const i of l) { const m = i.types.find(t => t.startsWith('image/')); if (m) { const b = await i.getType(m); return new File([b], `Imagen de WhatsApp.${m.split('/')[1].replace('jpeg', 'jpg')}`, { type: m }) } }
      for (const i of l) if (i.types.includes('text/plain')) return await (await i.getType('text/plain')).text()
      return null
    }
    return await navigator.clipboard.readText()
  } catch { return null }
}
export async function subir(f: File, yo: string) {
  const ext = f.name.split('.').pop()?.toLowerCase() ?? '', mime = f.type.startsWith('image/') ? f.type : TIPOS[ext] ?? 'application/octet-stream'
  const huella = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('')
  const ruta = `${yo}/${crypto.randomUUID()}/documento.${ext || 'bin'}`
  const { error } = await sb.storage.from('documentos').upload(ruta, new Blob([f], { type: mime }), { contentType: mime })
  if (error) { console.error(error); throw new Falla('No se pudo subir el archivo. Revisá tu conexión y probá de nuevo.') }
  return { ruta, nombre: f.name, mime, bytes: f.size, huella }
}
/** Enlace privado que vence en 5 minutos. */
export async function enlace(ruta: string): Promise<string> {
  const { data, error } = await sb.storage.from('documentos').createSignedUrl(ruta, 300)
  if (error) throw new Falla('No se pudo abrir el archivo. Actualizá la pantalla y probá de nuevo.')
  return data.signedUrl
}
