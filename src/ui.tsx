import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react'
import { conEquipo, diasDesde, type Etapa, etiqueta, type Filtros, fechaDe, hayFiltros, meToca, paradoDesde, porConfirmar, SIN } from './lib/estados'
import { corta, dmy, enLetras, fecha, fmt, leerMonto, totales } from './lib/formato'
import type { CartaDatos, Cuenta, Documento, Novedad, Pago, Rol, Sociedad, Yo } from './lib/tipos'
import { enlace, Falla } from './lib/api'
import { bajar, pdfCarta } from './lib/descargas'

export type Ctx = {
  yo: Yo; pagos: Pago[]; cuentas: Cuenta[]; novedades: Novedad[]; sociedades: Sociedad[]; ruta: string[]; ir: (r: string) => void; cargando: boolean
  filtros: Filtros; ponerFiltros: (f: Partial<Filtros>) => void; pestana: string; ponerPestana: (p: string) => void; asc: boolean; ponerAsc: (a: boolean) => void
  avisar: (t: string) => void; refrescar: () => Promise<unknown>
}
export const Contexto = createContext<Ctx>(null!)
export const useApp = () => useContext(Contexto)

/** Corre una acción una sola vez aunque se toque dos, muestra el error y refresca los datos. */
export function useAccion() {
  const { avisar, refrescar } = useApp(), [ocupado, setOcupado] = useState(false), [error, setError] = useState('')
  const hacer = useCallback(async (f: () => Promise<unknown>, ok = '') => {
    setOcupado(true); setError('')
    try { await f(); if (ok) avisar(ok); await refrescar(); return true }
    catch (e) { if (!(e instanceof Falla)) console.error(e); setError(e instanceof Falla ? e.message : 'Algo falló. Probá de nuevo.'); return false }
    finally { setOcupado(false) }
  }, [avisar, refrescar])
  return { ocupado, error, setError, hacer }
}
export const Mal = ({ children, id }: { children?: ReactNode; id?: string }) => <p className="bad" role="alert" id={id}>{children}</p>
export const Tag = ({ p, rol }: { p: Pago; rol: Rol }) => { const { yo } = useApp(), [t, c] = etiqueta(p, rol, yo); return <span className={'tag ' + c}>{t}</span> }
export const Entre = ({ children }: { children: ReactNode }) => <div className="row" style={{ justifyContent: 'space-between' }}>{children}</div>
export const Volver = ({ a, children = 'Volver al listado' }: { a: string; children?: ReactNode }) => { const { ir } = useApp(); return <button className="bk" style={{ display: 'block', marginTop: 14 }} onClick={() => ir(a)}>{children}</button> }

export function Fechas({ p, rol, todas }: { p: Pago; rol: Rol; todas?: boolean }) {
  const l: [string, string | null | undefined][] = [[rol === 'admin' ? 'Recibido' : 'Cargado', rol === 'admin' ? p.recibido : p.cargado], ['Aprobado', p.aprobado], ['Carta', p.carta_en], ...(rol === 'final' ? [] : [['Confirmada', p.carta_ok] as [string, string | null | undefined]]), ['SWIFT', p.swift_en]]
  return <span className="fch">{l.filter(x => todas || x[1]).map(([n, d]) => <span key={n}>{n} <b>{fecha(d) || 'pendiente'}</b></span>)}</span>
}

