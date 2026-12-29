import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { configurado, cuandoCorte, hayVersionNueva, rpc, sb } from './lib/api'
import { cuantosPendientes, type Filtros, meToca, SIN } from './lib/estados'
import { hoy } from './lib/formato'
import type { Cuenta, Detalle, Novedad, Pago, Sociedad, Yo } from './lib/tipos'
import { Contexto, type Ctx, Mal, useApp, Volver } from './ui'
import { CambiarClave, Ingreso, SegundoFactor } from './pantallas/Ingreso'
import { Operaciones } from './pantallas/Operaciones'
import { NuevoPago } from './pantallas/NuevoPago'
import { FichaCliente } from './pantallas/FichaCliente'
import { FichaAdmin } from './pantallas/FichaAdmin'
import { FichaEquipo, Listado, Saldos } from './pantallas/Equipo'
import { Pendientes } from './pantallas/Pendientes'
import { MisClientes } from './pantallas/MisClientes'
import { Cuentas } from './pantallas/Cuentas'
import { CuentaCorriente } from './pantallas/CuentaCorriente'
import { Novedades } from './pantallas/Novedades'

const enListado = () => { const p = partes(); return ['operaciones', 'aprobar', 'transferir', 'hechas'].includes(p[0] ?? 'operaciones') && !p[1] }
const L_ = ['aprobar', 'transferir', 'hechas']
const partes = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean)
const ICONO = { saldo: 'M4 7h13l3 3v9H4zM4 7l10-3v3M15.500 13.500h4.500', lista: 'M4 6h16M4 12h16M4 18h10', doc: 'M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h4', gente: 'M5.5 8a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M2.5 20c.5-4 3-6 6.500-6s6 2 6.500 6M16 5a3.500 3.500 0 0 1 0 6.500M18 14.500c2 .8 3.200 2.700 3.500 5.500', ok: 'M4 12.500l5 5L20 6.500', manda: 'M4 12h15M13 6l6 6-6 6', subir: 'M12 16V4M7 9l5-5 5 5M4 15v5h16v-5' }

export function App() {
  const [yo, setYo] = useState<Yo | null | undefined>(undefined), [error, setError] = useState('')
  const ver = useCallback(async () => {
    setError(''); const { data } = await sb.auth.getSession(); if (!data.session) return setYo(null)
    try { const n = await rpc<Yo>('yo'); setYo(a => JSON.stringify(a) === JSON.stringify(n) ? a : n) } catch (e: any) { if (yoRef.current === undefined) setError(e.message) }
  }, [])
  const yoRef = useRef(yo); yoRef.current = yo
  const salir = useCallback(async () => { await sb.auth.signOut({ scope: 'local' }).catch(() => {}); location.hash = ''; setYo(null) }, [])
  useEffect(() => { cuandoCorte(m => { if (m === 'sesion_vencida') salir(); else ver() }); if (configurado) ver() }, [ver, salir])
  // Al abrir la app y al ingresar, si quedó abierta una versión vieja se cambia por la nueva. Una vez por minuto como mucho, para no recargar en círculo.
  const quien = yo === undefined ? undefined : yo?.id ?? ''
  useEffect(() => {
    if (quien === undefined) return
    let v = true; hayVersionNueva().then(nueva => { if (!v || !nueva) return; try { if (Date.now() - Number(sessionStorage.getItem('recarga') ?? 0) < 60000) return; sessionStorage.setItem('recarga', String(Date.now())) } catch { return } location.reload() })
    return () => { v = false }
  }, [quien])
  if (!configurado) return <Marco><div className="one"><div className="head"><h2>Falta configurar</h2></div><p>Definí VITE_SUPABASE_URL y VITE_SUPABASE_KEY y volvé a compilar.</p></div></Marco>
  if (yo === undefined) return <Marco><p style={{ padding: '40px 0' }}>{error ? <>{error} <button onClick={ver}>Reintentar</button></> : 'Cargando…'}</p></Marco>
  if (!yo) return <Marco><Ingreso alEntrar={ver} /></Marco>
  if (yo.segundo_factor) return <Marco><SegundoFactor alEntrar={ver} alSalir={salir} /></Marco>
  if (yo.debe_cambiar) return <Marco><CambiarClave yo={yo} alTerminar={ver} alSalir={salir} /></Marco>
  return <Adentro key={yo.id} yo={yo} salir={salir} verYo={ver} />
}

