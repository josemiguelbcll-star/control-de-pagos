import { describe, expect, it } from 'vitest'
import { controles } from '../src/lib/controles'
import { enLetras, leerMonto } from '../src/lib/formato'
import { LECTURA } from './base'

const pago = (d: any = {}, i: any = {}, x: any = {}) => ({ monto: 5535, moneda: 'USD', datos: { ...LECTURA, ...d }, interno: { lectura: { ...LECTURA, ...(i.lectura ?? {}) }, dudas: [], lectura_estado: 'ok', lectura_error: '', corregido: false, monto_antes: null, faltas: [], ...i.x, antecedentes: { pagos_previos: 1, misma_cuenta: 1, pagado: 0, duplicados: [], mismo_archivo: [], ...i.a } }, ...x }) as any
const t = (p: any) => controles(p).map(c => c.texto).join(' | ')
// Casos de la especificación, con los importes de operaciones reales y nombres inventados.
describe('advertencias', () => {
  it('un pago en regla no tiene ninguna', () => expect(t(pago())).toBe(''))
  it('proforma de una empresa y cuenta de otra', () => expect(t(pago({}, { lectura: { issuer: 'Baltic Muestra Trucks' } }))).toMatch(/La proforma es de Baltic Muestra Trucks y la cuenta, de Ningbo/))
  it('saldo de 23.106 y pedido por 23.076', () => expect(t(pago({}, { lectura: { total: 23106, terms: '' } }, { monto: 23076 }))).toMatch(/Diferencia con el saldo: USD 30,00/))
  it('proveedor conocido con otra cuenta', () => expect(t(pago({}, { a: { misma_cuenta: 0 } }))).toMatch(/distinta de la usada antes/))
  it('proforma vencida y cotización', () => expect(t(pago({}, { lectura: { validUntil: '2020-01-31', docType: 'cotizacion' } }))).toMatch(/cotización.*venció el 31\/01\/2020/))
  it('misma proforma dos veces', () => expect(t(pago({}, { a: { duplicados: ['OP-101'], pagado: 5535 } }))).toMatch(/igual proveedor, referencia y monto: OP-101/))
  it('persona física, y titular dudoso', () => { expect(t(pago({ holderType: 'persona' }))).toMatch(/persona física, no de una empresa/); expect(t(pago({ holderType: 'dudoso' }))).toMatch(/no queda claro/) })
  it('sin total para comparar', () => expect(t(pago({}, { lectura: { total: null } }))).toMatch(/No hay total/))
  it('supera el saldo después de otros pagos', () => expect(t(pago({}, { a: { pagado: 15000 } }))).toMatch(/supera el saldo pendiente de USD 3.450,00 en USD 2.085,00/))
  it('moneda distinta y lecturas que no coinciden', () => expect(t(pago({}, { lectura: { currency: 'EUR' }, x: { dudas: ['la cuenta'] } }))).toMatch(/no coinciden en: la cuenta.*dice EUR/))
  it('mientras lee, o si no pudo leer, frena', () => { expect(controles(pago({}, { x: { lectura_estado: 'leyendo' } }))[0].frena).toBe(true); expect(controles(pago({}, { x: { lectura_estado: 'error', lectura_error: 'No se pudo.' } }))[0].frena).toBe(true) })
})
it.each([['45.000,00', 45000], ['45,000.00', 45000], ['5535', 5535], ['1.5', 1.5], ['1,234,56', null], ['-5', null], ['12a', null]])('monto digitado %s', (a, b) => expect(leerMonto(a)).toBe(b))
it('importes en letras', () => { expect(enLetras(5535)).toBe('cinco mil quinientos treinta y cinco con 00/100'); expect(enLetras(21000.5)).toBe('veintiún mil con 50/100') })
