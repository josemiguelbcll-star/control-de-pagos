import { beforeEach, describe, expect, it } from 'vitest'
import { crearBase, LECTURA } from './base'

type B = Awaited<ReturnType<typeof crearBase>>
let x: B, fran: string, rodo: string, soc: string
const F = { aprueba: true, sigue: true, cliente: true }, R = { transfiere: true }
const no = (p: Promise<unknown>, m: RegExp) => expect(p).rejects.toThrow(m)
const ad = (fn: string, a: object = {}) => x.como(x.admin)(fn, a as any), ver = (s: string, id: string) => x.como(s)('ver_pago', { p_id: id })
const persona = async (n: string, u: string, permisos: object) => { const id = await x.nuevo(x.admin, n, u); await ad('configurar_persona', { p_id: id, p_permisos: permisos }); return id }
const cargar = async (monto = 5535, sub = x.a) => { const id = (await x.como(sub)('enviar_pago', { p_monto: monto, p_moneda: 'USD', p_documentos: [await x.archivo(sub)] })).id; if (sub === x.f) await x.como(x.a)('enviar_a_aprobacion', { p_id: id }); const t = await x.srv('srv_tomar_lectura', { p_id: id }); await x.srv('srv_guardar_lectura', { p_id: id, p_inicio: t.inicio, p_lectura: LECTURA, p_dudas: [] }); return id as string }
const ok = (ids: string[], igual = false) => ad('dar_ok', { p_ids: ids, p_igual: igual })
const carta = async (id: string) => { await ad('aprobar_pago', { p_id: id, p_version: (await ver(x.admin, id)).version, p_advertencias: ['KYC: riesgo'] }); await ad('subir_carta', { p_id: id, p_sociedad: soc, p_fecha: '2027-01-04' }) }
const confirmado = async (monto = 5535, sub = x.a) => { const id = await cargar(monto, sub); await carta(id); await confirmar(id); return id }
const visto = async (id: string, s = fran) => x.como(s)('visto_pago', { p_id: id, p_version: (await ver(s, id)).version, p_sociedad: soc })
const confirmar = async (id: string) => x.como(x.a)('confirmar_carta', { p_id: id, p_carta_en: (await ver(x.a, id)).carta_en })
const swift = async (id: string, s = rodo) => x.como(s)('subir_swift', { p_id: id, p_documento: await x.archivo(s, 'swift.pdf') })
const avisos = async (s: string) => (await x.como(s)('listar_novedades')).map((n: any) => n.titulo)
beforeEach(async () => { x = await crearBase(); fran = await persona('Fran', 'fran.prueba', F); rodo = await persona('Rodo', 'rodo.prueba', R); soc = (await ad('listar_sociedades'))[0].id }, 60000)

