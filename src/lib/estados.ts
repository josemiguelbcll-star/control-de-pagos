import type { Estado, Pago, Rol, Yo } from './tipos'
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
export function etiqueta(p: P & Partial<Pago>, rol: Rol, yo?: Yo): [string, string] {
  const e = p.estado, q = yo?.equipo
  if (q && (e === 'carta' || e === 'incidente') && p.carta_ok) {
    if (p.problema) return ['Con un problema', 'h']
    if (p.falta_fondos) return rol === 'admin' ? ['Falta tu OK', 'h'] : [`Espera el OK de ${q.admin}`, 's2']
    if (p.falta_visto) return yo!.permisos?.aprueba ? ['Falta tu aprobación', 'h'] : [`La aprueba ${nombres(q.aprueba) || q.admin}`, 's3']
    if (e === 'carta' && q.transfiere.length) return p.enviada ? ['Transferida, falta el SWIFT', yo!.permisos?.transfiere ? 'h' : 's3'] : yo!.permisos?.transfiere ? ['Para transferir', 'h'] : [`La transfiere ${nombres(q.transfiere)}`, 's3']
  }
  if (rol === 'equipo') rol = 'admin'
  if (e === 'carta' && rol === 'admin') return cartaObservada(p) ? ['Corregir la carta', 'h'] : p.carta_ok ? ['Para pagar', 's3'] : ['Confirma el cliente', 's2']
  if (rol === 'cliente' && porConfirmar(p)) return ['Confirmá la carta', 'h']
  if (rol === 'cliente' && cartaObservada(p)) return ['Corrigen la carta', 's2']
  if (rol === 'admin') return ({ por_enviar: ['Por enviar', 's1'], corregir: ['Por corregir', 'h0'], en_revision: ['Por aprobar', 's1'], observada: ['Devuelta', 'h0'], aprobada: ['Aprobada', 's2'], carta: ['Carta de pago', 's3'], cerrada: ['Terminada', 's4'], incidente: ['SWIFT no coincide', 'h'], rechazada: ['Rechazada', 'h0'] } as Record<Estado, [string, string]>)[e]
  if ((e === 'observada' && rol === 'cliente') || (e === 'corregir' && rol === 'final')) return ['Para corregir', 'h']
  if (e === 'corregir') return ['Lo corrige tu cliente', 's0']
  const t = etapas(rol, true).find(x => x.es(p))!
  return [t.nombre, { enviar: 's1', aprobacion: 's0', revision: 's0', aprobado: 's2', proceso: 's2', carta: 's3', curso: 's3', swift: 's4', rechazado: 'h0' }[t.id]!]
}

