import { expect, it } from 'vitest'
import { filtrar, meToca, paradoDesde, SIN } from '../src/lib/estados'
const p = (x: object) => ({ codigo: 'OP-1', beneficiario: 'Fábrica Ñandú', cliente: 'Andina', ref: '', cargado: '2026-01-01T12:00:00Z', recibido: '2026-01-02T12:00:00Z', aprobado: '2026-01-03T12:00:00Z', carta_en: null, swift_en: null, ...x }) as any
const C = { estado: 'carta', carta_en: '2026-01-04T12:00:00Z' }
it.each([
  [{ estado: 'por_enviar' }, null, 'Revisar y enviar', null], [{ estado: 'en_revision' }, 'Revisar pago', null, null], [{ estado: 'aprobada' }, 'Subir carta', null, null],
  [C, null, 'Revisar carta', null], [{ ...C, carta_obs: 'x' }, 'Corregir carta', null, null], [{ ...C, carta_ok: 'x' }, 'Subir SWIFT', null, null],
  [{ estado: 'incidente' }, 'Revisar SWIFT', null, null], [{ estado: 'cerrada' }, null, null, null], [{ estado: 'rechazada' }, null, null, null], [{ estado: 'observada' }, null, 'Corregir pago', null], [{ estado: 'corregir' }, null, null, 'Corregir pago'],
])('a quién le toca %j', (x, a, c, f) => expect([meToca(p(x), 'admin'), meToca(p(x), 'cliente'), meToca(p(x), 'final')]).toEqual([a, c, f]))
it('desde cuándo espera', () => { expect(paradoDesde(p({ estado: 'en_revision' }))).toMatch('2026-01-02'); expect(paradoDesde(p(C))).toMatch('2026-01-04'); expect(paradoDesde(p({ estado: 'cerrada' }))).toBeNull() })
it('busca sin acentos por beneficiario, cliente u operación', () => { for (const q of ['fabrica nandu', 'ANDINA', 'op-1 ']) expect(filtrar([p({ estado: 'aprobada' })], { ...SIN, q }, 'admin')).toHaveLength(1); expect(filtrar([p({})], { ...SIN, q: 'zzz' }, 'admin')).toHaveLength(0) })
