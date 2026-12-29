import { useCallback, useEffect, useState } from 'react'
import { enlace, Falla, preparar, rpc, subir } from '../lib/api'
import { excelCuenta, type Forma, pct, pdfCuenta, repetidos, tramo } from '../lib/cuenta'
import { dia, dmy, fmt, hoy, leerMonto } from '../lib/formato'
import type { Clase, CuentaCte, Fuera, Movimiento, ResumenCta } from '../lib/tipos'
import { Confirmar, Mal, Mensaje, useAccion, useApp } from '../ui'

const usd = (n: number) => fmt(n, 'USD')
/** Cero también vale: comisión o fijo. */
const leerCero = (t: string) => (/^0*([.,]0*)?$/.test(t.trim()) ? 0 : leerMonto(t))
const leerPct = (t: string) => { const n = Number(t.trim().replace(',', '.').replace('%', '') || 0); return Number.isFinite(n) && n >= 0 && n <= 20 ? n : null }
const decir = (n: number) => String(n).replace('.', ',')

export function CuentaCorriente({ id }: { id?: string }) {
  const { ir } = useApp(), [l, setL] = useState<ResumenCta[] | null>(null), [error, setError] = useState('')
  useEffect(() => { if (!id) rpc<ResumenCta[]>('resumen_cuentas').then(setL, e => setError(e.message)) }, [id])
  if (id) return <Cuenta id={id} />
  return <div className="one nw" style={{ maxWidth: 860 }}><div className="head"><h2>Cuenta corriente</h2></div><Mal>{error}</Mal>
    {!l ? !error && <p className="s">Cargando…</p> : !l.length ? <p>Cuando crees tu primer cliente, vas a poder llevarle la cuenta acá.</p> : <><p style={{ marginBottom: 14 }}>Elegí un cliente. Solo vos ves estas cuentas.</p><div className="card nl ctas">{l.map(c => <button key={c.id} onClick={() => ir('cta/' + c.id)}><span><strong>{c.nombre}</strong><small>{c.ultimo ? 'Último movimiento: ' + dmy(c.ultimo) : 'Sin movimientos'}</small></span><span className="n"><strong className={c.saldo < 0 ? 'debe' : ''}>{usd(c.saldo)}</strong><small>{c.saldo < 0 ? 'Te debe' : c.saldo > 0 ? 'A favor del cliente' : 'En cero'}{c.comprometido > 0 && `, ${fmt(c.comprometido)} por salir`}</small></span></button>)}</div></>}</div>
}

