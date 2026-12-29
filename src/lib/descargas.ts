import { datosGiro, dmy, fecha, momento, totales, us } from './formato'
import { etiqueta } from './estados'
import type { CartaDatos, Datos, Pago, Rol } from './tipos'
import { Falla } from './api'

export type Exportado = Pago & { datos: Datos; sociedad: string | null }
export const bajar = (b: Blob, nombre: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = nombre.replace(/\//g, '-').replace(/[^\p{L}\d ._-]/gu, ''); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000) }

const situacion = (p: Pago) => p.estado === 'cerrada' ? 'SWIFT subido' : p.estado === 'incidente' ? 'Incidente: no ejecutar' : p.estado === 'aprobada' ? 'No ejecutar: falta la carta' : p.carta_ok ? 'Confirmada por el cliente: para ejecutar' : 'No ejecutar: falta que confirme el cliente'
export async function excel(l: Exportado[], nombre: string) {
  const { default: escribir } = await import('write-excel-file/browser')
  const cols: [string, number, (p: Exportado) => string | number][] = [['Fecha de aprobación', 18, p => fecha(p.aprobado)], ['Operación', 12, p => p.codigo], ['Cliente', 24, p => p.cliente ?? ''], ['Cliente final', 24, p => p.final ?? ''], ['Estado', 40, situacion],
    ['Beneficiary Name', 36, p => p.datos.beneficiary], ['Beneficiary Address', 44, p => p.datos.address], ['Bank', 32, p => p.datos.bank], ['Bank Address', 36, p => p.datos.bankAddress], ['Account Number', 30, p => p.datos.account], ['SWIFT/BIC', 14, p => p.datos.swift], ['Bank Code', 14, p => p.datos.bankCode], ['Banco intermediario', 28, p => p.datos.intermediary],
    ['Moneda', 9, p => p.moneda], ['Monto', 15, p => p.monto], ['Referencia', 20, p => p.datos.ref], ['Sociedad que paga', 34, p => p.sociedad ?? ''], ['Fecha de recepción', 18, p => fecha(p.recibido)], ['Fecha de la carta', 18, p => fecha(p.carta_en)], ['Fecha de confirmación', 20, p => fecha(p.carta_ok)], ['Fecha del SWIFT', 18, p => fecha(p.swift_en)]]
  const cel = (v: string | number) => (typeof v === 'number' ? { value: v, type: Number, format: '#,##0.00' } : { value: v || null, type: String }), tit = (v: string) => ({ value: v, type: String, fontWeight: 'bold' as const })
  const b = await escribir([
    { sheet: 'Transferencias', columns: cols.map(c => ({ width: c[1] })), stickyRowsCount: 1, data: [cols.map(c => tit(c[0])), ...l.map(p => cols.map(c => cel(c[2](p))))] },
    { sheet: 'Totales', columns: [{ width: 10 }, { width: 14 }, { width: 18 }], data: [['Moneda', 'Operaciones', 'Total'].map(tit), ...totales(l).map(([m, n]) => [cel(m), { value: l.filter(p => p.moneda === m).length, type: Number }, cel(n)])] },
  ] as any).toBlob()
  bajar(b, nombre + '.xlsx')
}

/** El listado tal como se ve en pantalla. No trae datos bancarios completos. */
export async function excelListado(l: Pago[], rol: Rol, nombre: string) {
  const { default: escribir } = await import('write-excel-file/browser')
  const cols: [string, number, (p: Pago) => string | number][] = [['Fecha', 13, p => fecha(p.cargado)], ['Operación', 12, p => p.codigo], ...(l.some(p => p.final) ? [['Cliente final', 26, (p: Pago) => p.final ?? ''] as [string, number, (p: Pago) => string]] : []), ['Beneficiario', 38, p => p.beneficiario], ['Ciudad del banco', 22, p => p.plaza ?? ''], ['Cuenta termina en', 18, p => p.cuenta ?? ''], ['Moneda', 9, p => p.moneda], ['Monto', 15, p => p.monto], ['Estado', 24, p => etiqueta(p, rol)[0]], ['Referencia', 20, p => p.ref], ['Aprobado', 13, p => fecha(p.aprobado)], ['Carta', 13, p => fecha(p.carta_en)], ['SWIFT', 13, p => fecha(p.swift_en)]]
  const b = await escribir([{ sheet: 'Pagos', columns: cols.map(c => ({ width: c[1] })), stickyRowsCount: 1, data: [cols.map(c => ({ value: c[0], type: String, fontWeight: 'bold' })), ...l.map(p => cols.map(c => { const v = c[2](p); return typeof v === 'number' ? { value: v, type: Number, format: '#,##0.00' } : { value: v || null, type: String } }))] }] as any).toBlob()
  bajar(b, nombre + '.xlsx')
}

// La tipografía del PDF cubre latino, cirílico y griego. Para el resto avisa en vez de imprimir cuadraditos.
const RARO = /[^\u0000-\u04FF\u1E00-\u1EFF\u2000-\u20CF]/
export async function pdf(doc: any): Promise<Blob> {
  const [{ default: P }, { default: F }] = await Promise.all([import('pdfmake/build/pdfmake'), import('pdfmake/build/vfs_fonts')]) as any
  P.addVirtualFileSystem?.(F); P.vfs ??= F.vfs ?? F.pdfMake?.vfs ?? F
  return new Promise((ok, no) => { try { P.createPdf(doc).getBlob(ok) } catch (e) { no(e) } })
}
export async function pdfCarta(c: CartaDatos) {
  if (RARO.test(JSON.stringify(c))) throw new Falla('La carta tiene caracteres que el PDF no puede mostrar, por ejemplo chinos. Hay que cargar esos datos en alfabeto latino.')
  return pdf({ pageSize: { width: 900, height: 'auto' }, pageMargins: [20, 20, 20, 20], info: { title: 'Carta de pago ' + c.codigo }, defaultStyle: { fontSize: 18, lineHeight: 1.12, color: '#202124' }, content: [{ text: `Carta de pago ${c.codigo}${c.empresa && ` - ${c.empresa}`}`, fontSize: 12, color: '#5f6368' },
    ...c.secciones.flatMap(s => [{ text: s.titulo, fontSize: 19.5, bold: true, margin: [0, 30, 0, 20] }, { layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: (i: number) => (i ? 0 : 80), paddingTop: () => 0, paddingBottom: () => 4 }, table: { widths: [351, '*'], body: s.filas.map(([a, v]) => [{ text: a + ':', color: '#5f6368' }, { text: v || 'No figura' }]) } }])] })
}
export async function pdfListado(l: Exportado[], titulo: string, nombre: string) {
  if (l.some(p => RARO.test(JSON.stringify(datosGiro(p))))) throw new Falla('Hay datos en chino, japonés u otro alfabeto que el PDF no puede mostrar. Descargá el Excel.')
  bajar(await pdf({ pageSize: 'A4', pageMargins: [40, 44, 40, 44], defaultStyle: { fontSize: 10, lineHeight: 1.15 }, footer: (c: number, n: number) => ({ text: `Página ${c} de ${n}`, alignment: 'right', margin: [0, 10, 40, 0], fontSize: 8 }), content: [{ text: 'Datos para cargar transferencias SWIFT', fontSize: 16, bold: true }, { text: `${titulo}. Generado el ${momento(new Date().toISOString())}.`, margin: [0, 4, 0, 2] }, { text: `${l.length} ${l.length === 1 ? 'operación' : 'operaciones'}. Total: ${totales(l).map(([m, n]) => us(n, m)).join(' y ')}`, bold: true, margin: [0, 0, 0, 14] },
    ...l.map(p => ({ unbreakable: true, margin: [0, 0, 0, 16], stack: [{ columns: [{ text: `${p.codigo}, ${p.cliente}`, bold: true, fontSize: 12 }, { text: situacion(p), alignment: 'right', bold: true }], margin: [0, 0, 0, 4] }, { text: `Aprobada el ${fecha(p.aprobado)}. Pagar desde: ${p.sociedad ?? 'sin elegir'}`, fontSize: 9, margin: [0, 0, 0, 4] }, { layout: 'lightHorizontalLines', table: { widths: [120, '*'], body: datosGiro(p).map(([a, v]) => [{ text: a, color: '#444' }, { text: v || 'No figura', bold: a === 'MONTO' || a === 'Account Number' }]) } }] }))] }), nombre + '.pdf')
}
export { dmy }
