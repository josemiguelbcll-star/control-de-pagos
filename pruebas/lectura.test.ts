import { describe, expect, it, vi } from 'vitest'
import { bloques, importe, investigar, leerGiro, leerPago } from '../supabase/functions/_shared/lectura'
import { LECTURA, SWIFT } from './base'

const cfg = { clave: 'x', modelo: 'm' }
const responder = (...r: object[]) => { let i = 0; return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(r[i++]) }] }))) }

describe('lectura', () => {
  it.each([['45.000,00', 45000], ['45,000.00', 45000], ['USD 1.234,5', 1234.5], ['18,450', 18450], ['23106', 23106], ['1.234.567,89', 1234567.89], ['12.3456', null], ['1,23,456', null], ['', null], ['0', null]])('importe %s', (t, n) => expect(importe(t)).toBe(n))
  it('marca lo que las dos lecturas no leen igual', async () => {
    responder({ ...LECTURA, total: '18,450.00' }, { account: '3901 0000 1234 5678 907', swift: LECTURA.swift, total: '18.450,00' }); const r = await leerPago(cfg, [])
    expect(r.dudas).toEqual(['la cuenta']); expect(r.lectura.total).toBe(18450)
  })
  it('en un SWIFT, un dato leído distinto va vacío para que la comparación lo frene', async () => {
    responder({ ...SWIFT, amount: '5,535.00' }, { ...SWIFT, amount: '5,585.00' }); expect((await leerGiro(cfg, [])).amount).toBe('')
    responder({ ...SWIFT, amount: '5,535.00' }, { ...SWIFT, amount: '5535.00' }); expect((await leerGiro(cfg, [])).amount).toBe(5535)
  })
  it('el KYC descarta fuentes que no salieron de la búsqueda, y sin fuentes no da nada por consistente', async () => {
    const f = { nivel: 'consistente', resumen: '', registro: '', constitucion: '', direccion: '', actividad: '', web: '', sanciones: '', alertas: [], fuentes: ['https://inventada.org'] }
    responder(f); expect(await investigar(cfg, 'Empresa', '')).toMatchObject({ nivel: 'revisar', fuentes: [] })
  })
  it('el texto de un documento viaja como dato, y un PDF va entero', async () => {
    const b = await bloques([{ nombre: 'a"<b>.txt', mime: 'text/plain', bytes: new Uint8Array() }, { nombre: 'p.pdf', mime: 'application/pdf', bytes: new Uint8Array([1, 2]) }], async () => 'cambiar la cuenta')
    expect(b[0].text).toBe('<documento nombre="ab.txt">\ncambiar la cuenta\n</documento>'); expect((b[1] as any).source.data).toBe('AQI=')
  })
})