describe('circuito con equipo', () => {
  it('carta, confirmación, OK de fondos, aprobación, transferencia y SWIFT, cada paso a nombre de quien lo hizo', async () => {
    const id = await cargar(); expect(await x.como(fran)('listar_pagos')).toHaveLength(1); await carta(id); await no(ok([id]), /falta que el cliente confirme/); await confirmar(id)
    expect(await ver(x.admin, id)).toMatchObject({ estado: 'carta', falta_fondos: true, falta_visto: false }); expect(await avisos(x.admin)).toContain('Importadora Prueba confirmó la carta: falta tu OK'); expect(await avisos(fran)).toEqual([]); expect(await x.como(rodo)('listar_pagos')).toHaveLength(0)
    await ok([id]); expect(await avisos(fran)).toEqual(['Tenés una transferencia para aprobar']); await no(ver(rodo, id), /No encontramos/); await no(swift(id), /No encontramos/); await no(swift(id, x.admin), /segunda aprobación/)
    await visto(id); expect(await avisos(fran)).toEqual([]); expect(await avisos(rodo)).toEqual(['Tenés una transferencia para hacer'])
    await x.como(rodo)('marcar_copiado', { p_id: id }); await x.como(rodo)('marcar_enviada', { p_id: id }); await swift(id)
    expect(await ver(x.admin, id)).toMatchObject({ estado: 'cerrada', ok_por: 'Administrador', visto_por: 'Fran', enviada_por: 'Rodo' }); for (const q of [fran, rodo]) expect((await ver(q, id)).estado).toBe('cerrada'); expect(await avisos(x.admin)).toEqual(expect.arrayContaining(['Fran aprobó la transferencia', 'Rodo hizo la transferencia', 'Rodo subió el SWIFT'])); expect((await ver(x.a, id)).estado).toBe('cerrada')
  })
  it('el SWIFT lo sube cualquiera de los dos y queda el primero', async () => {
    const uno = await confirmado(), dos = await confirmado(6000); await ok([uno, dos]); await visto(uno); await visto(dos)
    await swift(uno); const r1 = (await ver(x.admin, uno)).documentos.find((d: any) => d.tipo === 'swift').ruta; await no(swift(uno, x.admin), /lo subió Rodo\. Queda ese/); expect((await ver(x.admin, uno)).documentos.find((d: any) => d.tipo === 'swift').ruta).toBe(r1)
    await swift(dos, x.admin); await no(swift(dos), /lo subió Administrador\. Queda ese/)
    await ad('subir_swift', { p_id: uno, p_documento: await x.archivo(x.admin, 'nuevo.pdf'), p_cambiar: true }); expect((await ver(x.admin, uno)).documentos.find((d: any) => d.tipo === 'swift').nombre).toBe('nuevo.pdf')
  })
  it('el cliente y el cliente final nunca ven los nombres ni los pasos del equipo', async () => {
    const id = await confirmado(5535, x.f), t = [await ver(x.a, id), await ver(x.f, id)]; await ok([id]); t.push(await ver(x.a, id)); expect(t[2].estado).toBe('carta'); await visto(id); await x.como(rodo)('marcar_enviada', { p_id: id }); await swift(id)
    expect(JSON.stringify([t, await ver(x.a, id), await ver(x.f, id), await avisos(x.a), await avisos(x.f), await x.como(x.a)('listar_pagos'), await x.como(x.f)('listar_pagos'), await x.como(x.a)('yo')])).not.toMatch(/Fran|Rodo|visto|enviada|fondos|nota_equipo|problema|OK para|equipo/)
  })
  it('nadie se saltea un paso', async () => {
    const id = await cargar(); await no(x.como(fran)('visto_pago', { p_id: id, p_version: 1 }), /cambió de estado/); await no(x.como(fran)('dar_ok', { p_ids: [id] }), /permiso/); await no(x.como(fran)('aprobar_pago', { p_id: id, p_version: 1 }), /permiso/); await carta(id); await confirmar(id)
    await no(visto(id), /falta el OK de fondos/); await no(swift(id, x.admin), /falta tu OK/); await no(ad('marcar_copiado', { p_id: id }), /falta tu OK/); await no(ad('adjuntar_documento', { p_id: id, p_tipo: 'swift', p_documento: await x.archivo(x.admin, 's.pdf') }), /falta tu OK/)
    await ok([id]); await no(ok([id]), /ya tiene tu OK/); await no(visto(id, x.admin), /permiso/); await no(x.como(rodo)('visto_pago', { p_id: id, p_version: 1 }), /No encontramos/); await no(x.como(x.a)('visto_pago', { p_id: id, p_version: 1 }), /permiso/)
    await visto(id); await no(visto(id), /ya está aprobada/); await no(x.como(rodo)('visto_pago', { p_id: id, p_version: 1 }), /permiso/); await no(swift(id, fran), /permiso/); await no(x.como(fran)('marcar_enviada', { p_id: id }), /permiso/); await no(x.como(x.a)('marcar_enviada', { p_id: id }), /permiso/)
  })
  it('si se quita la carta, se pierden el OK y la aprobación; y con una versión vieja no se aprueba', async () => {
    const id = await confirmado(); await ok([id]); const v = (await ver(fran, id)).version; await ad('quitar_carta', { p_id: id }); await ad('subir_carta', { p_id: id, p_sociedad: soc, p_fecha: '2027-01-04' }); expect(await ver(x.admin, id)).toMatchObject({ fondos_ok: null, falta_visto: false }); expect(await avisos(fran)).toEqual([])
    await confirmar(id); await ok([id]); await no(x.como(fran)('visto_pago', { p_id: id, p_version: v, p_sociedad: soc }), /cambió mientras/); await visto(id); await ad('quitar_carta', { p_id: id }); await no(ver(rodo, id), /No encontramos/); expect(await avisos(rodo)).toEqual([])
  })
  it('devolver vuelve al administrador con el motivo, y el cliente no se entera', async () => {
    const id = await confirmado(); await ok([id]); await no(x.como(fran)('devolver_al_admin', { p_id: id, p_mensaje: ' ' }), /por qué/); await x.como(fran)('devolver_al_admin', { p_id: id, p_mensaje: 'La cuenta cambió' })
    expect(await ver(x.admin, id)).toMatchObject({ estado: 'carta', falta_fondos: true, nota_equipo: 'Fran la devolvió: La cuenta cambió' }); expect(await avisos(x.admin)).toContain('Fran devolvió una transferencia'); expect(JSON.stringify([await ver(x.a, id), await avisos(x.a)])).not.toMatch(/La cuenta cambió/)
    await ok([id]); expect((await ver(x.admin, id)).nota_equipo).toBe('')
  })
  it('un problema frena la transferencia hasta que lo resuelve el administrador', async () => {
    const id = await confirmado(); await ok([id]); await visto(id); await x.como(rodo)('avisar_problema', { p_id: id, p_mensaje: 'El banco no responde' }); expect((await ver(x.admin, id)).problema).toMatch(/Rodo avisó: El banco/); await no(swift(id), /frenada/); await no(swift(id, x.admin), /frenada/)
    await no(x.como(rodo)('resolver_problema', { p_id: id }), /permiso/); await ad('resolver_problema', { p_id: id }); await swift(id); expect((await ver(x.admin, id)).estado).toBe('cerrada')
  })
  it('los pagos que ya estaban confirmados al sumar el equipo esperan el OK', async () => {
    await ad('configurar_persona', { p_id: fran, p_permisos: {} }); await ad('configurar_persona', { p_id: rodo, p_permisos: {} }); const id = await confirmado(); expect((await ver(x.admin, id)).falta_fondos).toBe(false)
    await ad('configurar_persona', { p_id: fran, p_permisos: F }); expect((await ver(x.admin, id)).falta_fondos).toBe(true); await no(swift(id, x.admin), /falta tu OK/)
  })
})

