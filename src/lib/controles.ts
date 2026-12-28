// Advertencias para el administrador. Son reglas fijas, sin IA.
// Las que tienen "frena" también se validan en la base: sin eso no se puede aprobar.
import { CAMPOS, fmt, dmy, hoy, limpio } from './formato'
import type { Detalle } from './tipos'

export type Control = { texto: string; grave: boolean; frena?: boolean; persona?: boolean }

const FORMAS = new Set('co ltd limited company inc llc sa srl sl sac bv gmbh ou oy ab corp corporation the and spa'.split(' '))
const norma = (s?: string) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\./g, '').split(/[^\p{L}\p{N}]+/u).filter(w => w && !FORMAS.has(w)).join('')
export const mismo = (a?: string, b?: string) => { const x = norma(a), y = norma(b); return !!x && !!y && (x === y || (x.length > 7 && y.startsWith(x)) || (y.length > 7 && x.startsWith(y))) }

export function controles(p: Detalle): Control[] {
  const i = p.interno!, d = p.datos, l = i.lectura, a = i.antecedentes, r: Control[] = [], add = (texto: string, grave = true, x: Partial<Control> = {}) => r.push({ texto, grave, ...x })
  if (!i.corregido && (i.lectura_estado === 'leyendo' || i.lectura_estado === 'pendiente')) return [{ texto: 'El sistema está leyendo el documento.', grave: true, frena: true }]
  if (!i.corregido && i.lectura_estado === 'error') return [{ texto: i.lectura_error + ' Volvé a leerlo, completá los datos con Modificar o devolvé el pago.', grave: true, frena: true }]
  for (const f of i.faltas) add(f, true, { frena: true })
  const iban = limpio(d.account), bic = limpio(d.swift)
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban) && bic.length >= 8 && bic.slice(4, 6) !== iban.slice(0, 2)) add('El país del SWIFT/BIC no es el del IBAN.', false)
  if (d.beneficiary && d.holderType !== 'empresa') add(d.holderType === 'persona' ? 'Atención: la cuenta de destino está a nombre de una persona física, no de una empresa.' : 'Atención: no queda claro si la cuenta es de una empresa o de una persona física.', true, { persona: true })
  if (l?.issuer && d.beneficiary && !mismo(l.issuer, d.beneficiary)) add(`La proforma es de ${l.issuer} y la cuenta, de ${d.beneficiary}.`)
  if (d.beneficiary && iban) {
    if (!a.pagos_previos) add('Primera vez que se paga a este proveedor. Verificá la cuenta por teléfono, con un número que no salga de este documento.')
    else if (!a.misma_cuenta) add('La cuenta es distinta de la usada antes con este proveedor. Verificala por teléfono.')
  }
  if (l) { const ed = (['beneficiary', 'account', 'swift'] as const).filter(k => limpio(l[k]) !== limpio(d[k])); if (ed.length) add(`Se cargó a mano: ${ed.map(k => CAMPOS.find(c => c[0] === k)![1]).join(', ')}. Comparalo con el documento.`, false) }
  if (i.monto_antes != null) add(`${i.monto_por === 'Administrador' ? 'Cambiaste' : i.monto_por + ' cambió'} el monto de ${fmt(i.monto_antes, i.moneda_antes!)} a ${fmt(p.monto, p.moneda)}.`, false)
  if (i.dudas.length) add(`Las dos lecturas del documento no coinciden en: ${i.dudas.join(', ')}. Compará con el original.`)
  if (l?.docType === 'cotizacion') add('El documento es una cotización, no una proforma en firme.', false)
  if (l?.validUntil && /^\d{4}-\d\d-\d\d$/.test(l.validUntil) && l.validUntil < hoy()) add(`La proforma venció el ${dmy(l.validUntil)}. Confirmá precio y disponibilidad.`, false)
  if (a.duplicados.length) add(`Ya existe un pago con igual proveedor, referencia y monto: ${a.duplicados.join(', ')}.`)
  if (a.mismo_archivo.length) add(`Este mismo archivo ya se usó en ${a.mismo_archivo.join(', ')}.`)
  if (l?.currency && l.currency !== p.moneda) add(`El pago está cargado en ${p.moneda} y el documento dice ${l.currency}. Usá Modificar para corregir la moneda, o devolvelo.`)
  const total = Number(l?.total) || 0
  if (!total) add('No hay total de proforma para comparar con el monto digitado.', false)
  else {
    const saldo = Math.round((total - a.pagado) * 100) / 100
    if (p.monto > saldo + 0.004) add(`El monto supera el saldo pendiente de ${fmt(saldo, p.moneda)} en ${fmt(p.monto - saldo, p.moneda)}.`)
    else { const partes = [saldo, ...[...String(l!.terms || '').matchAll(/(\d{1,2})\s*%/g)].map(m => Math.round(total * Number(m[1])) / 100)]; if (!partes.some(x => Math.abs(x - p.monto) < 0.01)) add(`El monto no coincide con el saldo (${fmt(saldo, p.moneda)}) ni con el anticipo. Diferencia con el saldo: ${fmt(saldo - p.monto, p.moneda)}.`, false) }
  }
  return r
}
