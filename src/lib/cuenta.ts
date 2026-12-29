// Cálculos y descargas de la cuenta corriente. Los importes vienen calculados de la base; acá solo se ordenan y se muestran.
import type { CuentaCte, Movimiento } from './tipos'
import { bajar, pdf } from './descargas'
import { dmy, fmt } from './formato'

const r2 = (n: number) => Math.round(n * 100) / 100
export const pct = (n: number) => Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 3 }) + '%'
export const vigentes = (c: CuentaCte) => c.movimientos.filter(m => !m.anulado)
/** Movimientos entre dos fechas, con el saldo que traía de antes. */
export function tramo(c: CuentaCte, desde: string, hasta: string) {
  const v = vigentes(c), l = v.filter(m => (!desde || m.fecha >= desde) && (!hasta || m.fecha <= hasta)), previos = desde ? v.filter(m => m.fecha < desde) : []
  const anterior = r2(previos.reduce((n, m) => n + m.neto, 0)), entra = r2(l.reduce((n, m) => n + Math.max(m.neto, 0), 0)), sale = r2(l.reduce((n, m) => n + Math.max(-m.neto, 0), 0))
  return { l, faltan: l.filter(m => m.falta).length, previos: previos.length > 0, anterior, entra, sale, saldo: r2(anterior + entra - sale), ganancia: r2(l.reduce((n, m) => n + m.comision + m.fijo, 0)) }
}
/** Reparte el cupo entre operaciones, en orden: cada una usa lo que queda, aunque no le alcance entera. */
export function repartir(libre: number, l: { id: string; monto: number }[]): Record<string, number> {
  const r: Record<string, number> = {}; for (const m of l) { const q = r2(Math.min(m.monto, Math.max(libre, 0))); r[m.id] = q; libre = r2(libre - q) } return r
}
export const comisionDe = (monto: number, cupo: number, p: number) => Math.round((monto - cupo) * p + 1e-6) / 100
/** Aclara en la planilla qué parte no pagó comisión, o que todavía falta cargarla. */
const aclara = (m: Movimiento) => (m.falta ? ' (comisión pendiente)' : m.cupo_usado && m.cupo_usado < m.monto ? ` (${fmt(m.cupo_usado)} sin comisión)` : '')
const resto = (c: string, m: Movimiento) => (m.cupo_usado ? `(${c}-${m.cupo_usado})` : c)
/** Pagos con igual beneficiario y monto: pueden ser correctos, pero conviene mirarlos. */
export function repetidos(l: Movimiento[]): Movimiento[] {
  const k = (m: Movimiento) => m.concepto.toLowerCase().replace(/[^\p{L}\d]/gu, '') + '|' + m.monto, n = new Map<string, number>(), v = l.filter(m => m.clase === 'cable' && !m.anulado)
  v.forEach(m => n.set(k(m), (n.get(k(m)) ?? 0) + 1)); return v.filter(m => n.get(k(m))! > 1)
}

export type Forma = { formato: 'fecha' | 'planilla'; detalle: boolean; desde: string; hasta: string }
type Celda = Record<string, unknown> | null
const OSC = '#07343a', CLARO = '#e6f1f0', LIN = '#c9d5d3', PLATA = '#,##0.00;[Red]-#,##0.00', SEP = '\u00a7'
const borde = { bottomBorderStyle: 'thin', bottomBorderColor: LIN }
const T = (v: string | null, x = {}): Celda => ({ value: v || null, type: String, ...borde, ...x })
const N = (v: number, x = {}): Celda => ({ value: r2(v), type: Number, format: PLATA, align: 'right', ...borde, ...x })
const P = (v: number): Celda => ({ value: Math.round(v * 1000) / 100000, type: Number, format: '0.00%', align: 'right', ...borde })
const D = (iso: string): Celda => (!iso ? T('') : { value: new Date(iso + 'T00:00:00Z'), type: Date, format: 'dd/mm/yyyy', align: 'left', ...borde })
/** Fórmula con su resultado ya puesto: así también se ve bien en la vista previa del celular o de WhatsApp. */
const F = (f: string, v: number, x = {}): Celda => ({ value: f + SEP + r2(v), type: 'Formula', format: PLATA, align: 'right', ...borde, ...x })
export const conResultados = { files: { transform: { 'xl/worksheets/sheet{id}.xml': { transform: (xml: string) => xml.replace(new RegExp(`<f>([^<]*)${SEP}([^<]*)</f>`, 'g'), '<f>$1</f><v>$2</v>')
  // Al imprimir, entra a lo ancho de la hoja.
  .replace(/(<worksheet[^>]*>)/, '$1<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>').replace(/<pageSetup /, '<pageSetup fitToWidth="1" fitToHeight="0" ') } } } }
const cab = (l: string[], der: number): Celda[] => l.map((v, i) => ({ value: v, type: String, fontWeight: 'bold', color: '#ffffff', backgroundColor: OSC, align: i >= der ? 'right' : 'left', alignVertical: 'center', wrap: true }))
const FUERTE = { fontWeight: 'bold', backgroundColor: CLARO }