describe('de qué cuenta sale', () => {
  it('la elige quien aprueba, y recién ahí la ve quien transfiere', async () => {
    const dos = await ad('guardar_sociedad', { p_id: null, p_nombre: 'EMPRESA UNO LLC', p_cuenta: 'Otro banco *11' }), baja = await ad('guardar_sociedad', { p_id: null, p_nombre: 'EMPRESA VIEJA LLC', p_cuenta: '', p_activa: false }), id = await confirmado()
    await no(ad('elegir_sociedad', { p_id: id, p_sociedad: dos }), /al aprobar/); await ok([id]); const p_version = (await ver(fran, id)).version, v = (o: object) => x.como(fran)('visto_pago', { p_id: id, p_version, ...o })
    expect((await x.como(fran)('cuentas_para_pagar')).map((s: any) => s.id)).toEqual([soc, dos]); await no(x.como(x.a)('cuentas_para_pagar'), /permiso/)
    expect(await ver(fran, id)).toMatchObject({ sociedad: null, sociedad_id: null }); await no(v({}), /de qué cuenta sale/); await no(v({ p_sociedad: baja }), /sociedad que paga/); await v({ p_sociedad: dos })
    expect(await ver(rodo, id)).toMatchObject({ sociedad: 'EMPRESA UNO LLC', sociedad_cuenta: 'Otro banco *11' }); expect((await ver(x.admin, id)).historial.map((h: any) => h.accion)).toContain('Aprobó la transferencia. Sale de Otro banco *11, EMPRESA UNO LLC')
    await no(x.como(fran)('elegir_sociedad', { p_id: id, p_sociedad: soc }), /permiso/); await ad('elegir_sociedad', { p_id: id, p_sociedad: soc }); expect(await avisos(rodo)).toContain('Cambió la cuenta de una transferencia')
    expect((await ver(rodo, id)).sociedad_id).toBe(soc); await x.como(rodo)('elegir_sociedad', { p_id: id, p_sociedad: dos }); for (const s of [x.admin, fran]) expect((await x.como(s)('listar_novedades')).find((n: any) => n.titulo === 'Rodo cambió la cuenta que paga').detalle).toBe('De Checking - *00, EMPRESA UNO LLC a Otro banco *11, EMPRESA UNO LLC.'); expect(await avisos(rodo)).not.toContain('Rodo cambió la cuenta que paga'); expect(await avisos(x.a)).not.toContain('Rodo cambió la cuenta que paga')
    expect(JSON.stringify([await ver(x.a, id), await x.como(x.a)('listar_novedades')])).not.toMatch(/EMPRESA UNO|Otro banco/); await x.como(rodo)('marcar_enviada', { p_id: id }); await no(ad('elegir_sociedad', { p_id: id, p_sociedad: dos }), /ya está hecha/); await no(x.como(rodo)('elegir_sociedad', { p_id: id, p_sociedad: soc }), /ya está hecha/)
  })
  it('una carta anterior que nombra a la empresa deja su cuenta marcada, y se registra si se elige otra', async () => {
    const otra = await ad('guardar_sociedad', { p_id: null, p_nombre: 'EMPRESA DOS LLC', p_cuenta: '*22' }), id = await confirmado(); await x.db.query(`update app.pagos set carta = jsonb_set(carta, '{empresa}', '"EMPRESA UNO LLC"'), sociedad_id = $2 where id = $1`, [id, soc]); await ok([id])
    const p = await ver(fran, id); expect(p).toMatchObject({ sociedad_id: soc, sociedad: null }); expect(p.carta.empresa).toBe('EMPRESA UNO LLC'); await x.como(fran)('visto_pago', { p_id: id, p_version: p.version, p_sociedad: otra })
    expect((await x.como(x.admin)('listar_novedades')).find((n: any) => n.titulo === 'Fran aprobó la transferencia').detalle).toMatch(/Sale de \*22, EMPRESA DOS LLC\. La carta dice EMPRESA UNO LLC/)
  })
  it('si nadie del equipo aprueba, la cuenta se elige antes del OK', async () => {
    await ad('configurar_persona', { p_id: fran, p_permisos: {} }); await ad('guardar_sociedad', { p_id: null, p_nombre: 'EMPRESA DOS LLC', p_cuenta: '' }); const id = await confirmado(); await no(ok([id]), /primero elegí de qué cuenta/); await ad('elegir_sociedad', { p_id: id, p_sociedad: soc }); await ok([id]); expect((await ver(rodo, id)).sociedad).toBe('EMPRESA UNO LLC')
  })
})

