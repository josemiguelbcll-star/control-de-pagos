import { expect, it, vi } from 'vitest'
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: {} }) }))
import { limpiarMensaje, mensajeAArchivo } from '../src/lib/api'
import { bloques } from '../supabase/functions/_shared/lectura'
it('saca lo invisible del mensaje y respeta el resto', () => expect(limpiarMensaje('\u200eAccount: 3901\u200b 0000\u00a01234\r\nBanco Ñandú ')).toBe('Account: 3901 0000 1234\nBanco Ñandú'))
it('el mensaje llega como texto a la lectura', async () => {
  const f = mensajeAArchivo('Cuenta 123456'), b = await bloques([{ nombre: f.name, mime: f.type, bytes: new Uint8Array(await f.arrayBuffer()) } as any], async a => new TextDecoder().decode(a.bytes))
  expect(JSON.stringify(b)).toMatch(/Mensaje de WhatsApp.txt.*Cuenta 123456/)
})