/** Total en gestión y cuántos pagos esperan a quien mira. */
export function Hero({ titulo, boton, pagos, rotulo }: { titulo: string; boton?: ReactNode; pagos: Pago[]; rotulo?: string }) {
  const { yo, cargando } = useApp(), vivos = pagos.filter(p => p.estado !== 'cerrada' && p.estado !== 'rechazada'), T = totales(vivos), n = vivos.length, t = vivos.filter(p => meToca(p, yo)).length
  return <section className="hero pagos"><div className="top"><h2>{titulo}</h2>{boton}</div>
    {cargando ? <div aria-hidden="true"><i className="hueso" style={{ width: 190, height: 34 }} /><i className="hueso" style={{ width: 260, height: 16, marginTop: 8 }} /></div>
      : <><div className="fig"><span>{T[0]?.[0] ?? 'USD'}</span> {fmt(T[0]?.[1] ?? 0)}{T.length > 1 && <small>y {T.slice(1).map(([m, x]) => fmt(x, m)).join(' y ')}</small>}</div>
        <p className="lab">{rotulo ?? (yo.rol === 'admin' ? 'en gestión' : 'en camino')}{n > 0 && <>, en {n} {n === 1 ? 'pago' : 'pagos'}. {t ? `${t} ${t === 1 ? 'espera' : 'esperan'} tu respuesta.` : 'No te falta nada.'}</>}</p></>}
  </section>
}

/** El recorrido: cuántos pagos y cuánta plata hay en cada paso. Tocar un paso filtra la lista. */
export function Recorrido({ pagos, etapas, otras }: { pagos: Pago[]; etapas: Etapa[]; otras: [string, string, number][] }) {
  const { yo, pestana, ponerPestana } = useApp(), elegir = (id: string) => ponerPestana(pestana === id ? 'todas' : id), O = otras.filter(o => o[2] || pestana === o[0])
  return <><div className="ruta" data-n={etapas.length} role="group" aria-label="Pagos en cada paso">{etapas.map(e => { const l = pagos.filter(e.es), T = totales(l)
    return <button key={e.id} className={l.some(p => meToca(p, yo)) ? 'toca' : ''} aria-pressed={pestana === e.id} onClick={() => elegir(e.id)}><b>{l.length}</b><span>{e.corto ?? e.nombre}</span>{(T.length ? T : [['', 0] as [string, number]]).map(([m, x]) => <em key={m}>{(m && m !== 'USD' ? m + ' ' : '') + Math.round(x).toLocaleString('es-AR')}</em>)}</button> })}</div>
    {O.length > 0 && <div className="otras">{O.map(([id, n, c]) => <button key={id} className="sm" aria-pressed={pestana === id} onClick={() => elegir(id)}>{n} ({c})</button>)}</div>}</>
}