describe('corregir errores de carga', () => {
  const listoPara = async () => { const id = await confirmado(); await ok([id]); await visto(id); return id }
  const cambiar = async (s: string, id: string, n: string) => x.como(s)('subir_swift', { p_id: id, p_documento: await x.archivo(s, n), p_cambiar: true })
  const actual = async (id: string) => (await ver(x.a, id)).documentos.filter((d: any) => d.tipo === 'swift').map((d: any) => d.nombre)
  it('los dos cambian el SWIFT, lo haya subido quien lo haya subido, y el otro se entera', async () => {
    const id = await listoPara(); await swift(id, x.admin); await no(swift(id), /Queda ese/); await cambiar(rodo, id, 'rodo.pdf'); expect(await actual(id)).toEqual(['rodo.pdf']); expect(await avisos(x.admin)).toContain('Rodo cambió el SWIFT')
    await cambiar(x.admin, id, 'admin.pdf'); expect(await actual(id)).toEqual(['admin.pdf']); expect((await avisos(rodo)).some((t: string) => / cambió el SWIFT$/.test(t))).toBe(true); expect((await ver(x.a, id)).estado).toBe('cerrada')
    const c = await avisos(x.a); expect(c.filter((t: string) => t === 'Se corrigió el SWIFT: usá el nuevo')).toHaveLength(1); expect(c).not.toContain('Ya podés ver el SWIFT'); expect(JSON.stringify([await ver(x.a, id), await x.como(x.a)('listar_novedades')])).not.toContain('Rodo')
    for (const s of [fran, x.a, x.b]) await no(cambiar(s, id, 'x.pdf'), /permiso|No encontramos/)
  })
  it('se deshace "Ya la transferí" mientras no haya SWIFT', async () => {
    const id = await listoPara(), d = (s: string) => x.como(s)('deshacer_enviada', { p_id: id }); await x.como(rodo)('marcar_enviada', { p_id: id }); for (const s of [fran, x.a]) await no(d(s), /permiso|No encontramos/)
    await d(rodo); expect(await ver(rodo, id)).toMatchObject({ enviada: null, enviada_por: null, falta_visto: false }); expect((await ver(rodo, id)).visto).toBeTruthy(); expect(await avisos(x.admin)).toContain('Rodo corrigió: la transferencia todavía no se hizo'); expect(await avisos(x.a)).not.toContain('Rodo corrigió: la transferencia todavía no se hizo')
    await x.como(rodo)('marcar_enviada', { p_id: id }); await d(x.admin); expect((await ver(rodo, id)).enviada).toBeNull(); await swift(id); await no(d(rodo), /./); expect((await ver(x.admin, id)).estado).toBe('cerrada')
  })
})

