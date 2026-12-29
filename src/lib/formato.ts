import type { Datos, Pago, Sociedad } from './tipos'

export const fmt = (n: number, m = '') => (m ? m + ' ' : '') + Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** Formato de los bancos de Estados Unidos, para lo que se le pasa al operador. */
export const us = (n: number, m: string) => m + ' ' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** Día local AAAA-MM-DD. */
export const dia = (d: string | Date | null | undefined, mas = 0) => { if (!d) return ''; const x = new Date(d); x.setDate(x.getDate() + mas); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` }
export const hoy = (mas = 0) => dia(new Date(), mas)
export const dmy = (iso: string) => iso.split('-').reverse().join('/')
export const fecha = (d: string | null | undefined) => (d ? dmy(dia(d)) : '')
/** Día y mes; suma el año solo si no es el actual. */
export const corta = (d: string | null | undefined) => { const x = dia(d); return !x ? '' : x.slice(8) + '/' + x.slice(5, 7) + (x.slice(0, 4) === hoy().slice(0, 4) ? '' : '/' + x.slice(2, 4)) }
export const momento = (d: string) => new Date(d).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
export const limpio = (s?: string | null) => String(s || '').replace(/[\s.-]/g, '').toUpperCase()

/** Lee un importe escrito a mano. Si es ambiguo devuelve null y la pantalla pide aclararlo. */
export function leerMonto(t: string): number | null {
  const s = t.replace(/\s/g, ''); if (!/^\d[\d.,]*$/.test(s)) return null
  const d = s.lastIndexOf('.'), c = s.lastIndexOf(','); let dec = ''
  if (d > -1 && c > -1) dec = d > c ? '.' : ','
  else if (d > -1 || c > -1) { const p = d > -1 ? '.' : ',', g = s.split(p); if (g.length === 2 && g[1].length <= 2 && g[1].length) dec = p; else if (!g.slice(1).every(x => x.length === 3) || g[0].length > 3) return null }
  let i = s, f = ''
  if (dec) { const k = s.lastIndexOf(dec); i = s.slice(0, k); f = s.slice(k + 1); if (!/^\d{1,2}$/.test(f) || i.includes(dec)) return null }
  if (/[.,]/.test(i)) { const g = i.split(/[.,]/); if (g[0].length > 3 || !g.slice(1).every(x => x.length === 3)) return null }
  const n = Number(i.replace(/[.,]/g, '') + '.' + (f || '0')); return n > 0 && n < 1e9 ? n : null
}
const U = 'cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho diecinueve veinte veintiuno veintidós veintitrés veinticuatro veinticinco veintiséis veintisiete veintiocho veintinueve'.split(' ')
const D = ',,,treinta,cuarenta,cincuenta,sesenta,setenta,ochenta,noventa'.split(','), C = ',ciento,doscientos,trescientos,cuatrocientos,quinientos,seiscientos,setecientos,ochocientos,novecientos'.split(',')
const apo = (s: string) => s.replace(/veintiuno$/, 'veintiún').replace(/uno$/, 'un')
function letras(n: number): string {
  if (n < 30) return U[n]; if (n < 100) return D[(n / 10) | 0] + (n % 10 ? ' y ' + U[n % 10] : ''); if (n === 100) return 'cien'; if (n < 1000) return C[(n / 100) | 0] + (n % 100 ? ' ' + letras(n % 100) : '')
  if (n < 1e6) { const k = (n / 1000) | 0; return (k === 1 ? 'mil' : apo(letras(k)) + ' mil') + (n % 1000 ? ' ' + letras(n % 1000) : '') }
  const m = (n / 1e6) | 0; return (m === 1 ? 'un millón' : apo(letras(m)) + ' millones') + (n % 1e6 ? ' ' + letras(n % 1e6) : '')
}
export const enLetras = (n: number) => { const c = Math.round(n * 100); return letras((c / 100) | 0) + ' con ' + String(c % 100).padStart(2, '0') + '/100' }

export const totales = (l: Pago[]) => { const t: Record<string, number> = {}; for (const p of l) t[p.moneda] = Math.round(((t[p.moneda] || 0) + p.monto) * 100) / 100; return Object.entries(t).sort((a, b) => Number(b[0] === 'USD') - Number(a[0] === 'USD')) }
export const resumen = (l: Pago[]) => { const r = l.filter(p => p.estado !== 'rechazada'), x = l.length - r.length; return `${l.length} ${l.length === 1 ? 'operación' : 'operaciones'}${r.length ? ': ' + totales(r).map(([m, n]) => fmt(n, m)).join(' y ') : ''}${x && r.length ? ` (sin sumar ${x} ${x === 1 ? 'rechazada' : 'rechazadas'})` : ''}` }

export const CAMPOS: [keyof Datos, string][] = [['beneficiary', 'Beneficiary Name'], ['holderType', 'Tipo de titular'], ['address', 'Beneficiary Address'], ['bank', 'Bank'], ['bankAddress', 'Bank Address'], ['account', 'Account Number o IBAN'], ['swift', 'SWIFT/BIC'], ['bankCode', 'Bank Code'], ['intermediary', 'Banco intermediario'], ['ref', 'Referencia']]
export const CAMPOS_CARTA: [keyof Datos, string][] = [['street', 'Calle'], ['city', 'Localidad'], ['province', 'Estado/Provincia'], ['country', 'País del beneficiario'], ['bankCity', 'Ciudad del banco'], ['bankCountry', 'País del banco']]
export const TITULAR = { empresa: 'Empresa', persona: 'Persona física', dudoso: 'No queda claro' }

/** Datos para el operador de la cuenta, siempre en el mismo orden. */
export const datosGiro = (p: { monto: number; moneda: string; datos: Datos }): [string, string][] => [
  ['Beneficiary Name', p.datos.beneficiary], ['Beneficiary Address', p.datos.address], ['Bank', p.datos.bank], ['Bank Address', p.datos.bankAddress], ['Account Number', p.datos.account], ['SWIFT/BIC', p.datos.swift], ['Bank Code', p.datos.bankCode],
  ...(p.datos.intermediary ? [['Banco intermediario', p.datos.intermediary] as [string, string]] : []), ['MONTO', us(p.monto, p.moneda)], ['Referencia', p.datos.ref]]
export const nombreCuenta = (s: { nombre: string; cuenta: string }) => (s.cuenta ? s.cuenta + ', ' : '') + s.nombre
export const textoGiro = (p: { monto: number; moneda: string; datos: Datos }, s?: Sociedad) => 'Datos para cargar la transferencia SWIFT\n\n' + datosGiro(p).map(([l, v]) => (l === 'MONTO' ? '\n' : '') + l + ': ' + (v || 'No figura')).join('\n') + (s ? `\n\nPagar desde: ${nombreCuenta(s)}` : '')
export const generarClave = () => { const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let o = ''; while (o.length < 12) { const b = crypto.getRandomValues(new Uint8Array(1))[0]; if (b < a.length * 4) o += a[b % a.length] } return o.match(/.{4}/g)!.join('-') }
