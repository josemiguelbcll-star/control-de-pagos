import type { Estado, Pago, Rol } from './tipos'
import { dia, hoy, dmy } from './formato'

type P = Pick<Pago, 'estado' | 'carta_ok' | 'carta_obs'>
export type Etapa = { id: string; nombre: string; corto?: string; es: (p: P) => boolean }
const E = (id: string, nombre: string, ...estados: Estado[]): Etapa => ({ id, nombre, es: p => estados.includes(p.estado) })
/** La carta está subida y el cliente todavía no dijo nada. */
export const porConfirmar = (p: P) => p.estado === 'carta' && !p.carta_ok && !p.carta_obs
export const cartaObservada = (p: P) => p.estado === 'carta' && !p.carta_ok && !!p.carta_obs
export const paraPagar = (p: P) => p.estado === 'carta' && !!p.carta_ok
const FIN: Etapa[] = [E('aprobado', 'Aprobado', 'aprobada'), { id: 'confirmar', nombre: 'Carta por confirmar', corto: 'Confirmar carta', es: p => porConfirmar(p) || cartaObservada(p) }, { id: 'curso', nombre: 'Pago en curso', es: paraPagar }, E('swift', 'SWIFT subido', 'cerrada'), E('rechazado', 'Rechazado', 'rechazada')]
export const etapas = (rol: Rol, conFinales = false): Etapa[] => rol === 'admin'
  ? [E('aprobar', 'Por aprobar', 'en_revision'), { id: 'carta', nombre: 'Carta sin subir', corto: 'Subir la carta', es: p => p.estado === 'aprobada' || cartaObservada(p) }, { id: 'confirma', nombre: 'Confirma el cliente', corto: 'Confirma cliente', es: porConfirmar }, { id: 'swift', nombre: 'Para pagar', es: p => paraPagar(p) || p.estado === 'incidente' }, E('fin', 'Terminadas', 'cerrada'), E('devueltas', 'Devueltas', 'observada'), E('rechazadas', 'Rechazadas', 'rechazada')]
  : rol === 'cliente' ? [...(conFinales ? [E('enviar', 'Por enviar', 'por_enviar', 'corregir')] : []), E('aprobacion', 'En aprobación', 'en_revision', 'observada'), ...FIN]
  : [E('revision', 'En revisión', 'por_enviar', 'corregir', 'en_revision', 'observada'), E('proceso', 'En proceso', 'aprobada'), E('carta', 'Carta de pago', 'carta'), E('swift', 'SWIFT', 'cerrada'), E('rechazado', 'Rechazado', 'rechazada')]

/** Texto y aspecto del estado. El círculo se llena a medida que avanza el pago. */
export function etiqueta(p: P, rol: Rol): [string, string] {
  const e = p.estado
  if (e === 'carta' && rol === 'admin') return cartaObservada(p) ? ['Corregir la carta', 'h'] : p.carta_ok ? ['Para pagar', 's3'] : ['Confirma el cliente', 's2']
  if (rol === 'cliente' && porConfirmar(p)) return ['Confirmá la carta', 'h']
  if (rol === 'cliente' && cartaObservada(p)) return ['Corrigen la carta', 's2']
  if (rol === 'admin') return ({ por_enviar: ['Por enviar', 's1'], corregir: ['Por corregir', 'h0'], en_revision: ['Por aprobar', 's1'], observada: ['Devuelta', 'h0'], aprobada: ['Aprobada', 's2'], carta: ['Carta de pago', 's3'], cerrada: ['Terminada', 's4'], incidente: ['SWIFT no coincide', 'h'], rechazada: ['Rechazada', 'h0'] } as Record<Estado, [string, string]>)[e]
  if ((e === 'observada' && rol === 'cliente') || (e === 'corregir' && rol === 'final')) return ['Para corregir', 'h']
  if (e === 'corregir') return ['Lo corrige tu cliente', 's0']
  const t = etapas(rol, true).find(x => x.es(p))!
  return [t.nombre, { enviar: 's1', aprobacion: 's0', revision: 's0', aprobado: 's2', proceso: 's2', carta: 's3', curso: 's3', swift: 's4', rechazado: 'h0' }[t.id]!]
}