const Marca = () => <h1><svg viewBox="0 0 30 30" aria-hidden="true"><rect width="30" height="30" rx="7" fill="#ffe3dc" /><path d="M7 11.5h14M17 7l4.500 4.500L17 16" fill="none" stroke="#07343a" strokeWidth="2.6" /><path d="M23 19.500H9M13 15l-4.500 4.500L13 24" fill="none" stroke="#0b6771" strokeWidth="2.6" /></svg>Control de pagos</h1>
const Marco = ({ children }: { children: React.ReactNode }) => <><header><div className="wrap"><Marca /></div></header><main className="wrap">{children}</main></>

function Adentro({ yo, salir, verYo }: { yo: Yo; salir: () => void; verYo: () => void }) {
  const admin = yo.rol === 'admin', [ruta, setRuta] = useState(partes), [pagos, setPagos] = useState<Pago[]>([]), [cuentas, setCuentas] = useState<Cuenta[]>([]), [novedades, setNovedades] = useState<Novedad[]>([]), [sociedades, setSociedades] = useState<Sociedad[]>([]), [cargando, setCargando] = useState(true), [error, setError] = useState('')
  const [filtros, setFiltros] = useState<Filtros>(SIN), [pestana, setPestana] = useState('todas'), [asc, setAsc] = useState(false), [aviso, setAviso] = useState(''), [vueltas, setVueltas] = useState(0), reloj = useRef(0), pedido = useRef(0)
  const refrescar = useCallback(async () => {
    const n = ++pedido.current; verYo()
    try {
      const [p, c, v, s] = await Promise.all([rpc<Pago[]>('listar_pagos'), yo.rol === 'final' || yo.rol === 'equipo' ? [] : rpc<Cuenta[]>('listar_cuentas'), rpc<Novedad[]>('listar_novedades'), admin ? rpc<Sociedad[]>('listar_sociedades') : yo.permisos?.aprueba || yo.permisos?.transfiere ? rpc<Sociedad[]>('cuentas_para_pagar') : []])
      if (n !== pedido.current) return true // llegó una respuesta más nueva
      setPagos(p); setCuentas(c); setNovedades(v); setSociedades(s); setError(''); setVueltas(x => x + 1); setCargando(false); return true
    } catch (e: any) { if (n === pedido.current) { setError(e.message); setCargando(false) } return false }
  }, [yo.rol, yo.permisos?.aprueba, yo.permisos?.transfiere, admin, verYo])
  // Se actualiza sola: cada 15 segundos, y apenas se vuelve a la app. El iPhone avisa que volviste de maneras distintas según el caso.
  useEffect(() => {
    refrescar(); let ultimo = Date.now(), oculta = 0, otra = 0
    const f = () => { if (document.visibilityState === 'visible') { ultimo = Date.now(); return refrescar() } return Promise.resolve(true) }
    const volver = async () => {
      if (document.visibilityState !== 'visible') { oculta ||= Date.now(); return }
      const fuera = oculta ? Date.now() - oculta : 0; oculta = 0; if (Date.now() - ultimo < 300) { clearTimeout(otra); otra = window.setTimeout(f, 300); return } // varios avisos juntos: alcanza con uno
      if (!await f()) { clearTimeout(otra); otra = window.setTimeout(f, 2500) } // al despertar, la conexión puede tardar un instante
      if (fuera > 60000 && enListado() && await hayVersionNueva() && enListado()) location.reload()
    }
    const t = setInterval(f, 15000), E: [EventTarget, string][] = [[document, 'visibilitychange'], [window, 'pageshow'], [window, 'focus'], [window, 'online']]
    E.forEach(([o, e]) => o.addEventListener(e, volver)); return () => { clearInterval(t); clearTimeout(otra); E.forEach(([o, e]) => o.removeEventListener(e, volver)) }
  }, [refrescar])
  useEffect(() => { const f = () => { setRuta(partes()); scrollTo(0, 0) }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, [])
  const ir = useCallback((r: string) => { location.hash = '/' + r }, []), avisar = useCallback((t: string) => { setAviso(t); clearTimeout(reloj.current); reloj.current = window.setTimeout(() => setAviso(''), 2800) }, [])
  const ponerFiltros = useCallback((f: Partial<Filtros>) => setFiltros(a => { const n = { ...a, ...f }; if (n.periodo === 'rango' && !n.desde && f.periodo) { n.desde = hoy().slice(0, 8) + '01'; n.hasta = hoy() } return n }), [])
  const k = yo.permisos, MIO: [string, string, string, number, boolean][] = !k ? [] : ([[k.aprueba, 'aprobar', ICONO.ok, 'Por aprobar', pagos.filter(p => p.falta_visto).length], [k.transfiere, 'transferir', ICONO.manda, 'Transferir', pagos.filter(p => !p.falta_visto && meToca(p, yo)).length], [k.transfiere, 'hechas', ICONO.doc, 'Hechas', 0], [k.sigue, 'operaciones', ICONO.lista, 'Pagos', 0], [k.saldos, 'saldos', ICONO.saldo, 'Saldos', 0]] as const).filter(x => x[0]).map(x => [x[1], x[2], x[3], x[4], false])
  const inicio = k ? MIO[0]?.[0] ?? 'nada' : 'operaciones', sec = ruta[0] ?? inicio, sinLeer = novedades.filter(n => !n.leida).length
  const ctx = useMemo<Ctx>(() => ({ yo, pagos, cuentas, novedades, sociedades, ruta, ir, cargando, filtros, ponerFiltros, pestana, ponerPestana: setPestana, asc, ponerAsc: setAsc, avisar, refrescar }), [yo, pagos, cuentas, novedades, sociedades, ruta, ir, cargando, filtros, ponerFiltros, pestana, asc, avisar, refrescar])
  const menu: [string, string, string, number, boolean][] = k ? MIO.map(x => [x[0], x[1], x[2], x[3], sec === x[0]]) : admin ? [['operaciones', ICONO.lista, 'Pagos', 0, sec === 'operaciones'], ['pendientes', ICONO.doc, 'Pendientes', cuantosPendientes(pagos, yo), sec === 'pendientes'], ['cta', ICONO.saldo, 'Cta. corriente', 0, sec === 'cta'], ['cuentas', ICONO.gente, 'Usuarios', 0, sec === 'cuentas']]
    : [['operaciones', ICONO.lista, 'Operaciones', pagos.filter(p => meToca(p, yo)).length, sec === 'operaciones'], ['nuevo', ICONO.subir, 'Nuevo pago', 0, sec === 'nuevo'], ...(yo.puede_abrir ? [['clientes', ICONO.gente, 'Mis clientes', 0, sec === 'clientes' || sec === 'cuentas'] as [string, string, string, number, boolean]] : [])]
  const [girando, setGirando] = useState(false), actualizar = async () => {
    if (girando) return; setGirando(true); document.dispatchEvent(new Event('actualizar'))
    const [ok, nueva] = await Promise.all([refrescar(), hayVersionNueva(), new Promise(r => setTimeout(r, 500))])
    if (nueva && enListado()) return location.reload()
    setGirando(false); avisar(!ok ? 'No se pudo actualizar. Revisá tu conexión.' : nueva ? 'Datos al día. Hay una versión nueva: tocá Actualizar desde el listado.' : 'Todo al día')
  }
  const sinDatos = !!error && !vueltas && !ruta[1] && ['operaciones', ...L_].includes(sec)
  const abrir = (r: string) => { setFiltros(SIN); setPestana('todas'); ir(r) }, n = admin && !yo.equipo?.admin ? 'Administrador' : yo.nombre, cuenta = useRef<HTMLDetailsElement>(null)
  useEffect(() => { const f = (e: MouseEvent) => { if (cuenta.current?.open && !cuenta.current.contains(e.target as Node)) cuenta.current.open = false }; document.addEventListener('click', f); return () => document.removeEventListener('click', f) }, [])
  const pantalla = sec === 'clave' ? <CambiarClave yo={yo} alTerminar={() => { avisar('Contraseña guardada'); ir(inicio); verYo() }} alSalir={() => ir(inicio)} />
    : sec === 'novedades' ? <Novedades /> : sec === 'operaciones' && ruta[1] ? <Ficha key={ruta[1]} id={ruta[1]} vueltas={vueltas} />
    : k ? (L_.includes(sec) && MIO.some(x => x[0] === sec) ? <Listado key={sec} cual={sec} /> : sec === 'saldos' && k.saldos ? <Saldos /> : sec === 'operaciones' && k.sigue ? <Operaciones /> : <div className="aviso"><h3>Todavía no tenés permisos</h3><p>{yo.equipo?.admin} tiene que marcar qué podés hacer.</p></div>)
    : sec === 'nuevo' && !admin ? <NuevoPago key={ruta[1] ?? ''} corrige={ruta[1]} /> : sec === 'pendientes' && admin ? <Pendientes /> : sec === 'clientes' && yo.puede_abrir ? <MisClientes /> : sec === 'cta' && admin ? <CuentaCorriente key={ruta[1] ?? ''} id={ruta[1]} /> : sec === 'cuentas' && (admin || yo.puede_abrir) ? <Cuentas id={ruta[1]} /> : <Operaciones />
  return <Contexto.Provider value={ctx}><header><div className="wrap"><Marca />
    <div id="menu" role="navigation" aria-label="Secciones">{menu.map(([r, d, t, q, on]) => <button key={r} className={r === 'nuevo' ? 'mas' : ''} aria-pressed={on} onClick={() => abrir(r)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>{t}{q > 0 && <b>{q}</b>}</button>)}</div>
    <div id="who"><button className={'bell act2' + (girando ? ' gira' : '')} aria-label="Actualizar" aria-busy={girando} onClick={actualizar}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11.500A8 8 0 1 0 18.300 17M20.500 5.500v6h-6" /></svg></button><button className="bell" aria-pressed={sec === 'novedades'} aria-label={'Novedades' + (sinLeer ? `, ${sinLeer} sin leer` : '')} onClick={() => ir('novedades')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 17V11a6 6 0 0 1 12 0v6l1.500 2h-15zM10 21.500h4" /></svg>{sinLeer > 0 && <b>{sinLeer}</b>}</button>
      <details ref={cuenta}><summary aria-label={'Tu cuenta: ' + n}><span className="nm">{n}</span><i>{n.split(' ').slice(0, 2).map(x => x[0]).join('').toUpperCase()}</i></summary><div className="pop"><div><strong style={{ fontWeight: 600 }}>{n}</strong>{yo.de && <><br /><span className="s">Cliente de {yo.de}</span></>}</div><button onClick={() => { cuenta.current!.open = false; ir('clave') }}>Cambiar contraseña</button><button onClick={salir}>Salir</button></div></details></div>
  </div></header><main className="wrap">{error && !(sinDatos) && <div className="alert" role="alert" style={{ marginTop: 14 }}><span>{error} Los datos pueden no estar actualizados.</span></div>}{sinDatos ? <div className="aviso" role="alert"><h2>No pudimos cargar los pagos</h2><p>{error} Tus pagos no cambiaron.</p><button className="go" onClick={() => { setCargando(true); setError(''); refrescar() }}>Reintentar</button></div> : pantalla}</main><div id="live" role="status" aria-live="polite" className={aviso ? 'on' : ''}>{aviso}</div></Contexto.Provider>
}

function Ficha({ id, vueltas }: { id: string; vueltas: number }) {
  const { yo } = useApp(), [p, setP] = useState<Detalle | null>(null), [error, setError] = useState('')
  const cargar = useCallback(async () => { try { setP(await rpc<Detalle>('ver_pago', { p_id: id })); setError('') } catch (e: any) { setError(e.message); setP(null) } }, [id])
  useEffect(() => { cargar() }, [cargar, vueltas])
  const espera = !!p && (p.leyendo || p.interno?.swift_estado === 'leyendo' || p.interno?.carta_propia?.estado === 'leyendo'), { refrescar } = useApp()
  useEffect(() => { if (!espera) return; const t = setInterval(refrescar, 3000); return () => clearInterval(t) }, [espera, refrescar])
  if (error) return <><Volver a="operaciones" /><Mal>{error}</Mal></>
  if (!p) return <p className="s" style={{ padding: '40px 0' }}>Cargando…</p>
  return yo.rol === 'equipo' ? <FichaEquipo p={p} /> : yo.rol === 'admin' ? <FichaAdmin p={p} recargar={cargar} /> : <FichaCliente p={p} />
}