function Cuenta({ id }: { id: string }) {
  const { ir } = useApp(), [c, setC] = useState<CuentaCte | null>(null), [error, setError] = useState(''), [modo, setModo] = useState<'' | 'cargar' | 'bajar' | 'reglas'>(''), [sel, setSel] = useState<Movimiento | null>(null), [desde, setDesde] = useState(''), [hasta, setHasta] = useState('')
  const cargar = useCallback(async () => { try { setC(await rpc<CuentaCte>('ver_cuenta', { p_cliente: id })); setError('') } catch (e: any) { setError(e.message) } }, [id])
  useEffect(() => { cargar(); const f = () => document.visibilityState === 'visible' && cargar(); document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f) }, [cargar])
  if (!c) return <><button className="bk" onClick={() => ir('cta')}>Todas las cuentas</button>{error ? <Mal>{error}</Mal> : <p className="s">Cargando…</p>}</>
  const t = tramo(c, desde, hasta), ver = c.movimientos.filter(m => (!desde || m.fecha >= desde) && (!hasta || m.fecha <= hasta)), sin = c.fuera.filter(x => x.salio), salen = c.fuera.filter(x => !x.salio), rep = repetidos(t.l), listo = () => { setModo(''); setSel(null); cargar() }
  const abrir = (m: Movimiento | null) => { setSel(m); setModo('cargar'); scrollTo(0, 0) }, sinComp = t.l.filter(m => m.clase === 'ingreso' && !m.comprobante).length, disp = c.saldo - c.comprometido
  return <><section className="hero"><div className="top"><h2>{c.nombre}</h2><button onClick={() => ir('cta')}>Otras cuentas</button></div><div className="lab">{c.saldo < 0 ? 'El cliente te debe' : 'Saldo a favor del cliente'}</div><div className="fig">{usd(Math.abs(c.saldo))}{c.comprometido > 0 && <small>{disp < 0 ? 'Le faltan ' + usd(-disp) : 'Disponible ' + usd(disp)} al contar los pagos autorizados</small>}</div>
    <div className="tiles num">{([['Entró', t.entra], ['Salió', t.sale], ['Tu ganancia', t.ganancia], ...(c.cupo_libre ? [['Cupo sin comisión', c.cupo_libre]] : [])] as [string, number][]).map(([n, v]) => <div key={n}><span>{n}</span><strong>{fmt(v)}</strong></div>)}</div></section>
    <div className="row" style={{ marginBottom: 16 }}><button className="go" onClick={() => abrir(null)}>Cargar movimiento</button><button aria-expanded={modo === 'bajar'} onClick={() => setModo(modo === 'bajar' ? '' : 'bajar')}>Descargar</button><button aria-expanded={modo === 'reglas'} onClick={() => setModo(modo === 'reglas' ? '' : 'reglas')}>Comisión y cierre</button></div><Mal>{error}</Mal>
    <div className="stackv">
      {modo === 'cargar' && <Formulario key={sel?.id ?? 'nuevo'} c={c} m={sel} listo={listo} cerrar={() => { setModo(''); setSel(null) }} />}
      {modo === 'bajar' && <Bajar c={c} desde={desde} hasta={hasta} />}
      {modo === 'reglas' && <Reglas c={c} listo={listo} />}
      {sin.length > 0 && <section className="card stackv"><h3>Pagos terminados sin pasar a la cuenta ({sin.length})</h3>{sin.map(x => <Pasar key={x.id} x={x} listo={cargar} />)}</section>}
      {salen.length > 0 && <section className="card"><h3>Autorizados que faltan salir ({salen.length})</h3><p className="s">Entran solos a la cuenta cuando subís el SWIFT.</p>{salen.map(x => <button key={x.id} className="fila" onClick={() => ir('operaciones/' + x.id)}><span><strong>{x.beneficiario}</strong><small>{x.codigo}{x.costo && `: ${fmt(x.monto)} más ${fmt(x.costo.total - x.monto)} de comisión`}</small></span><strong>{x.costo ? usd(x.costo.total) : fmt(x.monto, x.moneda)}</strong></button>)}</section>}
      {(rep.length > 0 || sinComp > 0) && <div className="alert">{rep.length > 0 && <span>Hay {rep.length} pagos con el mismo beneficiario y monto: {[...new Set(rep.map(m => m.concepto))].slice(0, 4).join(', ')}. Fijate que no estén repetidos.</span>}{sinComp > 0 && <span>{sinComp === 1 ? 'Hay 1 ingreso' : `Hay ${sinComp} ingresos`} sin comprobante.</span>}</div>}
      <div className="flt" style={{ margin: 0 }}><div><label htmlFor="cc_d">Desde</label><input type="date" id="cc_d" value={desde} onChange={e => setDesde(e.target.value)} /></div><div><label htmlFor="cc_h">Hasta</label><input type="date" id="cc_h" value={hasta} onChange={e => setHasta(e.target.value)} /></div>{(desde || hasta) && <div><button onClick={() => { setDesde(''); setHasta('') }}>Todas las fechas</button></div>}</div>
      {!ver.length ? <p className="s">{c.movimientos.length ? 'No hay movimientos entre esas fechas.' : 'Todavía no hay movimientos. Empezá cargando un ingreso, o un ajuste con el saldo que traía el cliente.'}</p>
        : <div className="xls cta" tabIndex={0} role="region" aria-label="Movimientos de la cuenta"><table><thead><tr><th>Fecha</th><th>Movimiento</th><th className="n">Entra</th><th className="n">Sale</th><th className="n">Saldo</th></tr></thead><tbody>
          {desde && t.previos && <tr><td /><td>Saldo anterior</td><td /><td /><td className="n">{fmt(t.anterior)}</td></tr>}
          {ver.map(m => <tr key={m.id} className={m.anulado ? 'nulo' : ''} onClick={() => !m.anulado && abrir(m)}><td>{dmy(m.fecha)}</td><td className="w2">{m.anulado ? <span>{m.concepto}</span> : <button>{m.concepto}</button>}<small>{m.anulado ? 'Anulado: ' + m.anulado_motivo : [m.codigo, m.clase !== 'ajuste' && (m.comision || m.fijo) ? `${fmt(m.monto)} ${m.clase === 'cable' ? 'más' : 'menos'} ${[m.comision ? `${pct(m.pct)} (${fmt(m.comision)})` : '', m.fijo ? `fijo ${fmt(m.fijo)}` : ''].filter(Boolean).join(' y ')}` : m.clase === 'cable' ? 'Sin comisión' : m.clase === 'ajuste' ? 'Ajuste' : '', m.nota].filter(Boolean).join('. ')}</small></td>
            <td className="n">{m.neto > 0 && fmt(m.neto)}</td><td className="n">{m.neto < 0 && fmt(-m.neto)}</td><td className={'n ' + (m.saldo < 0 ? 'debe' : '')}>{!m.anulado && fmt(m.saldo)}</td></tr>)}</tbody>
          <tfoot><tr><td /><td>Total</td><td className="n">{fmt(t.entra)}</td><td className="n">{fmt(t.sale)}</td><td className="n">{fmt(t.saldo)}</td></tr></tfoot></table></div>}
    </div></>
}

