import { beforeEach, describe, expect, it } from 'vitest'
import { crearBase, LECTURA, SWIFT } from './base'

type B = Awaited<ReturnType<typeof crearBase>>
let x: B
beforeEach(async () => { x = await crearBase() }, 60000)

const enviar = async (sub: string, monto = 5535, extra = {}) => (await x.como(sub)('enviar_pago', { p_monto: monto, p_moneda: 'USD', p_documentos: [await x.archivo(sub)], ...extra })).id as string
const leer = async (id: string, l: object = LECTURA) => { const t = await x.srv('srv_tomar_lectura', { p_id: id }); return x.srv('srv_guardar_lectura', { p_id: id, p_inicio: t.inicio, p_lectura: l, p_dudas: [] }) }
const ver = (sub: string, id: string) => x.como(sub)('ver_pago', { p_id: id })
const aprobar = async (id: string) => x.como(x.admin)('aprobar_pago', { p_id: id, p_version: (await ver(x.admin, id)).version, p_advertencias: ['Primera vez'] })
const soc = async () => (await x.como(x.admin)('listar_sociedades'))[0].id
const carta = async (id: string) => x.como(x.admin)('subir_carta', { p_id: id, p_sociedad: await soc(), p_fecha: '2027-01-04' })
const confirmar = async (id: string, sub = x.a) => x.como(sub)('confirmar_carta', { p_id: id, p_carta_en: (await ver(sub, id)).carta_en })
const swift = async (id: string, l: object | null = SWIFT, e: string | null = null) => { const d = await x.como(x.admin)('adjuntar_documento', { p_id: id, p_tipo: 'swift', p_documento: await x.archivo(x.admin, 'swift.pdf') }); return x.srv('srv_guardar_comprobante', { p_doc: d, p_lectura: l, p_error: e }) }
const no = (p: Promise<unknown>, m?: RegExp) => m ? expect(p).rejects.toThrow(m) : expect(p).rejects.toThrow()