export type Filtros = { cliente: string; beneficiario: string; por: 'inicio' | 'aprobado' | 'carta_en' | 'swift_en'; periodo: 'todo' | 'hoy' | '7' | 'mes' | 'rango'; desde: string; hasta: string; q: string }
export const SIN: Filtros = { cliente: '', beneficiario: '', por: 'inicio', periodo: 'todo', desde: '', hasta: '', q: '' }
const plano = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export const hayFiltros = (f: Filtros) => !!f.q.trim() || !!f.cliente || !!f.beneficiario || f.periodo !== 'todo'
/** Fecha por la que se ordena: para el administrador, cuando le llegó; para el cliente, cuando se cargó. */
export const fechaDe = (p: Pago, por: Filtros['por'], rol: Rol) => dia(por === 'inicio' ? (rol === 'admin' ? p.recibido : p.cargado) : p[por])
export function filtrar(l: Pago[], f: Filtros, rol: Rol) {
  const a = f.periodo === 'hoy' ? hoy() : f.periodo === '7' ? hoy(-6) : f.periodo === 'mes' ? hoy().slice(0, 8) + '01' : f.desde, b = f.periodo === 'rango' ? f.hasta : hoy(), q = plano(f.q.trim())
  return l.filter(p => {
    if (q && !plano([p.beneficiario, p.cliente, p.final, p.codigo, p.ref].filter(Boolean).join(' ')).includes(q)) return false
    if (f.cliente === 'propias' ? p.final_id : f.cliente && p.cliente_id !== f.cliente && p.final_id !== f.cliente) return false
    if (f.beneficiario && p.beneficiario !== f.beneficiario) return false
    if (f.periodo === 'todo') return true
    const d = fechaDe(p, f.por, rol); return !!d && (!a || d >= a) && (!b || d <= b)
  })
}
export const ordenar = (l: Pago[], por: Filtros['por'], rol: Rol, asc: boolean) => [...l].sort((x, y) => { const a = fechaDe(x, por, rol), b = fechaDe(y, por, rol); if (!a !== !b) return a ? -1 : 1; return (a.localeCompare(b) || x.num - y.num) * (asc ? 1 : -1) })
export const textoPeriodo = (f: Filtros) => { const n = { inicio: 'Recibidas', aprobado: 'Aprobadas', carta_en: 'Con carta subida', swift_en: 'Con SWIFT subido' }[f.por]; return f.periodo === 'todo' ? 'Todas las fechas' : f.periodo === 'hoy' ? `${n} el ${dmy(hoy())}` : f.periodo === '7' ? `${n} del ${dmy(hoy(-6))} al ${dmy(hoy())}` : f.periodo === 'mes' ? `${n} del ${dmy(hoy().slice(0, 8) + '01')} al ${dmy(hoy())}` : n + (f.desde ? ' desde el ' + dmy(f.desde) : '') + (f.hasta ? ' hasta el ' + dmy(f.hasta) : '') }

/** Lo que le falta hacer al administrador, con los días corridos que lleva esperando. */
export const PENDIENTES = [
  { id: 'incidente', nombre: 'SWIFT que no coincide', ayuda: 'Contactá al banco, subí el SWIFT correcto o aceptalo si ya lo revisaste.', es: (p: Pago) => p.estado === 'incidente', desde: (p: Pago) => p.aprobado as string | null | undefined },
  { id: 'swift', nombre: 'Pagos por hacer', ayuda: 'El cliente confirmó la carta. Hacé el pago y subí el SWIFT para terminar.', es: paraPagar, desde: (p: Pago) => p.carta_ok },
  { id: 'obs', nombre: 'Cartas por corregir', ayuda: 'El cliente pidió un cambio. Corregila y volvé a subirla.', es: cartaObservada, desde: (p: Pago) => p.carta_en },
  { id: 'carta', nombre: 'Cartas por subir', ayuda: 'Están aprobadas y con la carta lista. Al subirla, el cliente la tiene que confirmar.', es: (p: Pago) => p.estado === 'aprobada' || (p.estado === 'cerrada' && !p.carta_en), desde: (p: Pago) => p.aprobado },
  { id: 'aprobar', nombre: 'Pagos por aprobar', ayuda: 'Miralos y decidí si los aprobás, devolvés o rechazás.', es: (p: Pago) => p.estado === 'en_revision', desde: (p: Pago) => p.recibido },
]
export const diasDesde = (d?: string | null) => (d ? Math.max(0, Math.round((+new Date(hoy() + 'T12:00') - +new Date(dia(d) + 'T12:00')) / 864e5)) : 0)
export const cuantosPendientes = (l: Pago[]) => { const v = l.filter(p => !p.eliminado); return PENDIENTES.reduce((n, x) => n + v.filter(x.es).length, 0) }

/** El próximo paso de cada pago, si le toca a quien mira. Siempre lleva a la ficha, donde se revisa antes de decidir. */
export function meToca(p: Pago, rol: Rol): string | null {
  const e = p.estado
  if (rol === 'admin') return e === 'en_revision' ? 'Revisar pago' : e === 'aprobada' ? 'Subir carta' : cartaObservada(p) ? 'Corregir carta' : paraPagar(p) ? 'Subir SWIFT' : e === 'incidente' ? 'Revisar SWIFT' : null
  if (rol === 'cliente') return porConfirmar(p) ? 'Revisar carta' : e === 'por_enviar' ? 'Revisar y enviar' : e === 'observada' ? 'Corregir pago' : null
  return e === 'corregir' ? 'Corregir pago' : null
}
/** Desde cuándo está parado en el paso actual. Vacío cuando ya terminó o no se sabe. */
export const paradoDesde = (p: Pago) => p.estado === 'en_revision' ? p.recibido ?? p.cargado : p.estado === 'por_enviar' ? p.cargado : p.estado === 'aprobada' ? p.aprobado : p.estado === 'carta' ? (cartaObservada(p) ? null : p.carta_ok ?? p.carta_en) : p.estado === 'incidente' ? p.aprobado : null