const CLASES: [Clase, string][] = [['ingreso', 'Entró dinero'], ['cable', 'Salió un pago'], ['ajuste', 'Ajuste']]
const ORIGEN = ['Envío USDT', 'Fondeo USA', 'Depósito USA', 'Otro']
function Formulario({ c, m, listo, cerrar }: { c: CuentaCte; m: Movimiento | null; listo: () => void; cerrar: () => void }) {
  const { yo, ir } = useApp(), { ocupado, error, setError, hacer } = useAccion(), [k, setK] = useState<Clase>(m?.clase ?? 'ingreso'), [f, setF] = useState(m?.fecha ?? hoy())
  const [ori, setOri] = useState(m && !ORIGEN.includes(m.concepto) ? 'Otro' : m?.concepto ?? ORIGEN[0]), [con, setCon] = useState(m?.concepto ?? ''), [mo, setMo] = useState(m ? fmt(Math.abs(m.monto)) : ''), [nota, setNota] = useState(m?.nota ?? ''), [resta, setResta] = useState(!!m && m.monto < 0)
  const [p, setP] = useState(m ? decir(m.pct) : ''), [fi, setFi] = useState(m ? fmt(m.fijo) : ''), [da, setDa] = useState(!!m?.cupo), [usa, setUsa] = useState(!!m?.usa_cupo), [file, setFile] = useState<File | null>(null), [anula, setAnula] = useState(false)
  const n = leerMonto(mo), fijoPropio = n != null && n < c.fijo_hasta ? c.fijo : 0, cable = k === 'cable', ing = k === 'ingreso', fijoUsd = m?.pago_id && m.moneda_pago === 'USD'
  // En un cable nuevo, la comisión y el fijo salen de la regla del cliente hasta que se escriban a mano.
  const vp = usa ? 0 : p.trim() ? leerPct(p) : cable ? c.comision : 0, vf = fi.trim() ? leerCero(fi) : cable ? fijoPropio : 0
  const com = n && vp != null ? Math.round(n * vp) / 100 : 0, total = n ? (cable ? n + com + (vf ?? 0) : ing ? n - com - (vf ?? 0) : n) : 0, libre = c.cupo_libre + (m?.usa_cupo ? m.monto : 0)
  const guardar = () => {
    const concepto = ing && ori !== 'Otro' ? ori : con.trim()
    if (!n) return setError('Escribí un monto válido.'); if (vp == null) return setError('La comisión tiene que estar entre 0 y 20%.'); if (vf == null) return setError('Revisá el importe fijo.')
    hacer(async () => { const comprobante = file ? await subir(await preparar(file), yo.id) : null; await rpc('guardar_movimiento', { p_id: m?.id ?? null, p_cliente: c.id, p_datos: { clase: k, fecha: f || null, concepto, nota, monto: k === 'ajuste' && resta ? -n : n, pct: vp, fijo: vf, da_cupo: da, usa_cupo: usa, comprobante } }) }, m ? 'Movimiento guardado' : 'Movimiento cargado').then(ok => ok && listo())
  }
  return <section className="card stackv"><h3>{m ? 'Modificar movimiento' : 'Cargar movimiento'}</h3>
    {!m && <div className="seg" role="group" aria-label="Tipo de movimiento">{CLASES.map(([id, t]) => <button key={id} aria-pressed={k === id} onClick={() => { setK(id); setError('') }}>{t}</button>)}</div>}
    <div className="fields"><div><label htmlFor="mv_f">Fecha</label><input type="date" id="mv_f" value={f} onChange={e => setF(e.target.value)} /></div>
      <div><label htmlFor="mv_m">{ing ? 'Monto que envió, en USD' : cable ? 'Monto del cable, en USD' : 'Monto, en USD'}</label><input id="mv_m" inputMode="decimal" autoComplete="off" placeholder="0,00" value={mo} disabled={!!fijoUsd} onChange={e => setMo(e.target.value)} /></div>
      {ing && <div className={ori === 'Otro' ? '' : 'w'}><label htmlFor="mv_o">De dónde viene</label><select id="mv_o" value={ori} onChange={e => { setOri(e.target.value); setCon('') }}>{ORIGEN.map(o => <option key={o}>{o}</option>)}</select></div>}
      {(!ing || ori === 'Otro') && <div className={ing ? '' : 'w'}><label htmlFor="mv_c">{cable ? 'Beneficiario' : k === 'ajuste' ? 'Motivo' : 'Cuál'}</label><input id="mv_c" autoComplete="off" maxLength={200} disabled={!!m?.pago_id} placeholder={k === 'ajuste' ? 'Por ejemplo: crédito por error en un depósito' : ''} value={con} onChange={e => setCon(e.target.value)} /></div>}
      {k === 'ajuste' && <div className="w"><div className="seg" role="group" aria-label="Sumar o restar"><button aria-pressed={!resta} onClick={() => setResta(false)}>Sumar al saldo</button><button aria-pressed={resta} onClick={() => setResta(true)}>Restar del saldo</button></div></div>}
      {k !== 'ajuste' && <><div><label htmlFor="mv_p">{ing ? 'Comisión por recibirlo, %' : 'Comisión, %'}</label><input id="mv_p" inputMode="decimal" autoComplete="off" disabled={usa} placeholder={cable ? decir(c.comision) : '0'} value={usa ? '0' : p} onChange={e => setP(e.target.value)} /></div>
        <div><label htmlFor="mv_x">Importe fijo, en USD</label><input id="mv_x" inputMode="decimal" autoComplete="off" placeholder={cable ? fmt(fijoPropio) : '0,00'} value={fi} onChange={e => setFi(e.target.value)} /></div></>}
      <div className="w"><label htmlFor="mv_n">Nota (opcional)</label><input id="mv_n" autoComplete="off" maxLength={500} value={nota} onChange={e => setNota(e.target.value)} /></div></div>
    {ing && <label className="chk"><input type="checkbox" checked={da} onChange={e => setDa(e.target.checked)} /><span>Habilita cables sin comisión por este monto, porque ya la cobré al recibirlo</span></label>}
    {cable && (libre > 0 || usa) && <label className="chk"><input type="checkbox" checked={usa} onChange={e => setUsa(e.target.checked)} /><span>Usar el cupo sin comisión. Quedan {usd(libre)}</span></label>}
    <div className="row"><label className="chg" style={{ position: 'relative', margin: 0 }}>{file || m?.comprobante ? 'Cambiar comprobante' : 'Adjuntar comprobante'}<input type="file" accept="image/*,.pdf" onChange={e => setFile(e.target.files?.[0] ?? null)} /></label>{file ? <span className="s">{file.name}</span> : m?.comprobante && <Comprobante d={m.comprobante} />}{m?.pago_id && <button className="sm" onClick={() => ir('operaciones/' + m.pago_id)}>Ver {m.codigo}</button>}</div>
    {n ? <p aria-live="polite"><strong style={{ fontWeight: 600 }}>{ing ? 'Se acreditan' : cable ? 'Se descuentan' : resta ? 'Se restan' : 'Se suman'} {usd(total)}</strong>{(com > 0 || !!vf) && k !== 'ajuste' && <span className="s">: {fmt(n)} {cable ? 'más' : 'menos'} {[com > 0 && fmt(com) + ' de comisión', !!vf && fmt(vf) + ' fijos'].filter(Boolean).join(' y ')}</span>}</p> : null}
    <Mal>{error}</Mal><div className="row"><button className="go" disabled={ocupado} onClick={guardar}>{m ? 'Guardar cambios' : 'Cargar'}</button><button onClick={cerrar}>Cancelar</button>{m && !anula && <button onClick={() => setAnula(true)}>Anular</button>}</div>
    {anula && m && <Mensaje rotulo="¿Por qué lo anulás? Queda a la vista, sin contar en el saldo." boton="Anular movimiento" ocupado={ocupado} alNo={() => setAnula(false)} alEnviar={x => hacer(() => rpc('anular_movimiento', { p_id: m.id, p_motivo: x }), 'Movimiento anulado').then(ok => ok && listo())} />}
  </section>
}
function Comprobante({ d }: { d: NonNullable<Movimiento['comprobante']> }) {
  const [mal, setMal] = useState('')
  return <><button className="sm" onClick={async () => { const w = window.open('', '_blank'); try { const u = await enlace(d.ruta); if (w) w.location.href = u; else setMal('El navegador bloqueó la ventana.') } catch (e) { w?.close(); setMal(e instanceof Falla ? e.message : 'No se pudo abrir.') } }}>Ver comprobante</button><Mal>{mal}</Mal></>
}
function Pasar({ x, listo }: { x: Fuera; listo: () => void }) {
  const { ocupado, error, setError, hacer } = useAccion(), [mo, setMo] = useState(''), [f, setF] = useState(dia(x.swift_en) || hoy()), otra = x.moneda !== 'USD'
  return <div className="stackv" style={{ gap: 8 }}><span><strong style={{ fontWeight: 600 }}>{x.beneficiario}</strong><br /><span className="s">{x.codigo}, {fmt(x.monto, x.moneda)}</span></span><div className="fields">{otra && <div><label htmlFor={'ps_m' + x.id}>Cuánto fue en USD</label><input id={'ps_m' + x.id} inputMode="decimal" value={mo} onChange={e => setMo(e.target.value)} /></div>}<div><label htmlFor={'ps_f' + x.id}>Fecha</label><input type="date" id={'ps_f' + x.id} value={f} onChange={e => setF(e.target.value)} /></div></div><div><button className="sm go" disabled={ocupado} onClick={() => { const n = otra ? leerMonto(mo) : x.monto; if (!n) return setError('Escribí cuánto fue en dólares.'); hacer(() => rpc('pasar_pago', { p_pago: x.id, p_monto: n, p_fecha: f || null }), 'Pago pasado a la cuenta').then(ok => ok && listo()) }}>Pasar a la cuenta</button></div><Mal>{error}</Mal></div>
}
function Reglas({ c, listo }: { c: CuentaCte; listo: () => void }) {
  const { ocupado, error, setError, hacer } = useAccion(), b = useAccion(), [p, setP] = useState(decir(c.comision)), [f, setF] = useState(fmt(c.fijo)), [t, setT] = useState(fmt(c.fijo_hasta)), [h, setH] = useState(c.cerrada_hasta ?? ''), [conf, setConf] = useState(false)
  return <section className="card stackv"><h3>Comisión de {c.nombre}</h3><p className="s">Se aplica a los próximos pagos. Los que ya están cargados no cambian.</p>
    <div className="fields"><div><label htmlFor="rg_p">Comisión por cable, %</label><input id="rg_p" inputMode="decimal" value={p} onChange={e => setP(e.target.value)} /></div><div><label htmlFor="rg_f">Importe fijo, en USD</label><input id="rg_f" inputMode="decimal" value={f} onChange={e => setF(e.target.value)} /></div><div><label htmlFor="rg_t">El fijo va en cables menores a</label><input id="rg_t" inputMode="decimal" value={t} onChange={e => setT(e.target.value)} /></div></div>
    <Mal>{error}</Mal><div><button className="go" disabled={ocupado} onClick={() => { const a = leerPct(p), x = leerCero(f), y = leerCero(t); if (a == null || x == null || y == null) return setError('Revisá los valores de la comisión.'); hacer(() => rpc('guardar_tarifa', { p_cliente: c.id, p_comision: a, p_fijo: x, p_hasta: y }), 'Comisión guardada').then(ok => ok && listo()) }}>Guardar comisión</button></div>
    <h3 style={{ marginTop: 8 }}>Cerrar la cuenta hasta una fecha</h3><p>{c.cerrada_hasta ? `Está cerrada hasta el ${dmy(c.cerrada_hasta)}: esos movimientos no se pueden cambiar.` : 'Cuando ya controlaste un período, cerralo para que nadie cambie esos movimientos por error.'}</p>
    <div className="row"><input type="date" aria-label="Cerrar hasta" value={h} max={hoy()} style={{ width: 190 }} onChange={e => setH(e.target.value)} /><button disabled={b.ocupado || !h || h === c.cerrada_hasta} onClick={() => b.hacer(() => rpc('cerrar_cuenta', { p_cliente: c.id, p_hasta: h }), 'Cuenta cerrada hasta el ' + dmy(h)).then(ok => ok && listo())}>Cerrar</button>{c.cerrada_hasta && !conf && <button onClick={() => setConf(true)}>Reabrir</button>}</div>
    {conf && <Confirmar titulo="¿Reabrir la cuenta?" si="Sí, reabrir" ocupado={b.ocupado} alNo={() => setConf(false)} alSi={() => b.hacer(() => rpc('cerrar_cuenta', { p_cliente: c.id, p_hasta: null }), 'Cuenta reabierta').then(ok => ok && listo())}>Los movimientos anteriores se van a poder modificar otra vez.</Confirmar>}<Mal>{b.error}</Mal></section>
}
function Bajar({ c, desde, hasta }: { c: CuentaCte; desde: string; hasta: string }) {
  const { ocupado, error, hacer } = useAccion(), [f, setF] = useState<Forma>({ formato: 'fecha', detalle: true, desde, hasta }), p = (x: Partial<Forma>) => setF({ ...f, ...x }), t = tramo(c, f.desde, f.hasta), n = t.l.length
  return <section className="card stackv"><h3>Descargar la cuenta</h3>
    <div className="fields"><div><label htmlFor="bj_o">Orden</label><select id="bj_o" value={f.formato} onChange={e => p({ formato: e.target.value as Forma['formato'] })}><option value="fecha">Por fecha, con saldo en cada línea</option><option value="planilla">Pagos arriba, ingresos abajo</option></select></div>
      <div><label htmlFor="bj_d">Comisiones</label><select id="bj_d" value={f.detalle ? '1' : ''} onChange={e => p({ detalle: !!e.target.value })}><option value="1">Mostrar el detalle</option><option value="">Solo el total de cada pago</option></select></div>
      <div><label htmlFor="bj_1">Desde</label><input type="date" id="bj_1" value={f.desde} onChange={e => p({ desde: e.target.value })} /></div><div><label htmlFor="bj_2">Hasta</label><input type="date" id="bj_2" value={f.hasta} onChange={e => p({ hasta: e.target.value })} /></div></div>
    <p>{n} {n === 1 ? 'movimiento' : 'movimientos'}. Saldo: {usd(t.saldo)}. <span className="s">No incluye los anulados, tu ganancia ni los comprobantes.</span></p>
    <div className="row"><button className="go" disabled={ocupado || (!n && !t.previos)} onClick={() => hacer(() => excelCuenta(c, f), 'Excel listo')}>Descargar Excel</button><button disabled={ocupado || (!n && !t.previos)} onClick={() => hacer(() => pdfCuenta(c, f), 'PDF listo')}>Descargar PDF</button></div><p className="s">El Excel tiene las fórmulas activas: si cambiás un monto, se recalculan la comisión y el saldo.{f.formato === 'planilla' && ' El PDF sale siempre por fecha.'}</p><Mal>{error}</Mal></section>
}