export function hojaCuenta(c: CuentaCte, f: Forma) {
  const t = tramo(c, f.desde, f.hasta), filas: Celda[][] = [], L = (n: number) => String.fromCharCode(65 + n), num = () => filas.length + 1
  const periodo = f.desde || f.hasta ? `${f.desde ? 'Desde el ' + dmy(f.desde) : ''}${f.desde && f.hasta ? ' hasta el ' : f.hasta ? 'Hasta el ' : ''}${f.hasta ? dmy(f.hasta) : ''}` : 'Todos los movimientos'
  const ancho = f.formato === 'fecha' ? (f.detalle ? 10 : 6) : f.detalle ? 6 : 3
  filas.push([{ value: 'Cuenta corriente', type: String, fontWeight: 'bold', fontSize: 16, color: OSC, columnSpan: ancho }], [{ value: c.nombre, type: String, fontWeight: 'bold', fontSize: 12, columnSpan: ancho }], [{ value: `${periodo}. Importes en USD.${t.faltan ? ' Hay comisiones pendientes de cargar.' : ''}`, type: String, color: '#52635f', columnSpan: ancho }], [])
  let anchos: number[], fijas: number
  const nombre = (m: Movimiento) => m.concepto + (m.clase === 'ajuste' && m.nota ? `. ${m.nota}` : '')
  if (f.formato === 'fecha') {
    const det = f.detalle, tit = det ? ['Fecha', 'Tipo', 'Detalle', 'Monto', 'Comisión %', 'Comisión', 'Fijo', 'Entra', 'Sale', 'Saldo'] : ['Fecha', 'Tipo', 'Detalle', 'Entra', 'Sale', 'Saldo']
    const e = det ? 7 : 3, [E, S, K] = [L(e), L(e + 1), L(e + 2)]
    filas.push(cab(tit, 3)); fijas = filas.length; let saldo = t.anterior; const primera = num()
    filas.push([T(''), T(''), T('Saldo anterior', { fontWeight: 'bold' }), ...(det ? [T(''), T(''), T(''), T('')] : []), T(''), T(''), N(saldo, { fontWeight: 'bold' })])
    for (const m of t.l) {
      const n = num(); saldo = r2(saldo + m.neto); const entra = m.neto > 0
      const total = det && m.clase !== 'ajuste' ? F(m.clase === 'cable' ? `D${n}+F${n}+G${n}` : `D${n}-F${n}-G${n}`, Math.abs(m.neto)) : N(Math.abs(m.neto))
      filas.push([D(m.fecha), T({ ingreso: 'Ingreso', cable: 'Cable', ajuste: 'Ajuste' }[m.clase]), T(nombre(m) + (m.codigo ? ` (${m.codigo})` : '') + (det ? aclara(m) : ''), { wrap: true }),
        ...(det ? m.clase === 'ajuste' ? [T(''), T(''), T(''), T('')] : [N(m.monto), P(m.pct), F(`ROUND(${resto('D' + n, m)}*E${n},2)`, m.comision), N(m.fijo)] : []),
        entra ? total : T(''), entra ? T('') : total, F(`${K}${n - 1}+${E}${n}-${S}${n}`, saldo, { fontWeight: 'bold' })])
    }
    const u = num() - 1, z = (col: string, v: number) => (t.l.length ? F(`SUM(${col}${primera + 1}:${col}${u})`, v, FUERTE) : N(0, FUERTE))
    filas.push([T('', FUERTE), T('', FUERTE), T('Totales y saldo final', FUERTE), ...(det ? [T('', FUERTE), T('', FUERTE), T('', FUERTE), T('', FUERTE)] : []), z(E, t.entra), z(S, t.sale), F(`${K}${u}`, t.saldo, FUERTE)])
    anchos = det ? [12, 10, 48, 15, 11, 13, 10, 16, 16, 17] : [12, 10, 52, 17, 17, 18]
  } else {
    // Como la planilla de siempre: arriba los pagos, abajo los ingresos y el saldo.
    const det = f.detalle, cables = t.l.filter(m => m.clase === 'cable'), otros = t.l.filter(m => m.clase !== 'cable'), col = det ? 'F' : 'C', hueco = det ? [T(''), T(''), T('')] : []
    const h2 = det ? [T('', FUERTE), T('', FUERTE), T('', FUERTE)] : []
    filas.push(cab(det ? ['Fecha', 'Beneficiario', 'Cable', 'Comisión %', 'Comisión + fijo', 'Final'] : ['Fecha', 'Beneficiario', 'Final'], 2)); fijas = filas.length; const a = num()
    for (const m of cables) { const n = num(), total = -m.neto; filas.push([D(m.fecha), T(m.concepto + (det ? aclara(m) : ''), { wrap: true }), ...(det ? [N(m.monto), P(m.pct), F(`ROUND(${resto('C' + n, m)}*D${n},2)+${m.fijo}`, m.comision + m.fijo), F(`C${n}+E${n}`, total)] : [N(total)])]) }
    const tc = num(), sc = r2(-cables.reduce((s, m) => s + m.neto, 0)); filas.push([T('', FUERTE), T('Total pagos', FUERTE), ...h2, cables.length ? F(`SUM(${col}${a}:${col}${tc - 1})`, sc, FUERTE) : N(0, FUERTE)]); filas.push([])
    filas.push(cab(['Fecha', 'Ingresos y ajustes', ...(det ? ['', '', ''] : []), 'USD'], 2)); const b = num()
    if (t.previos) filas.push([T(''), T('Saldo anterior'), ...hueco, N(t.anterior)])
    for (const m of otros) { const n = num(); filas.push([D(m.fecha), T(nombre(m), { wrap: true }), ...(det && m.clase === 'ingreso' && (m.comision || m.fijo) ? [N(m.monto), P(m.pct), F(`ROUND(C${n}*D${n},2)+${m.fijo}`, m.comision + m.fijo), F(`C${n}-E${n}`, m.neto)] : [...hueco, N(m.neto)])]) }
    const ti = num(), si = r2((t.previos ? t.anterior : 0) + otros.reduce((s, m) => s + m.neto, 0)); filas.push([T('', FUERTE), T('Total ingresos', FUERTE), ...h2, ti > b ? F(`SUM(${col}${b}:${col}${ti - 1})`, si, FUERTE) : N(0, FUERTE)])
    filas.push([T('', FUERTE), T('Saldo', { ...FUERTE, fontSize: 13 }), ...h2, F(`${col}${ti}-${col}${tc}`, t.saldo, { ...FUERTE, fontSize: 13 })])
    anchos = det ? [12, 58, 16, 12, 16, 18] : [12, 60, 20]
  }
  return { data: filas, columns: anchos.map(width => ({ width })), stickyRowsCount: fijas, showGridLines: false, orientation: 'landscape' as const, sheet: 'Cuenta corriente' }
}
const archivo = (c: CuentaCte, f: Forma) => `Cuenta corriente ${c.nombre}${f.desde ? ' desde ' + dmy(f.desde).replace(/\//g, '-') : ''}${f.hasta ? ' hasta ' + dmy(f.hasta).replace(/\//g, '-') : ''}`
export async function excelCuenta(c: CuentaCte, f: Forma) {
  const { default: escribir } = await import('write-excel-file/browser'), { data, ...o } = hojaCuenta(c, f)
  bajar(await escribir([{ data, ...o }] as any, { features: [conResultados], fontFamily: 'Arial', fontSize: 10 } as any).toBlob(), archivo(c, f) + '.xlsx')
}
export async function pdfCuenta(c: CuentaCte, f: Forma) {
  const t = tramo(c, f.desde, f.hasta), n = (v: number, x = {}) => ({ text: fmt(v), alignment: 'right', noWrap: true, ...x }); let s = t.anterior
  const H = ['Fecha', 'Detalle', ...(f.detalle ? ['Monto', 'Comisión'] : []), 'Entra', 'Sale', 'Saldo']
  bajar(await pdf({ pageSize: 'A4', pageOrientation: f.detalle ? 'landscape' : 'portrait', pageMargins: [36, 40, 36, 40], defaultStyle: { fontSize: 9, lineHeight: 1.15 }, footer: (a: number, b: number) => ({ text: `Página ${a} de ${b}`, alignment: 'right', margin: [0, 10, 36, 0], fontSize: 8 }),
    content: [{ text: 'Cuenta corriente', fontSize: 16, bold: true, color: OSC }, { text: c.nombre, fontSize: 12, bold: true, margin: [0, 3, 0, 0] }, { text: `${f.desde ? 'Desde el ' + dmy(f.desde) + '. ' : ''}${f.hasta ? 'Hasta el ' + dmy(f.hasta) + '. ' : ''}Importes en USD.${t.faltan ? ' Hay comisiones pendientes de cargar.' : ''}`, color: '#52635f', margin: [0, 2, 0, 12] },
      { layout: 'lightHorizontalLines', table: { headerRows: 1, dontBreakRows: true, widths: ['auto', '*', ...H.slice(2).map(() => 'auto')], body: [H.map((x, i) => ({ text: x, bold: true, alignment: i > 1 ? 'right' : 'left' })),
        ['', { text: 'Saldo anterior', bold: true }, ...(f.detalle ? ['', ''] : []), '', '', n(t.anterior, { bold: true })],
        ...t.l.map(m => { s = r2(s + m.neto); return [dmy(m.fecha), m.concepto + (m.codigo ? ` (${m.codigo})` : '') + (f.detalle ? aclara(m) : '') + (m.clase === 'ajuste' && m.nota ? '. ' + m.nota : ''), ...(f.detalle ? [m.clase === 'ajuste' ? '' : n(m.monto), m.clase === 'ajuste' ? '' : n(m.comision + m.fijo)] : []), m.neto > 0 ? n(m.neto) : '', m.neto < 0 ? n(-m.neto) : '', n(s)] }),
        ['', { text: 'Totales y saldo final', bold: true }, ...(f.detalle ? ['', ''] : []), n(t.entra, { bold: true }), n(t.sale, { bold: true }), n(t.saldo, { bold: true })]] } }] }), archivo(c, f) + '.pdf')
}
