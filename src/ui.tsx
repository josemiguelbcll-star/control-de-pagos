import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react'
import { type Etapa, etiqueta, type Filtros, fechaDe, hayFiltros, SIN } from './lib/estados'
import { dmy, enLetras, fecha, fmt, leerMonto, resumen, totales } from './lib/formato'
import type { CartaDatos, Cuenta, Documento, Novedad, Pago, Rol, Sociedad, Yo } from './lib/tipos'
import { enlace, Falla } from './lib/api'
import { bajar, pdfCarta } from './lib/descargas'

export type Ctx = {
  yo: Yo; pagos: Pago[]; cuentas: Cuenta[]; novedades: Novedad[]; sociedades: Sociedad[]; ruta: string[]; ir: (r: string) => void; cargando: boolean
  filtros: Filtros; ponerFiltros: (f: Partial<Filtros>) => void; pestana: string; ponerPestana: (p: string) => void; asc: boolean; ponerAsc: (a: boolean) => void
  avisar: (t: string) => void; refrescar: () => Promise<void>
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
export const Tag = ({ p, rol }: { p: Pago; rol: Rol }) => { const [t, c] = etiqueta(p, rol); return <span className={'tag ' + c}>{t}</span> }
export const Entre = ({ children }: { children: ReactNode }) => <div className="row" style={{ justifyContent: 'space-between' }}>{children}</div>
export const Volver = ({ a, children = 'Volver al listado' }: { a: string; children?: ReactNode }) => { const { ir } = useApp(); return <button className="bk" style={{ display: 'block', marginTop: 14 }} onClick={() => ir(a)}>{children}</button> }

export function Fechas({ p, rol, todas }: { p: Pago; rol: Rol; todas?: boolean }) {
  const l: [string, string | null | undefined][] = [[rol === 'admin' ? 'Recibido' : 'Cargado', rol === 'admin' ? p.recibido : p.cargado], ['Aprobado', p.aprobado], ['Carta', p.carta_en], ...(rol === 'final' ? [] : [['Confirmada', p.carta_ok] as [string, string | null | undefined]]), ['SWIFT', p.swift_en]]
  return <span className="fch">{l.filter(x => todas || x[1]).map(([n, d]) => <span key={n}>{n} <b>{fecha(d) || 'pendiente'}</b></span>)}</span>
}

export function Hero({ titulo, boton, rotulo, lista, etapas, pagos }: { titulo: string; boton?: ReactNode; rotulo: string; lista: Pago[]; etapas: Etapa[]; pagos: Pago[] }) {
  const { pestana, ponerPestana } = useApp(), T = totales(lista).map(([m, n]) => fmt(n, m)), G = etapas.map(e => ({ ...e, l: pagos.filter(e.es) }))
  return <section className="hero">
    <div className="top"><h2>{titulo}</h2>{boton}</div><div className="lab">{rotulo}</div>
    <div className="fig">{T[0] ?? 'USD 0,00'}{T.length > 1 && <small>y {T.slice(1).join(' y ')}</small>}</div>
    <div className="bar" aria-hidden="true">{G.some(g => g.l.length) ? G.filter(g => g.l.length).map(g => <i key={g.id} style={{ flex: g.l.length, '--c': g.color } as any} />) : <i style={{ flex: 1, '--c': '#1d4d54' } as any} />}</div>
    <div className="tiles">{G.map(g => <button key={g.id} aria-pressed={pestana === g.id} style={{ '--c': g.color } as any} onClick={() => ponerPestana(pestana === g.id ? 'todas' : g.id)}><span className="l">{g.nombre} ({g.l.length})</span><strong>{totales(g.l).map(([m, n]) => <span key={m} style={{ display: 'block' }}>{fmt(n, m)}</span>)}{!g.l.length && '-'}</strong></button>)}</div>
  </section>
}

export function Pestanas({ lista }: { lista: [string, string, number][] }) {
  const { pestana, ponerPestana } = useApp()
  return <div className="tabs">{lista.map(([id, n, c]) => <button key={id} aria-pressed={pestana === id} onClick={() => ponerPestana(id)}>{n} ({c})</button>)}</div>
}

export function BarraFiltros({ sinPropias }: { sinPropias?: boolean }) {
  const { yo, filtros: f, ponerFiltros, cuentas, pagos } = useApp(), [abierto, setAbierto] = useState(false), admin = yo.rol === 'admin'
  const finales = (id: string) => cuentas.filter(c => c.cliente_id === id), clientes = cuentas.filter(c => c.rol === 'cliente'), mios = admin ? [] : cuentas
  const nombre = f.cliente === 'propias' ? 'Propias' : cuentas.find(c => c.id === f.cliente)?.nombre ?? 'Todos'
  const cuando = { todo: 'todas las fechas', hoy: 'hoy', '7': 'últimos 7 días', mes: 'este mes', rango: `${dmy(f.desde)} al ${dmy(f.hasta)}` }[f.periodo]
  const ben = [...new Set([...pagos.map(p => p.beneficiario), f.beneficiario].filter(Boolean))].sort((a, b) => a.localeCompare(b))
  return <div className={'fw ' + (abierto ? 'on' : '')}>
    <button className="fbtn" aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>{abierto ? 'Ocultar filtros' : 'Filtrar'}<span>{[nombre, f.beneficiario, cuando].filter(Boolean).join(', ')}</span></button>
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
  const conCliente = admin || cuentas.length > 0 || lista.some(p => p.final_id)
  const otras = ([['inicio', admin ? 'Recibido' : 'Cargado'], ['aprobado', 'Aprobado'], ['carta_en', 'Carta'], ['swift_en', 'SWIFT']] as [Filtros['por'], string][]).filter(x => x[0] !== filtros.por)
  const corta = (d: string) => (d ? <>{dmy(d).slice(0, 6)}<span className="yy">{d.slice(0, 2)}</span>{d.slice(2, 4)}</> : 'Pendiente')
  return <><div className="xls" tabIndex={0} role="region" aria-label="Listado de operaciones"><table>
    <thead><tr><th aria-sort={asc ? 'ascending' : 'descending'}><button aria-label="Fecha, cambiar el orden" onClick={() => ponerAsc(!asc)}>Fecha <span aria-hidden="true">{asc ? '↑' : '↓'}</span></button></th><th>Operación</th>{conCliente && <th>Cliente</th>}<th>Estado</th><th>Beneficiario</th><th className="n">Monto</th>{otras.map(o => <th key={o[0]}>{o[1]}</th>)}</tr></thead>
    <tbody>{lista.slice(0, tope).map(p => <tr key={p.id} onClick={() => abrir(p)}><td>{corta(fechaDe(p, filtros.por, yo.rol))}</td><td><button>{p.codigo}</button></td>
      {conCliente && <td className="w1">{admin ? <>{p.cliente}{p.final && <small>de {p.final}</small>}</> : p.final || 'Propia'}</td>}
      <td><Tag p={p} rol={yo.rol} /></td><td className="w2">{p.beneficiario || (p.leyendo ? 'Leyendo documento…' : 'Sin beneficiario')}{admin && p.beneficiario && p.titular !== 'empresa' && <> <span className="tag h">Persona física</span></>}</td>
      <td className="n">{fmt(p.monto, p.moneda)}</td>{otras.map(o => { const d = fechaDe(p, o[0], yo.rol); return <td key={o[0]}>{d && dmy(d)}</td> })}</tr>)}</tbody>
  </table></div>{lista.length > tope && <p style={{ marginTop: 12 }}><button onClick={() => setTope(tope + TOPE)}>Mostrar más ({lista.length - tope})</button></p>}<p className="tot">{resumen(lista)}</p></>
}

export function CartaVista({ c }: { c: CartaDatos }) {
  return <div className="prev" tabIndex={0} aria-label="Carta de pago"><div className="paper lt"><p className="st">Carta de pago {c.codigo} - {c.empresa}</p>{c.secciones.map(s => <div key={s.titulo}><h5>{s.titulo}</h5><dl>{s.filas.map(([a, v], i) => <FilaCarta key={i} a={a} v={v} />)}</dl></div>)}</div></div>
}
const FilaCarta = ({ a, v }: { a: string; v: string | null }) => <><dt>{a}:</dt><dd>{v || 'No figura'}</dd></>
export function DescargarCarta({ c, grande }: { c: CartaDatos; grande?: boolean }) {
  const [t, setT] = useState(''), [o, setO] = useState(false)
  return <><button className={grande ? 'go full' : ''} disabled={o} onClick={async () => { setO(true); setT('Preparando el PDF…'); try { bajar(await pdfCarta(c), `Carta de pago ${c.codigo}.pdf`); setT('Descargada.') } catch (e) { setT(e instanceof Falla ? e.message : 'No se pudo generar el PDF.') } setO(false) }}>Descargar carta de pago</button><p className="s" role="status">{t}</p></>
}

/** Vista del archivo original con un enlace que vence. En el celular, los PDF se abren aparte. */
export function Archivo({ d, codigo, grande, rotulo }: { d: Documento; codigo: string; grande?: boolean; rotulo?: string }) {
  const [url, setUrl] = useState(''), [mal, setMal] = useState(''), [bajando, setBajando] = useState(false), foto = d.mime.startsWith('image/'), pdf = d.mime === 'application/pdf', ancho = matchMedia('(min-width:961px)').matches
  useEffect(() => { let v = true; setUrl(''); if (foto || (pdf && ancho)) enlace(d.ruta).then(u => v && setUrl(u), e => v && setMal(e.message)); return () => { v = false } }, [d.ruta, foto, pdf, ancho])
  const nombre = `${{ origen: 'Documento', carta: 'Carta de pago', swift: 'SWIFT' }[d.tipo]} ${codigo}.${d.nombre.split('.').pop()}`
  const abrir = async () => { const w = window.open('', '_blank'); try { const u = await enlace(d.ruta); if (w) w.location.href = u; else setMal('El navegador bloqueó la ventana. Usá Descargar.'); } catch (e: any) { w?.close(); setMal(e.message) } }
  const descargar = async () => { setBajando(true); setMal(''); try { const r = await fetch(await enlace(d.ruta)); if (!r.ok) throw new Error(String(r.status)); bajar(await r.blob(), nombre) } catch (e) { setMal(e instanceof Falla ? e.message : 'No se pudo descargar. Revisá tu conexión y probá de nuevo.') } setBajando(false) }
  return <div className="stackv">
    {grande && <button className="go full" disabled={bajando} onClick={descargar}>{bajando ? 'Descargando…' : rotulo}</button>}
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