export const primero = (n: string) => n.trim().split(/\s+/)[0]
export const nombres = (l: string[]) => l.map(primero).join(' o ')
/** Hay alguien que aprueba o transfiere: después de la carta se suman pasos. */
export const conEquipo = (yo: Yo) => !!yo.equipo && yo.equipo.aprueba.length + yo.equipo.transfiere.length > 0
/** Tiene todas las aprobaciones: se puede transferir y subir el SWIFT. */
export const lista = (p: Pago) => !!p.carta_ok && !p.falta_fondos && !p.falta_visto && !p.problema
export const puedeAprobar = (yo: Yo) => yo.rol === 'equipo' ? !!yo.permisos?.aprueba : !!yo.equipo && (yo.equipo.admin_aprueba || !yo.equipo.aprueba.length)
export function etapasEquipo(yo: Yo): Etapa[] {
  const q = yo.equipo!, uno = (l: string[], otro: string) => l.length === 1 ? primero(l[0]) : otro, F = (id: string, nombre: string, es: (p: Pago) => boolean, corto?: string): Etapa => ({ id, nombre, corto, es: es as Etapa['es'] })
  return [F('carta', 'Aprobar y enviar la carta', p => p.estado === 'en_revision' || p.estado === 'aprobada' || cartaObservada(p), 'Enviar carta'), F('confirma', 'Confirma el cliente', porConfirmar, 'Confirma cliente'), F('fondos', yo.rol === 'admin' ? 'Tu OK' : 'OK de ' + q.admin, p => !!p.falta_fondos),
    ...(q.aprueba.length ? [F('visto', uno(q.aprueba, 'Aprobar'), p => !!p.falta_visto)] : []), F('transferir', uno(q.transfiere, 'Transferir'), p => (p.estado === 'carta' || p.estado === 'incidente') && !!p.carta_ok && !p.falta_fondos && !p.falta_visto), F('fin', 'Terminadas', p => p.estado === 'cerrada', 'Listas'), E('devueltas', 'Devueltas', 'observada'), E('rechazadas', 'Rechazadas', 'rechazada')]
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
  { id: 'problema', nombre: 'Transferencias con un problema', ayuda: 'Miralas, resolvelo y dejalas seguir.', es: (p: Pago) => !!p.problema, desde: (p: Pago) => p.visto ?? p.fondos_ok },
  { id: 'fondos', nombre: 'Tu OK para transferir', ayuda: 'El cliente confirmó la carta. Fijate si está el dinero y marcá cuáles salen.', es: (p: Pago) => !!p.falta_fondos, desde: (p: Pago) => p.carta_ok },
  { id: 'visto', nombre: 'Segunda aprobación', ayuda: 'No hay nadie en tu equipo que apruebe: lo hacés vos.', es: (p: Pago, yo: Yo) => !!p.falta_visto && !yo.equipo?.aprueba.length, desde: (p: Pago) => p.fondos_ok },
  { id: 'swift', nombre: 'Pagos por hacer', ayuda: 'El cliente confirmó la carta. Hacé el pago y subí el SWIFT para terminar.', es: (p: Pago, yo: Yo) => paraPagar(p) && lista(p) && !yo.equipo?.transfiere.length, desde: (p: Pago) => p.carta_ok },
  { id: 'obs', nombre: 'Cartas por corregir', ayuda: 'El cliente pidió un cambio. Corregila y volvé a subirla.', es: cartaObservada, desde: (p: Pago) => p.carta_en },
  { id: 'carta', nombre: 'Cartas por subir', ayuda: 'Están aprobadas y con la carta lista. Al subirla, el cliente la tiene que confirmar.', es: (p: Pago) => p.estado === 'aprobada' || (p.estado === 'cerrada' && !p.carta_en), desde: (p: Pago) => p.aprobado },
  { id: 'aprobar', nombre: 'Pagos por aprobar', ayuda: 'Miralos y decidí si los aprobás, devolvés o rechazás.', es: (p: Pago) => p.estado === 'en_revision', desde: (p: Pago) => p.recibido },
]
export const diasDesde = (d?: string | null) => (d ? Math.max(0, Math.round((+new Date(hoy() + 'T12:00') - +new Date(dia(d) + 'T12:00')) / 864e5)) : 0)
export const cuantosPendientes = (l: Pago[], yo: Yo) => { const v = l.filter(p => !p.eliminado); return PENDIENTES.reduce((n, x) => n + v.filter(p => x.es(p, yo)).length, 0) }

/** El próximo paso de cada pago, si le toca a quien mira. Siempre lleva a la ficha, donde se revisa antes de decidir. */
export function meToca(p: Pago, quien: Rol | Yo): string | null {
  const e = p.estado, yo = typeof quien === 'string' ? null : quien, rol = yo ? yo.rol : quien as Rol
  if (rol === 'equipo') return p.falta_visto && yo!.permisos?.aprueba ? 'Revisar' : yo!.permisos?.transfiere && e === 'carta' && lista(p) ? (p.enviada ? 'Subir SWIFT' : 'Transferir') : null
  if (rol === 'admin' && p.problema) return 'Ver el problema'
  if (rol === 'admin' && p.falta_fondos) return 'Ver fondos y dar el OK'
  if (rol === 'admin' && p.falta_visto) return yo?.equipo?.aprueba.length ? null : 'Aprobar'
  if (rol === 'admin' && paraPagar(p) && yo?.equipo?.transfiere.length) return null
  if (rol === 'admin') return e === 'en_revision' ? 'Revisar pago' : e === 'aprobada' ? 'Subir carta' : cartaObservada(p) ? 'Corregir carta' : paraPagar(p) ? 'Subir SWIFT' : e === 'incidente' ? 'Revisar SWIFT' : null
  if (rol === 'cliente') return porConfirmar(p) ? 'Revisar carta' : e === 'por_enviar' ? 'Revisar y enviar' : e === 'observada' ? 'Corregir pago' : null
  return e === 'corregir' ? 'Corregir pago' : null
}
/** Desde cuándo está parado en el paso actual. Vacío cuando ya terminó o no se sabe. */
export const paradoDesde = (p: Pago) => p.estado === 'en_revision' ? p.recibido ?? p.cargado : p.estado === 'por_enviar' ? p.cargado : p.estado === 'aprobada' ? p.aprobado : p.estado === 'carta' ? (cartaObservada(p) ? null : p.enviada ?? p.visto ?? p.fondos_ok ?? p.carta_ok ?? p.carta_en) : p.estado === 'incidente' ? p.aprobado : null