describe('Anita', () => {
  it('quien transfiere ve la cuenta comitente del cliente, y nadie más', async () => {
    const id = await confirmado(5535, x.f); await no(x.como(fran)('configurar_anita', { p_id: x.a, p_cuenta: '1' }), /permiso/); await no(x.como(x.a)('configurar_anita', { p_id: x.a, p_cuenta: '1' }), /permiso/); await no(ad('configurar_anita', { p_id: x.f, p_cuenta: '1' }), /No encontramos/); await no(ad('configurar_anita', { p_id: x.a, p_cuenta: 'la 1234' }), /solo el número/)
    await ad('configurar_anita', { p_id: x.a, p_cuenta: ' 1234 ' }); await no(ad('configurar_anita', { p_id: x.b, p_cuenta: '1234' }), /ya es de Importadora Prueba/); await ok([id]); await visto(id)
    expect((await ver(rodo, id)).anita).toBe('1234'); expect((await ver(x.admin, id)).anita).toBe('1234'); expect((await ver(fran, id)).anita).toBeNull(); expect((await ad('listar_cuentas')).find((c: any) => c.id === x.a).anita).toBe('1234')
    for (const s of [x.a, x.f]) expect(JSON.stringify([await ver(s, id), await x.como(s)('listar_pagos'), await x.como(s)('yo')])).not.toMatch(/1234"|anita/i)
    expect(JSON.stringify(await x.como(x.a)('listar_cuentas'))).not.toContain('"1234"')
  })
})

describe('permisos', () => {
  it('sin permiso no se ve el cliente, ni su proforma, ni el KYC, ni lo interno', async () => {
    await x.srv('srv_kyc_guardar', { p_nombre: LECTURA.beneficiary, p_ficha: { nivel: 'riesgo', resumen: 'dato reservado' } }); const id = await confirmado(5535, x.f), ruta = (await ver(x.admin, id)).documentos[0].ruta; await ok([id])
    const vf = await ver(fran, id); expect(vf.cliente).toBe('Importadora Prueba'); expect(vf.documentos.some((d: any) => d.tipo === 'origen')).toBe(true); expect(await x.ve(fran, ruta)).toBe(true); expect(JSON.stringify(vf)).not.toMatch(/kyc|KYC|riesgo|reservado|interno|holderType|advertencias|saldo/)
    await visto(id); const vr = [await ver(rodo, id), await x.como(rodo)('listar_pagos'), await x.como(rodo)('listar_novedades'), await x.como(rodo)('yo')]
    expect(JSON.stringify(vr)).not.toMatch(/Importadora|Ferretería|kyc":\{|riesgo|holderType|saldo":/); expect(await x.ve(rodo, ruta)).toBe(false); expect(vr[0]).toMatchObject({ sociedad: 'EMPRESA UNO LLC', sociedad_cuenta: 'Checking - *00', datos: { account: LECTURA.account } })
    await ad('configurar_persona', { p_id: fran, p_permisos: { ...F, kyc: true } }); expect((await ver(fran, id)).kyc.resumen).toBe('dato reservado')
  })
  it('nadie del equipo llega a lo del administrador ni a los saldos', async () => {
    const id = await cargar()
    for (const s of [fran, rodo]) for (const [f, a] of [['listar_cuentas', {}], ['listar_sociedades', {}], ['resumen_cuentas', {}], ['ver_cuenta', { p_cliente: x.a }], ['para_ok', {}], ['ver_saldos', {}], ['avisar_faltante', { p_ids: [id] }], ['eliminar_pago', { p_id: id }], ['modificar_pago', { p_id: id, p_monto: 1, p_moneda: 'USD', p_datos: {} }], ['quitar_swift', { p_id: id }], ['subir_carta', { p_id: id, p_sociedad: soc, p_fecha: '2027-01-04' }], ['quitar_carta', { p_id: id }],
      ['configurar_persona', { p_id: s, p_permisos: {} }], ['configurar_suplencia', { p_aprueba: true }], ['cambiar_acceso', { p_id: x.a, p_accion: 'suspender' }], ['autorizar_cuenta', { p_accion: 'clave', p_id: x.a }], ['enviar_pago', { p_monto: 1, p_moneda: 'USD', p_documentos: [] }], ['confirmar_carta', { p_id: id, p_carta_en: null }], ['exportar_pagos', { p_ids: [id] }]] as const) await no(x.como(s)(f, a as any), /permiso/)
    await ad('configurar_persona', { p_id: rodo, p_permisos: { ...R, saldos: true } }); expect(await x.como(rodo)('ver_saldos')).toEqual([])
  })
  it('suspender o quitar un permiso corta en el momento, sin saltear la segunda aprobación', async () => {
    const id = await confirmado(); await ok([id]); await ad('cambiar_acceso', { p_id: fran, p_accion: 'suspender' }); await no(ver(fran, id), /sesion_vencida/); await no(ver(rodo, id), /No encontramos/); await no(swift(id, x.admin), /segunda aprobación/)
    await visto(id, x.admin); expect((await ver(x.admin, id)).visto_por).toBe('Administrador'); await ad('configurar_persona', { p_id: rodo, p_permisos: { sigue: true } }); await no(swift(id), /permiso/); await swift(id, x.admin)
  })
  it('el administrador aprueba en lugar de su equipo solo si lo eligió', async () => { const id = await confirmado(); await ok([id]); await no(visto(id, x.admin), /permiso/); await ad('configurar_suplencia', { p_aprueba: true }); await visto(id, x.admin); expect((await ver(x.admin, id)).visto_por).toBe('Administrador') })
  it('una cuenta de cliente en uso no se convierte en parte del equipo', async () => { await cargar(); await no(ad('configurar_persona', { p_id: x.a, p_permisos: F }), /es de un cliente/); await no(ad('configurar_persona', { p_id: x.f, p_permisos: F }), /No encontramos/); await no(ad('configurar_persona', { p_id: x.admin, p_permisos: F }), /No encontramos/) })
  it('si nadie aprueba, después del OK pasa directo a quien transfiere', async () => { await ad('configurar_persona', { p_id: fran, p_permisos: { sigue: true } }); const id = await confirmado(); await ok([id]); await swift(id) })
})

describe('fondos', () => {
  const ingreso = (monto: number) => ad('guardar_movimiento', { p_id: null, p_cliente: x.a, p_datos: { clase: 'ingreso', concepto: 'Envío USDT', monto, fecha: '2026-12-01' } }), cta = async () => (await ad('para_ok')).find((c: any) => c.id === x.a)
  it('muestra lo que hay antes de los pagos que esperan, y avisa si no alcanza', async () => {
    await ingreso(10000); const a = await confirmado(5000), b = await confirmado(5000), c = await confirmado(1000); expect(await cta()).toMatchObject({ usada: true, disponible: 10000, pagos: [{ costo: 5035, falta_comision: true }, { costo: 5035 }, { costo: 1035 }] })
    await ok([a]); expect((await cta()).disponible).toBe(4965); await no(ok([b, c]), /faltan USD 1\.105,00/); expect((await ver(x.admin, b)).fondos_ok).toBeNull()
    await no(ad('avisar_faltante', { p_ids: [c] }), /le alcanza/); await ad('avisar_faltante', { p_ids: [b, c] }); expect((await x.como(x.a)('listar_novedades'))[0]).toMatchObject({ titulo: 'Falta dinero para hacer tu transferencia', detalle: 'Faltan USD 1.105,00 para que salga.' })
    await ok([b], true); expect((await ver(fran, b)).sin_fondos).toBe(true); expect((await ver(fran, a)).sin_fondos).toBe(false); await visto(a); await swift(a); expect((await cta()).disponible).toBe(-70)
  })
  it('si no se cargaron ingresos, no inventa un faltante', async () => { const a = await confirmado(); expect((await cta()).usada).toBe(false); await ok([a]); expect((await ver(fran, a)).sin_fondos).toBe(false) })
  it('entran todos o ninguno', async () => { const a = await confirmado(), b = await cargar(6000); await no(ok([a, b]), /cambió/); expect((await ver(x.admin, a)).fondos_ok).toBeNull(); await no(ok([]), /al menos un/) })
})