describe('aislamiento', () => {
  it('cada uno ve solo lo suyo', async () => {
    const p1 = await enviar(x.a), p2 = await enviar(x.b), p3 = await enviar(x.f)
    const ids = async (s: string) => (await x.como(s)('listar_pagos')).map((p: any) => p.id).sort()
    expect(await ids(x.a)).toEqual([p1, p3].sort()); expect(await ids(x.b)).toEqual([p2]); expect(await ids(x.f)).toEqual([p3])
    expect(await ids(x.admin)).toEqual([p1, p2].sort()) // el del cliente final todavía no fue enviado
    await no(ver(x.b, p1), /No encontramos/); await no(ver(x.f, p1), /No encontramos/); await no(ver(x.admin, p3), /No encontramos/)
    await no(x.como(x.b)('eliminar_pago', { p_id: p1 }), /No encontramos/)
    await no(x.como(x.b)('cambiar_monto', { p_id: p1, p_monto: 1, p_moneda: 'USD' }), /No encontramos/)
  })
  it('las tablas no se leen ni se escriben directo, y las funciones del servidor no se llaman desde el navegador', async () => {
    for (const q of ['select * from app.pagos', 'select * from app.internos', 'update app.pagos set monto = 1', 'select app.falla(\'x\')'])
      await no(x.db.transaction(async t => { await t.exec('set local role authenticated'); await t.query(q) }), /permission denied/)
    await no(x.como(x.a)('srv_guardar_comprobante', { p_doc: x.a, p_lectura: {}, p_error: null }), /permission denied/)
    await no(x.db.transaction(async t => { await t.exec('set local role anon'); await t.query('select public.listar_pagos()') }), /permission denied/)
  })
  it('el cliente no recibe advertencias, KYC, tipo de titular ni notas internas', async () => {
    const id = await enviar(x.a); await leer(id, { ...LECTURA, holderType: 'persona' }); await x.srv('srv_kyc_guardar', { p_nombre: LECTURA.beneficiary, p_ficha: { nivel: 'riesgo' } }); await aprobar(id)
    const t = JSON.stringify([await ver(x.a, id), await x.como(x.a)('listar_pagos')])
    expect(t).not.toMatch(/interno":\{|kyc|riesgo|holderType|titular|persona|advertencias|Primera vez/)
    expect(JSON.stringify(await ver(x.admin, id))).toMatch(/riesgo/)
  })
  it('el listado trae la ciudad del banco y solo los últimos 4 de la cuenta', async () => {
    const id = await enviar(x.a); await leer(id); const [p] = await x.como(x.a)('listar_pagos'), n = LECTURA.account.replace(/[\s.-]/g, '').toUpperCase()
    expect(p.cuenta).toBe(n.slice(-4)); expect(p.plaza).toBe(LECTURA.bankCity ?? ''); expect(JSON.stringify(p)).not.toContain(n)
  })
  it('un cliente no puede hacer lo del administrador', async () => {
    const id = await enviar(x.a); await leer(id)
    for (const [f, a] of [['aprobar_pago', { p_version: 1 }], ['rechazar_pago', {}], ['devolver_pago', { p_mensaje: 'hola que tal' }], ['modificar_pago', { p_monto: 1, p_moneda: 'USD', p_datos: {} }], ['aceptar_swift', {}], ['marcar_copiado', {}], ['restaurar_pago', {}]] as const)
      await no(x.como(x.a)(f, { p_id: id, ...a }), /permiso/)
    await no(x.como(x.a)('exportar_pagos', { p_ids: [id] }), /permiso/); await no(x.como(x.a)('listar_sociedades'), /permiso/); await no(x.como(x.f)('listar_cuentas'), /permiso/)
  })
})

describe('sesión', () => {
  it('el administrador necesita segundo factor', async () => { await no(x.como(x.admin, 'aal1')('listar_pagos'), /segundo_factor/); expect((await x.como(x.admin, 'aal1')('yo')).segundo_factor).toBe(true) })
  it('suspender corta en el momento, también a los clientes finales', async () => {
    await x.como(x.admin)('cambiar_acceso', { p_id: x.a, p_accion: 'suspender' })
    await no(x.como(x.a)('listar_pagos'), /sesion_vencida/); await no(x.como(x.f)('listar_pagos'), /sesion_vencida/); await no(x.como(x.f)('yo'), /sesion_vencida/)
    await x.como(x.admin)('cambiar_acceso', { p_id: x.a, p_accion: 'reactivar' }); await x.como(x.f)('listar_pagos')
    await x.como(x.admin)('cambiar_acceso', { p_id: x.a, p_accion: 'quitar_cuentas' }); await no(x.como(x.f)('listar_pagos'), /sesion_vencida/)
  })
  it('cambiar la clave invalida las sesiones anteriores y obliga a elegir una propia', async () => {
    const viejo = Math.floor(Date.now() / 1000) - 60
    await no(x.como(x.a, 'aal1', viejo)('listar_pagos'), /sesion_vencida/)
    await x.srv('srv_clave_cambiada', { p_id: x.a, p_quien: x.admin, p_debe: true }); await no(x.como(x.a)('listar_pagos'), /cambiar_clave/); expect((await x.como(x.a)('yo')).debe_cambiar).toBe(true)
  })
  it('bloquea al quinto intento y lo libera el administrador', async () => {
    for (let i = 0; i < 5; i++) expect(await x.srv('srv_ingreso', { p_usuario: 'Importadora ' })).toBeTruthy()
    expect(await x.srv('srv_ingreso', { p_usuario: 'importadora' })).toBeNull(); expect(await x.srv('srv_ingreso', { p_usuario: 'no-existe' })).toBeNull()
    await x.como(x.admin)('cambiar_acceso', { p_id: x.a, p_accion: 'desbloquear' }); expect(await x.srv('srv_ingreso', { p_usuario: 'importadora' })).toBeTruthy()
    expect(await x.srv('srv_ingreso_ok', { p_id: x.a })).toBe(true); expect((await x.como(x.admin)('listar_cuentas')).find((c: any) => c.id === x.a).bloqueado).toBe(false)
  })
  it('al administrador lo bloquea solo 15 minutos', async () => {
    for (let i = 0; i < 5; i++) expect(await x.srv('srv_ingreso', { p_usuario: 'admin' })).toBeTruthy()
    expect(await x.srv('srv_ingreso', { p_usuario: 'admin' })).toBeNull(); await x.db.query(`update app.perfiles set bloqueado_hasta = now() - interval '1 second' where rol = 'admin'`); expect(await x.srv('srv_ingreso', { p_usuario: 'admin' })).toBeTruthy()
  })
  it('las cuentas las maneja quien corresponde', async () => {
    await no(x.como(x.b)('autorizar_cuenta', { p_accion: 'crear', p_usuario: 'nuevo.uno', p_nombre: 'Nuevo' }), /permiso/)
    await no(x.como(x.a)('autorizar_cuenta', { p_accion: 'clave', p_id: x.b }), /No encontramos/); await no(x.como(x.a)('autorizar_cuenta', { p_accion: 'clave', p_id: x.admin }), /No encontramos/)
    expect((await x.como(x.a)('autorizar_cuenta', { p_accion: 'clave', p_id: x.f })).usuario).toBe('ferreteria')
    await no(x.como(x.a)('cambiar_acceso', { p_id: x.f, p_accion: 'permitir_cuentas' }), /inválida/); await no(x.como(x.admin)('autorizar_cuenta', { p_accion: 'crear', p_usuario: 'importadora', p_nombre: 'Otra' }), /ya existe/)
    await no(x.nuevo(null, 'Otro', 'otro.admin'), /Ya existe/)
  })
})

describe('aprobación', () => {
  it('no aprueba con datos faltantes o inválidos', async () => {
    const id = await enviar(x.a); await no(aprobar(id), /Falta el beneficiario/)
    await leer(id, { ...LECTURA, swift: '' }); await no(aprobar(id), /Falta el SWIFT/)
    const m = (d: object) => x.como(x.admin)('modificar_pago', { p_id: id, p_monto: 5535, p_moneda: 'USD', p_datos: { ...LECTURA, ...d } })
    await m({ swift: 'EXMP' }); await no(aprobar(id), /8 u 11/); await m({ account: 'ES91 2100 0418 4502 0005 1333' }); await no(aprobar(id), /dígito verificador/)
    await m({ account: 'ES91 2100 0418 4502 0005 1332', swift: 'EXMPESMM' }); await aprobar(id); expect((await ver(x.a, id)).estado).toBe('aprobada')
  })
  it('no aprueba si el cliente cambió el monto mientras se miraba', async () => {
    const id = await enviar(x.a); await leer(id); const v = (await ver(x.admin, id)).version
    await x.como(x.a)('cambiar_monto', { p_id: id, p_monto: 55350, p_moneda: 'USD' })
    await no(x.como(x.admin)('aprobar_pago', { p_id: id, p_version: v }), /cambió mientras/)
  })
  it('una vez aprobado, el cliente no lo edita ni lo elimina; si lo modifica el administrador, vuelve a revisión', async () => {
    const id = await enviar(x.a); await leer(id); await aprobar(id)
    await no(x.como(x.a)('cambiar_monto', { p_id: id, p_monto: 1, p_moneda: 'USD' }), /ya no se puede/); await no(x.como(x.a)('eliminar_pago', { p_id: id }), /ya fue aprobado/)
    await x.como(x.admin)('modificar_pago', { p_id: id, p_monto: 5536, p_moneda: 'USD', p_datos: LECTURA }); expect((await ver(x.admin, id)).estado).toBe('en_revision'); await no(carta(id), /cambió de estado/)
    await aprobar(id); await carta(id); await no(x.como(x.admin)('modificar_pago', { p_id: id, p_monto: 1, p_moneda: 'USD', p_datos: LECTURA }), /ya no se puede modificar/)
  })
  it('una lectura vieja no pisa un archivo reemplazado', async () => {
    const id = await enviar(x.a), t = await x.srv('srv_tomar_lectura', { p_id: id }); expect(await x.srv('srv_tomar_lectura', { p_id: id })).toBeNull()
    await x.como(x.admin)('devolver_pago', { p_id: id, p_mensaje: 'Falta la proforma' }); await x.como(x.a)('enviar_pago', { p_monto: 100, p_moneda: 'USD', p_documentos: [await x.archivo(x.a)], p_reemplaza: id })
    expect(await x.srv('srv_guardar_lectura', { p_id: id, p_inicio: t.inicio, p_lectura: LECTURA, p_dudas: [] })).toBe(false); expect((await ver(x.admin, id)).beneficiario).toBe('')
  })
  it('detecta duplicados, saldo, cuenta cambiada y archivo repetido', async () => {
    const h = 'a'.repeat(64), p1 = await enviar(x.a, 5535, { p_documentos: [await x.archivo(x.a, 'p.pdf', h)] }); await leer(p1); await aprobar(p1); await carta(p1); await confirmar(p1)
    const p2 = await enviar(x.b, 5535, { p_documentos: [await x.archivo(x.b, 'p.pdf', h)] }); await leer(p2, { ...LECTURA, account: '999' })
    const a = (await ver(x.admin, p2)).interno.antecedentes; expect(a).toMatchObject({ pagos_previos: 1, misma_cuenta: 0, pagado: 5535, duplicados: ['OP-101'], mismo_archivo: ['OP-101'] })
  })
  it('no se adjunta un archivo ajeno ni inexistente', async () => {
    const d = await x.archivo(x.b); await no(x.como(x.a)('enviar_pago', { p_monto: 1, p_moneda: 'USD', p_documentos: [d] }), /no terminó/)
    await no(x.como(x.a)('enviar_pago', { p_monto: 1, p_moneda: 'USD', p_documentos: [{ ruta: x.a + '/x/y.pdf' }] }), /no terminó/); await no(x.como(x.a)('enviar_pago', { p_monto: 1, p_moneda: 'USD', p_documentos: [] }), /entre 1 y 5/)
    await no(x.como(x.a)('enviar_pago', { p_monto: 0, p_moneda: 'USD', p_documentos: [await x.archivo(x.a)] }), /monto/)
  })
})

describe('carta y SWIFT', () => {
  const listo = async (sub = x.a) => { const id = await enviar(sub); if (sub === x.f) await x.como(x.a)('enviar_a_aprobacion', { p_id: id }); await leer(id); await aprobar(id); return id }
  it('la carta sale con los datos aprobados y el cliente la ve recién al subirla', async () => {
    const id = await listo(); expect((await ver(x.a, id)).carta).toBeNull(); await carta(id); const c = (await ver(x.a, id)).carta
    expect(c.secciones[0].filas).toEqual([['Tipo de transferencia bancaria', 'USD international wire'], ['Fecha de envío', '01/04/2027'], ['Cantidad', '5,535.00'], ['Moneda', 'USD'], ['Estado', 'Programada']])
    expect(c.secciones[1].filas.find((f: string[]) => f[0].startsWith('Cuenta'))[1]).toBe('3901 0000 1234 5678 901')
    await x.como(x.admin)('quitar_carta', { p_id: id }); expect(await ver(x.a, id)).toMatchObject({ estado: 'aprobada', carta: null }); expect(JSON.stringify(await x.como(x.a)('listar_novedades'))).not.toMatch(/la carta de pago/)
  })
  it('cierra solo si coincide todo', async () => { const id = await listo(); await carta(id); await confirmar(id); expect(await swift(id)).toBe('coincide'); expect((await ver(x.a, id)).estado).toBe('cerrada') })
  it.each([['un dígito de la cuenta', { account: '3901000012345678902' }], ['el monto', { amount: 5535.01 }], ['la moneda', { currency: 'EUR' }], ['el beneficiario', { beneficiary: 'Otra Empresa Ltd' }], ['el banco', { swift: 'EXMPCNBJ' }], ['una cuenta sin leer', { account: '' }]])('frena si difiere %s', async (_n, d) => {
    const id = await listo(); await carta(id); await confirmar(id); expect(await swift(id, { ...SWIFT, ...d })).toBe('difiere')
    expect((await ver(x.admin, id)).estado).toBe('incidente'); const c = await ver(x.a, id); expect(c.estado).toBe('carta'); expect(c.documentos.some((q: any) => q.tipo === 'swift')).toBe(false)
  })
  it('un SWIFT ilegible no cierra; el administrador puede aceptarlo y queda registrado', async () => {
    const id = await listo(); await no(x.como(x.admin)('aceptar_swift', { p_id: id }), /Primero subí/); await carta(id); await confirmar(id); expect(await swift(id, null, 'ilegible')).toBe('error'); expect((await ver(x.admin, id)).estado).toBe('carta')
    await x.como(x.admin)('aceptar_swift', { p_id: id }); expect((await ver(x.a, id)).estado).toBe('cerrada'); expect(JSON.stringify((await ver(x.admin, id)).historial)).toMatch(/revisado a mano/); expect(JSON.stringify((await ver(x.a, id)).historial)).not.toMatch(/a mano/)
  })
  it('el cliente final no se entera del SWIFT hasta que su cliente se lo envía, y el archivo tampoco se abre', async () => {
    const id = await listo(x.f); await carta(id); await confirmar(id); await swift(id); const ruta = (await ver(x.admin, id)).documentos.find((d: any) => d.tipo === 'swift').ruta
    let v = await ver(x.f, id); expect(v).toMatchObject({ estado: 'carta', swift_en: null }); expect(JSON.stringify([v, await x.como(x.f)('listar_novedades')])).not.toMatch(/swift\.pdf|el SWIFT|ver_swift|hay_swift/)
    expect(await x.ve(x.f, ruta)).toBe(false); expect(await x.ve(x.b, ruta)).toBe(false); expect(await x.ve(x.a, ruta)).toBe(true)
    await x.como(x.a)('mostrar_al_final', { p_id: id, p_que: 'swift', p_si: true }); v = await ver(x.f, id); expect(v.estado).toBe('cerrada'); expect(await x.ve(x.f, ruta)).toBe(true)
    await x.como(x.a)('mostrar_al_final', { p_id: id, p_que: 'swift', p_si: false }); expect(await x.ve(x.f, ruta)).toBe(false); expect(JSON.stringify(await x.como(x.f)('listar_novedades'))).not.toMatch(/ver el SWIFT/)
    await x.como(x.a)('mostrar_al_final', { p_id: id, p_que: 'carta', p_si: false }); expect(await ver(x.f, id)).toMatchObject({ estado: 'aprobada', carta: null, carta_en: null })
  })
  it('ninguna función de permiso devuelve null', async () => {
    const q = async (e: string) => (await x.db.query<any>(`select ${e} as r from app.perfiles y, app.perfiles c`)).rows.map(r => r.r)
    await enviar(x.a); await enviar(x.f); expect(await q('app.gestiona(y, c)')).not.toContain(null)
    for (const f of ['alcanza', 'carta_visible', 'swift_visible']) expect((await x.db.query<any>(`select app.${f}(y, p) as r from app.perfiles y, app.pagos p`)).rows.map(r => r.r)).not.toContain(null)
  })
  it('una carta propia que no coincide no llega al cliente sin confirmación', async () => {
    const id = await listo(), d = await x.como(x.admin)('adjuntar_documento', { p_id: id, p_tipo: 'carta', p_documento: await x.archivo(x.admin, 'carta.pdf') }), s = await soc(), sub = (p: object) => x.como(x.admin)('subir_carta', { p_id: id, p_sociedad: s, p_fecha: '2027-01-04', p_propia: true, ...p })
    await no(sub({}), /leyendo/); await x.srv('srv_guardar_comprobante', { p_doc: d, p_lectura: { ...SWIFT, amount: 1 }, p_error: null }); await no(sub({}), /no coincide/); expect((await ver(x.a, id)).documentos).toHaveLength(1)
    await sub({ p_igual: true }); expect((await ver(x.a, id)).documentos.map((q: any) => q.tipo)).toContain('carta')
  })
})

describe('registro', () => {
  it('el historial no se edita ni se borra', async () => { await enviar(x.a); await no(x.db.query('update app.historial set accion = 1::text'), /no se puede/); await no(x.db.query('delete from app.historial'), /no se puede/) })
  it('eliminar manda a eliminadas, y solo el administrador restaura', async () => {
    const id = await enviar(x.a); await x.como(x.a)('eliminar_pago', { p_id: id }); await no(ver(x.a, id), /No encontramos/); expect((await ver(x.admin, id)).eliminado_por).toBe('Importadora Prueba')
    await no(aprobar(id), /eliminado/); await x.como(x.admin)('restaurar_pago', { p_id: id }); expect((await ver(x.a, id)).estado).toBe('en_revision')
  })
  it('las novedades llegan a quien corresponde y se marcan leídas de a una persona', async () => {
    const id = await enviar(x.f), t = async (s: string) => (await x.como(s)('listar_novedades')).filter((n: any) => !n.leida).map((n: any) => n.titulo)
    expect(await t(x.a)).toEqual(['Ferretería Prueba cargó un pago']); expect(await t(x.admin)).toEqual([]); await x.como(x.a)('enviar_a_aprobacion', { p_id: id }); expect(await t(x.admin)).toEqual(['Nuevo pago de Importadora Prueba'])
    await x.como(x.a)('leer_novedades'); expect(await t(x.a)).toEqual([]); expect(await t(x.admin)).toHaveLength(1); expect(await t(x.b)).toEqual([])
  })
  it('solo se exportan pagos aprobados', async () => { const p1 = await enviar(x.a), p2 = await enviar(x.a, 7); await leer(p1); await aprobar(p1); expect((await x.como(x.admin)('exportar_pagos', { p_ids: [p1, p2] })).map((p: any) => p.id)).toEqual([p1]) })
})

describe('cuenta que paga', () => {
  it('con una sola se usa esa; con varias la elige el administrador después de la carta, que no la nombra', async () => {
    const x = await crearBase(), ad = x.como(x.admin), cl = x.como(x.a), D = { beneficiary: 'Prueba GmbH', holderType: 'empresa', account: 'DE89370400440532013000', swift: 'DEUTDEFF' }
    const aprobado = async () => { const { id } = await cl('enviar_pago', { p_monto: 10, p_moneda: 'USD', p_documentos: [await x.archivo(x.a)] }); await ad('modificar_pago', { p_id: id, p_monto: 10, p_moneda: 'USD', p_datos: D }); await ad('aprobar_pago', { p_id: id, p_version: (await ad('ver_pago', { p_id: id })).version }); return id }
    const uno = (await ad('listar_sociedades'))[0].id, p1 = await aprobado()
    expect((await ad('ver_pago', { p_id: p1 })).sociedad_id).toBe(uno)
    const dos = await ad('guardar_sociedad', { p_id: null, p_nombre: 'EMPRESA DOS LLC', p_cuenta: '' }), p2 = await aprobado()
    expect((await ad('ver_pago', { p_id: p2 })).sociedad_id).toBeNull()
    await expect(cl('elegir_sociedad', { p_id: p2, p_sociedad: dos })).rejects.toThrow(/permiso/)
    await ad('subir_carta', { p_id: p2, p_sociedad: null, p_fecha: '2027-01-04' }); await expect(ad('elegir_sociedad', { p_id: p2, p_sociedad: dos })).rejects.toThrow(/confirma la carta/)
    const v = await ad('ver_pago', { p_id: p2 }); expect(v.carta.empresa).toBe(''); expect(JSON.stringify(v.carta)).not.toContain('EMPRESA')
    await cl('confirmar_carta', { p_id: p2, p_carta_en: v.carta_en }); await expect(ad('marcar_copiado', { p_id: p2 })).rejects.toThrow(/de qué cuenta sale/)
    await ad('elegir_sociedad', { p_id: p2, p_sociedad: dos }); await ad('marcar_copiado', { p_id: p2 }); await ad('elegir_sociedad', { p_id: p2, p_sociedad: uno }); await ad('elegir_sociedad', { p_id: p2, p_sociedad: dos })
    expect((await ad('ver_pago', { p_id: p2 })).sociedad_id).toBe(dos); expect(JSON.stringify(await cl('ver_pago', { p_id: p2 }))).not.toContain('EMPRESA')
    await ad('marcar_enviada', { p_id: p2 }); await expect(ad('elegir_sociedad', { p_id: p2, p_sociedad: uno })).rejects.toThrow(/ya está hecha/)
  })
})

describe('confirmación de la carta', () => {
  const listo = async (sub = x.a) => { const id = await enviar(sub); if (sub === x.f) await x.como(x.a)('enviar_a_aprobacion', { p_id: id }); await leer(id); await aprobar(id); return id }
  const ad = (fn: string, a: object) => x.como(x.admin)(fn, a as any), falta = /falta que el cliente confirme/
  it('sin confirmación no hay datos para el operador ni SWIFT', async () => {
    const id = await listo(); await no(ad('marcar_copiado', { p_id: id }), falta); await no(swift(id), falta)
    await carta(id); await no(ad('marcar_copiado', { p_id: id }), falta); await no(swift(id), falta)
    await confirmar(id); expect((await ver(x.admin, id)).carta_ok_por).toBe('Importadora Prueba'); await ad('marcar_copiado', { p_id: id }); expect(await swift(id)).toBe('coincide')
  })
  it('solo confirma el cliente dueño del pago, y solo la carta que está mirando', async () => {
    const id = await listo(x.f); await no(x.como(x.a)('confirmar_carta', { p_id: id, p_carta_en: null }), /ya no se puede/); await carta(id); const vieja = (await ver(x.a, id)).carta_en
    await no(x.como(x.f)('confirmar_carta', { p_id: id, p_carta_en: vieja }), /permiso/); await no(x.como(x.b)('confirmar_carta', { p_id: id, p_carta_en: vieja }), /No encontramos/); await no(x.como(x.b)('observar_carta', { p_id: id, p_mensaje: 'cualquier cosa' }), /No encontramos/)
    await ad('quitar_carta', { p_id: id }); await carta(id); await no(x.como(x.a)('confirmar_carta', { p_id: id, p_carta_en: vieja }), /cambió mientras/); await no(x.como(x.a)('confirmar_carta', { p_id: id, p_carta_en: null }), /cambió mientras/)
  })
  it('el cliente final ve la carta recién cuando su cliente la confirma', async () => {
    const id = await listo(x.f); await carta(id); expect(await ver(x.f, id)).toMatchObject({ estado: 'aprobada', carta: null, carta_en: null }); expect(JSON.stringify([await ver(x.f, id), await x.como(x.f)('listar_novedades')])).not.toMatch(/carta_ok|carta_obs|confirm/)
    await confirmar(id); expect((await ver(x.f, id)).estado).toBe('carta'); expect(JSON.stringify(await x.como(x.f)('listar_novedades'))).toMatch(/Ya podés ver la carta/); expect(JSON.stringify((await ver(x.f, id)).historial)).not.toMatch(/autorizó/)
  })
  it('pedir una corrección avisa al administrador, y la carta nueva se vuelve a confirmar', async () => {
    const id = await listo(); await carta(id); await no(x.como(x.a)('observar_carta', { p_id: id, p_mensaje: ' ' }), /qué hay que corregir/); await x.como(x.a)('observar_carta', { p_id: id, p_mensaje: 'Falta la referencia' })
    expect(await ver(x.admin, id)).toMatchObject({ carta_obs: 'Falta la referencia', carta_ok: null }); expect(JSON.stringify(await ad('listar_novedades', {}))).toMatch(/pide corregir la carta/); await no(swift(id), falta)
    await ad('quitar_carta', { p_id: id }); await carta(id); expect(await ver(x.a, id)).toMatchObject({ carta_obs: '', carta_ok: null }); await confirmar(id); await no(x.como(x.a)('observar_carta', { p_id: id, p_mensaje: 'otra cosa' }), /Ya confirmaste/)
  })
  it('quitar la carta o modificar el pago anula la confirmación', async () => {
    const id = await listo(); await carta(id); await confirmar(id); await ad('quitar_carta', { p_id: id }); expect((await ver(x.admin, id)).carta_ok).toBeNull(); await carta(id); await no(swift(id), falta); await confirmar(id)
    expect(await swift(id, { ...SWIFT, amount: 1 })).toBe('difiere'); await ad('quitar_carta', { p_id: id }); expect((await ver(x.admin, id)).carta_ok).not.toBeNull(); expect(await swift(id, null, 'ilegible')).toBe('error')
    await ad('modificar_pago', { p_id: id, p_monto: 5000, p_moneda: 'USD', p_datos: LECTURA }); await aprobar(id); await carta(id); expect((await ver(x.admin, id)).carta_ok).toBeNull(); await no(swift(id), falta)
  })
  it('el administrador puede registrar que le confirmaron por otro medio, y el cliente lo ve', async () => {
    const id = await listo(); await carta(id); await confirmar(id, x.admin); const c = await ver(x.a, id); expect(c.carta_ok_por).toBe('Administrador'); expect(JSON.stringify(c.historial)).toMatch(/por otro medio/); expect(await swift(id)).toBe('coincide')
  })
})

describe('cuenta corriente', () => {
  const ad = (fn: string, a: object = {}) => x.como(x.admin)(fn, a as any), cta = async (c = x.a) => ad('ver_cuenta', { p_cliente: c })
  const mov = (d: object, id: string | null = null, c = x.a) => ad('guardar_movimiento', { p_id: id, p_cliente: c, p_datos: { fecha: '2026-12-01', ...d } })
  const cerrar = async (monto = 5535, sub = x.a) => { const id = await enviar(sub, monto); if (sub === x.f) await x.como(x.a)('enviar_a_aprobacion', { p_id: id }); await leer(id); await aprobar(id); await carta(id); await confirmar(id); return id }
  it('no la ve ni la toca nadie más que el administrador', async () => {
    const m = await mov({ clase: 'ingreso', concepto: 'Envío USDT', monto: 1000 })
    for (const s of [x.a, x.b, x.f]) for (const [f, a] of [['resumen_cuentas', {}], ['ver_cuenta', { p_cliente: x.a }], ['guardar_movimiento', { p_id: null, p_cliente: x.a, p_datos: {} }], ['anular_movimiento', { p_id: m, p_motivo: 'porque sí' }], ['guardar_tarifa', { p_cliente: x.a, p_fijo: 0, p_hasta: 0 }], ['cargar_comisiones', { p_cliente: x.a, p_lista: [] }], ['cerrar_cuenta', { p_cliente: x.a, p_hasta: '2026-01-01' }], ['saldo_para_pago', { p_pago: x.a }], ['pasar_pago', { p_pago: x.a, p_monto: 1, p_fecha: '2026-01-01' }]] as const) await no(x.como(s)(f, a), /permiso/)
    for (const t of ['movimientos', 'cuenta_corriente', 'movimientos_historial']) await no(x.db.transaction(async q => { await q.exec('set local role authenticated'); await q.query('select * from app.' + t) }), /permission denied/)
  })
  const com = (id: string, pct: number | null, cupo_usado = 0, fijo = 35) => ad('cargar_comisiones', { p_cliente: x.a, p_lista: [{ id, pct, fijo, cupo_usado }] })
  it('el pago entra al confirmarse, sin comisión hasta que se carga a mano', async () => {
    await mov({ clase: 'ingreso', concepto: 'Envío USDT', monto: 10000 }); const id = await cerrar(); let c = await cta(); const m = c.movimientos.find((q: any) => q.pago_id === id)
    expect(m).toMatchObject({ clase: 'cable', monto: 5535, falta: true, comision: 0, fijo: 35, neto: -5570 }); expect(c.saldo).toBe(4430); expect((await ad('resumen_cuentas')).find((q: any) => q.id === x.a)).toMatchObject({ faltan: 1, fuera: 0 })
    await com(m.id, 0.5); await swift(id); c = await cta(); expect(c.movimientos).toHaveLength(2); expect(c.movimientos.at(-1)).toMatchObject({ falta: false, pct: 0.5, comision: 27.68, neto: -5597.68 }); expect(c.saldo).toBeCloseTo(4402.32, 2)
    expect(JSON.stringify(await ver(x.a, id))).not.toMatch(/comision|27\.68/); await no(ad('pasar_pago', { p_pago: id, p_monto: 1, p_fecha: '2026-12-01' }), /ya está en la cuenta/)
    await no(com(m.id, null), /Revisá la comisión/); await no(com(m.id, 21), /Revisá la comisión/); await no(ad('cargar_comisiones', { p_cliente: x.b, p_lista: [{ id: m.id, pct: 1, fijo: 0 }] }), /cambió/)
  })
  it('si se quita la carta o se elimina antes del SWIFT sale de la cuenta; después del SWIFT queda y avisa', async () => {
    const id = await cerrar(); await ad('quitar_carta', { p_id: id }); let c = await cta(); expect(c.saldo).toBe(0); expect(c.movimientos[0].anulado_motivo).toMatch(/quitó la carta/)
    await carta(id); await confirmar(id); expect((await cta()).saldo).toBe(-5570); await ad('eliminar_pago', { p_id: id }); expect((await cta()).saldo).toBe(0); await ad('restaurar_pago', { p_id: id }); expect((await cta()).saldo).toBe(-5570)
    await swift(id); await ad('eliminar_pago', { p_id: id }); c = await cta(); expect(c.saldo).toBe(-5570); expect(c.movimientos.at(-1).caido).toBe(true)
  })
  it('anular a mano un pago no lo vuelve a cargar solo', async () => {
    const id = await cerrar(); await ad('anular_movimiento', { p_id: (await cta()).movimientos[0].id, p_motivo: 'Lo cobré aparte' }); await swift(id); const c = await cta(); expect(c.saldo).toBe(0); expect(c.fuera).toHaveLength(1)
  })
  it('el fijo se propone solo por debajo de 20.000, y el pago del cliente final va a la cuenta de su cliente', async () => {
    await cerrar(5535, x.f); expect((await cta()).movimientos).toHaveLength(1); expect((await cta(x.b)).movimientos).toHaveLength(0)
    const q = async (n: number) => Number((await x.db.query<any>('select app.fijo_cable($1,$2) r', [x.a, n])).rows[0].r); expect(await q(19999.99)).toBe(35); expect(await q(20000)).toBe(0)
  })
  it('el cupo es lo acreditado, y si no alcanza la comisión va sobre la diferencia', async () => {
    const i = await mov({ clase: 'ingreso', concepto: 'Fondeo USA', monto: 200000, pct: 0.9, da_cupo: true }); expect(await cta()).toMatchObject({ saldo: 198200, cupo_libre: 198200 })
    await mov({ clase: 'cable', concepto: 'Proveedor Uno', monto: 168200, pct: null, cupo_usado: 168200 }); let c = await cta(); expect(c.cupo_libre).toBe(30000); expect(c.movimientos.at(-1)).toMatchObject({ falta: false, comision: 0 })
    const m = await mov({ clase: 'cable', concepto: 'Proveedor Dos', monto: 50000, pct: null }); expect((await cta()).movimientos.at(-1).falta).toBe(true)
    await no(com(m, null, 30000, 0), /Revisá la comisión/); await no(com(m, 0.5, 30000.01, 0), /cupo sin comisión cambió/); await no(com(m, 0.5, -1, 0), /cupo/)
    await com(m, 0.5, 30000, 0); c = await cta(); expect(c.movimientos.at(-1)).toMatchObject({ comision: 100, neto: -50100, cupo_usado: 30000 }); expect(c.cupo_libre).toBe(0)
    await no(mov({ clase: 'cable', concepto: 'Proveedor Tres', monto: 10, cupo_usado: 10 }), /no alcanza/); await no(mov({ clase: 'cable', concepto: 'Proveedor Tres', monto: 10, cupo_usado: 11 }), /mayor que el cable/)
    await no(mov({ clase: 'ingreso', concepto: 'Fondeo USA', monto: 200000, pct: 0.9 }, i), /ya hay pagos que usaron/i); await no(ad('anular_movimiento', { p_id: i, p_motivo: 'mal cargado' }), /ya hay pagos que usaron/i)
  })
  it('las comisiones se guardan todas o ninguna', async () => {
    const a = await mov({ clase: 'cable', concepto: 'Uno SA', monto: 100 }), b = await mov({ clase: 'cable', concepto: 'Dos SA', monto: 100 }); await no(ad('cargar_comisiones', { p_cliente: x.a, p_lista: [{ id: a, pct: 1, fijo: 0 }, { id: b, pct: 99, fijo: 0 }] }), /Dos SA/)
    expect((await cta()).movimientos.every((m: any) => m.falta)).toBe(true)
  })
  it('los ajustes suman o restan, y anular deja rastro sin contar', async () => {
    await mov({ clase: 'ajuste', concepto: 'Crédito por error en un depósito', monto: 20265 }); const m = await mov({ clase: 'ajuste', concepto: 'Deuda anterior', monto: -850 }); expect((await cta()).saldo).toBe(19415)
    await no(mov({ clase: 'ajuste', concepto: '', monto: 5 }), /motivo/); await no(mov({ clase: 'ingreso', concepto: 'x1', monto: -5 }), /monto válido/); await no(mov({ clase: 'cable', concepto: 'Prov', monto: 100, pct: 50 }), /entre 0 y 20/)
    await ad('anular_movimiento', { p_id: m, p_motivo: 'Mal cargado' }); const c = await cta(); expect(c.saldo).toBe(20265); expect(c.movimientos).toHaveLength(2); expect(c.movimientos.find((q: any) => q.id === m).anulado_motivo).toBe('Mal cargado')
    await no(x.db.query('delete from app.movimientos'), /se anulan/); expect((await x.db.query<any>('select count(*)::int n from app.movimientos_historial')).rows[0].n).toBe(3)
  })
  it('un movimiento que viene de un pago conserva su monto y su beneficiario', async () => {
    await cerrar(); const m = (await cta()).movimientos[0]; await mov({ concepto: 'Otro', monto: 1, pct: 0, fijo: 0 }, m.id); expect((await cta()).movimientos[0]).toMatchObject({ concepto: m.concepto, monto: 5535, neto: -5535 })
    await no(ad('guardar_movimiento', { p_id: m.id, p_cliente: x.b, p_datos: { fecha: '2026-12-01', concepto: 'zz', monto: 1 } }), /No encontramos/)
  })
  it('lo cerrado no se toca, y un pago que termina en un período cerrado queda para pasar', async () => {
    const m = await mov({ clase: 'ingreso', concepto: 'Envío USDT', monto: 100 }), hoy = (await x.db.query<any>('select app.hoy()::text h')).rows[0].h; await ad('cerrar_cuenta', { p_cliente: x.a, p_hasta: hoy })
    for (const p of [mov({ clase: 'ingreso', concepto: 'Envío USDT', monto: 5 }), mov({ concepto: 'Envío USDT', monto: 5, fecha: '2027-06-01' }, m), ad('anular_movimiento', { p_id: m, p_motivo: 'porque sí' })]) await no(p, /cerrada hasta/)
    const id = await cerrar(); expect(await swift(id)).toBe('coincide'); expect((await cta()).fuera[0]).toMatchObject({ id }); await ad('cerrar_cuenta', { p_cliente: x.a, p_hasta: null }); await ad('pasar_pago', { p_pago: id, p_monto: 1, p_fecha: hoy }); expect((await cta()).movimientos.at(-1).monto).toBe(5535)
    await no(ad('cerrar_cuenta', { p_cliente: x.a, p_hasta: '2099-01-01' }), /futura/)
  })
  it('avisa cuánto queda antes de aprobar', async () => {
    const id = await enviar(x.a, 1000); expect((await ad('saldo_para_pago', { p_pago: id })).usada).toBe(false); await mov({ clase: 'ingreso', concepto: 'Envío USDT', monto: 900 }); expect(await ad('saldo_para_pago', { p_pago: id })).toMatchObject({ saldo: 900, usada: true, total: 1035, cupo_libre: 0 })
  })
})

describe('SWIFT directo', () => {
  const ad = (fn: string, a: object) => x.como(x.admin)(fn, a as any), sub = async (id: string, huella = '') => ad('subir_swift', { p_id: id, p_documento: await x.archivo(x.admin, 'swift.pdf', huella) })
  const hasta = async (s = x.a, m = 5535) => { const id = await enviar(s, m); if (s === x.f) await x.como(x.a)('enviar_a_aprobacion', { p_id: id }); await leer(id); await aprobar(id); return id }, pago = async (s = x.a) => { const id = await hasta(s); await carta(id); await confirmar(id); return id }
  it('termina la operación sin leerlo, y sigue pidiendo la confirmación del cliente', async () => {
    const id = await hasta(); await no(sub(id), /falta que el cliente confirme/); await carta(id); await no(sub(id), /falta que el cliente confirme/); await confirmar(id); await no(x.como(x.a)('subir_swift', { p_id: id, p_documento: {} }), /permiso/)
    await sub(id); const c = await ver(x.a, id); expect(c.estado).toBe('cerrada'); expect(c.documentos.some((d: any) => d.tipo === 'swift')).toBe(true); expect(JSON.stringify(await x.como(x.a)('listar_novedades', {}))).toMatch(/Ya podés ver el SWIFT/)
    expect((await ad('ver_cuenta', { p_cliente: x.a })).movimientos.filter((m: any) => !m.anulado)).toHaveLength(1)
  })
  it('se puede cambiar o quitar, y el anterior deja de verse', async () => {
    const id = await pago(x.f), otro = async () => ad('subir_swift', { p_id: id, p_documento: await x.archivo(x.admin, 'swift.pdf'), p_cambiar: true }); await sub(id); await no(sub(id), /lo subiste vos\. Queda ese/); await x.como(x.a)('mostrar_al_final', { p_id: id, p_que: 'swift', p_si: true }); const vieja = (await ver(x.a, id)).documentos.find((d: any) => d.tipo === 'swift').ruta; expect(await x.ve(x.f, vieja)).toBe(true)
    await otro(); expect(await x.ve(x.a, vieja)).toBe(false); expect((await ver(x.a, id)).documentos.filter((d: any) => d.tipo === 'swift')).toHaveLength(1)
    await no(x.como(x.a)('quitar_swift', { p_id: id }), /permiso/); await ad('quitar_swift', { p_id: id }); const f = await ver(x.f, id); expect(f.estado).toBe('carta'); expect(JSON.stringify([f.documentos, await x.como(x.f)('listar_novedades', {})])).not.toMatch(/swift\.pdf|ver el SWIFT/)
    expect((await ad('ver_cuenta', { p_cliente: x.a })).movimientos.filter((m: any) => !m.anulado)).toHaveLength(1); await sub(id); expect((await ver(x.f, id)).estado).toBe('cerrada')
  })
  it('no deja usar el mismo archivo en dos operaciones', async () => {
    const h = 'b'.repeat(64), p1 = await pago(), p2 = await pago(x.a); await sub(p1, h); await no(sub(p2, h), /ya es el SWIFT de OP-/); await ad('quitar_swift', { p_id: p1 }); await sub(p2, h)
  })
})