/** Un pago con todo a la vista. La tarjeta entera abre la ficha. */
export function Tarjeta({ p, principal, abrir }: { p: Pago; principal: boolean; abrir: (p: Pago) => void }) {
  const { yo } = useApp(), rol = yo.rol, toca = p.eliminado ? null : meToca(p, yo), staff = rol === 'equipo' || (rol === 'admin' && conEquipo(yo)), d = p.eliminado ? null : paradoDesde(p), n = diasDesde(d), fin = p.estado === 'rechazada' || !!p.eliminado
  const pasos: [string, string | null | undefined][] = staff ? [['Carta', p.carta_en], ['Cliente', p.carta_ok], ['OK', p.fondos_ok], ['Aprobada', p.fondos_ok && !p.falta_visto ? p.visto ?? p.fondos_ok : null], ['SWIFT', p.swift_en]] : [rol === 'admin' ? ['Recibido', p.recibido ?? p.cargado] : ['Cargado', p.cargado], ['Aprobado', p.aprobado], ['Carta', p.carta_en], ['SWIFT', p.swift_en]], sig = pasos.findIndex(x => !x[1])
  const quien = [p.codigo, p.cliente, p.final && (p.cliente ? 'de ' + p.final : p.final)].filter(Boolean).join(', '), cuenta = p.cuenta ? (p.plaza ? `Cuenta en ${p.plaza}, termina en ${p.cuenta}` : `Cuenta terminada en ${p.cuenta}`) : ''
  return <li className={'pago' + (toca ? ' toca' : '')} onClick={() => abrir(p)}>
    <div className="l"><button className="nom">{p.beneficiario || (p.leyendo ? 'Leyendo documento…' : 'Sin beneficiario')}</button><strong>{fmt(p.monto, p.moneda)}</strong></div>
    <p className="dato"><span>{quien}</span>{cuenta && <span>{cuenta}</span>}{rol === 'admin' && p.beneficiario && p.titular !== 'empresa' && <span className="tag h">Persona física</span>}</p>
    <dl className="pasos">{pasos.map(([t, f], i) => <div key={t} className={f ? (!staff && i === 2 && toca && porConfirmar(p) ? 'ahora' : 'hecho') : toca && i === sig && !porConfirmar(p) ? 'ahora' : ''}><dt>{t}</dt><dd>{f ? <b>{corta(f)}</b> : fin ? 'No' : p.estado === 'cerrada' ? '-' : 'Falta'}</dd></div>)}</dl>
    <div className="pie"><p><strong>{p.eliminado ? 'Eliminada' : etiqueta(p, rol, yo)[0]}</strong>{d && <>, {n ? `hace ${n} ${n === 1 ? 'día' : 'días'}` : 'desde hoy'}</>}</p>{toca && <button className={principal ? 'go' : 'sec'}>{toca}</button>}</div>
  </li>
}
export const Esqueleto = () => <><p className="hid" role="status">Cargando los pagos</p><ul className="pagos" aria-hidden="true">{[1, 2, 3].map(i => <li className="pago" key={i}>{[[70, 18], [52, 14], [100, 40], [40, 16]].map(([w, h], k) => <i key={k} className="hueso" style={{ width: w + '%', height: h, marginTop: k ? 8 : 0 }} />)}</li>)}</ul></>
export const useAncho = (q: string) => { const [v, setV] = useState(() => matchMedia(q).matches); useEffect(() => { const m = matchMedia(q), f = () => setV(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [q]); return v }

export function Pestanas({ lista }: { lista: [string, string, number][] }) {
  const { pestana, ponerPestana } = useApp()
  return <div className="tabs">{lista.map(([id, n, c]) => <button key={id} aria-pressed={pestana === id} onClick={() => ponerPestana(id)}>{n} ({c})</button>)}</div>
}

export function BarraFiltros({ sinPropias, buscar }: { sinPropias?: boolean; buscar?: ReactNode }) {
  const { yo, filtros: f, ponerFiltros, cuentas, pagos } = useApp(), [abierto, setAbierto] = useState(false), admin = yo.rol === 'admin'
  const finales = (id: string) => cuentas.filter(c => c.cliente_id === id), clientes = cuentas.filter(c => c.rol === 'cliente'), mios = admin ? [] : cuentas
  const nombre = f.cliente === 'propias' ? 'Propias' : cuentas.find(c => c.id === f.cliente)?.nombre ?? 'Todos'
  const cuando = { todo: 'todas las fechas', hoy: 'hoy', '7': 'últimos 7 días', mes: 'este mes', rango: `${dmy(f.desde)} al ${dmy(f.hasta)}` }[f.periodo]
  const puestos = [f.cliente, f.beneficiario, f.periodo !== 'todo'].filter(Boolean).length
  const ben = [...new Set([...pagos.map(p => p.beneficiario), f.beneficiario].filter(Boolean))].sort((a, b) => a.localeCompare(b))
  return <div className={'fw ' + (abierto ? 'on' : '')}>
    {buscar !== undefined ? <div className="busca"><label htmlFor="f_q">{admin ? 'Buscar cliente, beneficiario u operación' : 'Buscar beneficiario u operación'}</label><input id="f_q" type="search" enterKeyHint="search" autoComplete="off" value={f.q} onChange={e => ponerFiltros({ q: e.target.value })} /><button className="sec fil" aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>Filtros{puestos ? ` (${puestos})` : ''}</button>{buscar}</div>
    : <button className="fbtn" aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>{abierto ? 'Ocultar filtros' : 'Filtrar'}<span>{[nombre, f.beneficiario, cuando].filter(Boolean).join(', ')}</span></button>}
    <section className="flt">
      {(admin || mios.length > 0) && <div className="w"><label htmlFor="f_cli">{admin ? 'Cliente' : 'Cliente final'}</label><select id="f_cli" value={f.cliente} onChange={e => ponerFiltros({ cliente: e.target.value })}>
        <option value="">{admin ? 'Todos los clientes' : 'Todos'}</option>
        {admin ? clientes.flatMap(c => [<option key={c.id} value={c.id}>{c.nombre}</option>, ...finales(c.id).map(x => <option key={x.id} value={x.id}>— {x.nombre} (cliente final)</option>)]) : mios.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        {!admin && !sinPropias && <option value="propias">Cargadas por vos, sin cliente final</option>}
      </select></div>}
      <div className="w"><label htmlFor="f_ben">Beneficiario</label><select id="f_ben" value={f.beneficiario} onChange={e => ponerFiltros({ beneficiario: e.target.value })}><option value="">Todos los beneficiarios</option>{ben.map(b => <option key={b}>{b}</option>)}</select></div>
      <div><label htmlFor="f_por">Fecha de</label><select id="f_por" value={f.por} onChange={e => ponerFiltros({ por: e.target.value as Filtros['por'] })}><option value="inicio">{admin ? 'Recibido' : 'Cargado'}</option><option value="aprobado">Aprobado</option><option value="carta_en">Carta subida</option><option value="swift_en">SWIFT subido</option></select></div>
      <div><label htmlFor="f_per">Período</label><select id="f_per" value={f.periodo} onChange={e => ponerFiltros({ periodo: e.target.value as Filtros['periodo'] })}><option value="todo">Todas las fechas</option><option value="hoy">Hoy</option><option value="7">Últimos 7 días</option><option value="mes">Este mes</option><option value="rango">Elegir fechas</option></select></div>
      {f.periodo === 'rango' && <><div><label htmlFor="f_desde">Desde</label><input type="date" id="f_desde" value={f.desde} onChange={e => ponerFiltros({ desde: e.target.value })} /></div><div><label htmlFor="f_hasta">Hasta</label><input type="date" id="f_hasta" value={f.hasta} onChange={e => ponerFiltros({ hasta: e.target.value })} /></div>{f.desde && f.hasta && f.desde > f.hasta && <p className="bad w">La fecha desde es posterior a la fecha hasta.</p>}</>}
      {hayFiltros(f) && <div className="w"><button className="sm" onClick={() => ponerFiltros(SIN)}>Quitar filtros</button></div>}
    </section>
  </div>
}

const TOPE = 200
export function Tabla({ lista, abrir }: { lista: Pago[]; abrir: (p: Pago) => void }) {
  const { yo, filtros, asc, ponerAsc, cuentas } = useApp(), admin = yo.rol === 'admin', [tope, setTope] = useState(TOPE)
  const conCliente = admin || cuentas.length > 0 || lista.some(p => p.final_id || p.cliente)
  const otras = ([['inicio', admin ? 'Recibido' : 'Cargado'], ['aprobado', 'Aprobado'], ['carta_en', 'Carta'], ['swift_en', 'SWIFT']] as [Filtros['por'], string][]).filter(x => x[0] !== filtros.por)
  const dc = (d: string) => (d ? <>{dmy(d).slice(0, 6)}<span className="yy">{d.slice(0, 2)}</span>{d.slice(2, 4)}</> : 'Pendiente')
  return <><div className="xls" tabIndex={0} role="region" aria-label="Listado de operaciones"><table>
    <thead><tr><th aria-sort={asc ? 'ascending' : 'descending'}><button aria-label="Fecha, cambiar el orden" onClick={() => ponerAsc(!asc)}>Fecha <span aria-hidden="true">{asc ? '↑' : '↓'}</span></button></th><th>Operación</th>{conCliente && <th>Cliente</th>}<th>Estado</th><th>Beneficiario</th><th className="n">Monto</th>{otras.map(o => <th key={o[0]}>{o[1]}</th>)}</tr></thead>
    <tbody>{lista.slice(0, tope).map(p => <tr key={p.id} onClick={() => abrir(p)}><td>{dc(fechaDe(p, filtros.por, yo.rol))}</td><td><button>{p.codigo}</button></td>
      {conCliente && <td className="w1">{p.cliente ? <>{p.cliente}{p.final && <small>de {p.final}</small>}</> : p.final || 'Propia'}</td>}
      <td><Tag p={p} rol={yo.rol} /></td><td className="w2">{p.beneficiario || (p.leyendo ? 'Leyendo documento…' : 'Sin beneficiario')}{admin && p.beneficiario && p.titular !== 'empresa' && <> <span className="tag h">Persona física</span></>}</td>
      <td className="n">{fmt(p.monto, p.moneda)}</td>{otras.map(o => { const d = fechaDe(p, o[0], yo.rol); return <td key={o[0]}>{d && dmy(d)}</td> })}</tr>)}</tbody>
  </table></div>{lista.length > tope && <p style={{ marginTop: 12 }}><button onClick={() => setTope(tope + TOPE)}>Mostrar más ({lista.length - tope})</button></p>}</>
}

export function CartaVista({ c }: { c: CartaDatos }) {
  return <div className="prev" tabIndex={0} aria-label="Carta de pago"><div className="paper lt"><p className="st">Carta de pago {c.codigo}{c.empresa && ` - ${c.empresa}`}</p>{c.secciones.map(s => <div key={s.titulo}><h5>{s.titulo}</h5><dl>{s.filas.map(([a, v], i) => <FilaCarta key={i} a={a} v={v} />)}</dl></div>)}</div></div>
}
const FilaCarta = ({ a, v }: { a: string; v: string | null }) => <><dt>{a}:</dt><dd>{v || 'No figura'}</dd></>
export function DescargarCarta({ c, grande }: { c: CartaDatos; grande?: boolean }) {
  const [t, setT] = useState(''), [o, setO] = useState(false)
  return <><button className={grande ? 'go full' : ''} disabled={o} onClick={async () => { setO(true); setT('Preparando el PDF…'); try { bajar(await pdfCarta(c), `Carta de pago ${c.codigo}.pdf`); setT('Descargada.') } catch (e) { setT(e instanceof Falla ? e.message : 'No se pudo generar el PDF.') } setO(false) }}>Descargar carta de pago</button><p className="s" role="status">{t}</p></>
}

/** Vista del archivo original con un enlace que vence. En el celular, los PDF se abren aparte. */
export function Archivo({ d, codigo, grande, rotulo }: { d: Documento; codigo: string; grande?: boolean; rotulo?: string }) {
  const [url, setUrl] = useState(''), [mal, setMal] = useState(''), [bajando, setBajando] = useState(false), [texto, setTexto] = useState(''), esTexto = d.mime === 'text/plain', foto = d.mime.startsWith('image/'), pdf = d.mime === 'application/pdf', ancho = matchMedia('(min-width:961px)').matches
  useEffect(() => { let v = true; setUrl(''); if (foto || (pdf && ancho)) enlace(d.ruta).then(u => v && setUrl(u), e => v && setMal(e.message)); return () => { v = false } }, [d.ruta, foto, pdf, ancho])
  useEffect(() => { if (!esTexto) return; let v = true; setTexto(''); enlace(d.ruta).then(u => fetch(u)).then(r => { if (!r.ok) throw new Error(); return r.arrayBuffer() }).then(b => v && setTexto(new TextDecoder().decode(b)), () => v && setMal('No se pudo mostrar el mensaje. Usá Descargar.')); return () => { v = false } }, [d.ruta, esTexto])
  const nombre = `${{ origen: 'Documento', carta: 'Carta de pago', swift: 'SWIFT' }[d.tipo]} ${codigo}.${d.nombre.split('.').pop()}`
  const abrir = async () => { const w = window.open('', '_blank'); try { const u = await enlace(d.ruta); if (w) w.location.href = u; else setMal('El navegador bloqueó la ventana. Usá Descargar.'); } catch (e: any) { w?.close(); setMal(e.message) } }
  const descargar = async () => { setBajando(true); setMal(''); try { const r = await fetch(await enlace(d.ruta)); if (!r.ok) throw new Error(String(r.status)); bajar(await r.blob(), nombre) } catch (e) { setMal(e instanceof Falla ? e.message : 'No se pudo descargar. Revisá tu conexión y probá de nuevo.') } setBajando(false) }
  return <div className="stackv">
    {grande && <button className="go full" disabled={bajando} onClick={descargar}>{bajando ? 'Descargando…' : rotulo}</button>}
    {texto && <pre className="mensaje" tabIndex={0}>{texto}</pre>}
    {foto && url && <div className="prev"><img src={url} alt={'Imagen de ' + d.nombre} /></div>}
    {pdf && ancho && url && <iframe src={url} title={d.nombre} style={{ width: '100%', height: 620, border: '1px solid var(--line)', borderRadius: 6, background: '#fff' }} />}
    <div className="row">{!grande && <span className="s" style={{ flex: '1 1 140px', overflowWrap: 'anywhere' }}>{d.nombre}</span>}{(pdf || foto) && <button className="sm" onClick={abrir}>Abrir</button>}{!grande && <button className="sm" disabled={bajando} onClick={descargar}>{bajando ? 'Descargando…' : 'Descargar'}</button>}</div>
    <Mal>{mal}</Mal>
  </div>
}

export function CampoMonto({ texto, setTexto, moneda, setMoneda, id, grande }: { texto: string; setTexto: (t: string) => void; moneda: string; setMoneda: (m: string) => void; id: string; grande?: boolean }) {
  const n = leerMonto(texto)
  return <><input id={id} className={grande ? 'monto' : ''} inputMode="decimal" enterKeyHint="done" autoComplete="off" placeholder="0,00" value={texto} onChange={e => setTexto(e.target.value)} aria-describedby={id + '_l'} />
    <div className="ccy" role="group" aria-label="Moneda">{[['USD', 'USD, dólares'], ['EUR', 'EUR, euros']].map(([m, t]) => <button type="button" key={m} aria-pressed={moneda === m} onClick={() => setMoneda(m)}>{t}</button>)}</div>
    <p id={id + '_l'} className="s" style={{ minHeight: 21 }}>{!texto ? '' : n ? `${fmt(n, moneda)}: ${enLetras(n)}` : 'No se entiende el monto. Usá, por ejemplo, 45.000,00.'}</p></>
}

export function Confirmar({ titulo, children, si, no, alSi, alNo, ocupado }: { titulo: string; children?: ReactNode; si: string; no?: string; alSi: () => void; alNo: () => void; ocupado?: boolean }) {
  return <div className="alert block" role="alertdialog" aria-label={titulo}><strong>{titulo}</strong>{children}<div className="row"><button className="go" disabled={ocupado} onClick={alSi}>{si}</button><button onClick={alNo}>{no ?? 'No, volver'}</button></div></div>
}
export function Mensaje({ rotulo, boton, alEnviar, alNo, ocupado }: { rotulo: string; boton: string; alEnviar: (t: string) => void; alNo: () => void; ocupado?: boolean }) {
  const [t, setT] = useState('')
  return <div className="stackv"><div><label htmlFor="m_t">{rotulo}</label><textarea id="m_t" autoFocus maxLength={500} value={t} onChange={e => setT(e.target.value)} /></div><div className="row"><button className="go" disabled={ocupado} onClick={() => alEnviar(t)}>{boton}</button><button onClick={alNo}>Cancelar</button></div></div>
}
