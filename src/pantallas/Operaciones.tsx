import { useState } from 'react'
import { rpc } from '../lib/api'
import { excel, excelListado, type Exportado, pdfListado } from '../lib/descargas'
import { conEquipo, etapas, etapasEquipo, filtrar, hayFiltros, lista as lista_, meToca, ordenar, paraPagar, SIN, textoPeriodo } from '../lib/estados'
import { resumen } from '../lib/formato'
import type { Pago } from '../lib/tipos'
import { BarraFiltros, Esqueleto, Hero, Mal, Recorrido, Tabla, Tarjeta, useAccion, useAncho, useApp } from '../ui'

const APROBADOS = ['aprobada', 'carta', 'incidente', 'cerrada']
const FUERA = ['rechazado', 'rechazadas', 'devueltas']
export function Operaciones() {
  const { yo, pagos, filtros, pestana, asc, ponerAsc, ir, cargando, ponerFiltros, ponerPestana, avisar } = useApp(), admin = yo.rol === 'admin', [bajar, setBajar] = useState(false), [tope, setTope] = useState(60), ancho = useAncho('(min-width:761px)')
  const vivos = pagos.filter(p => !p.eliminado), F = filtrar(vivos, filtros, yo.rol), borrados = admin ? filtrar(pagos.filter(p => p.eliminado), filtros, yo.rol) : []
  const equipo = yo.rol === 'equipo', E = equipo || (admin && conEquipo(yo)) ? etapasEquipo(yo) : etapas(yo.rol, vivos.some(p => p.estado === 'por_enviar' || p.estado === 'corregir')), e = E.find(x => x.id === pestana)
  const lista = ordenar(pestana === 'eliminadas' ? borrados : e ? F.filter(e.es) : F, filtros.por, yo.rol, asc), abrir = (p: Pago) => ir('operaciones/' + p.id), primero = lista.find(p => !p.eliminado && meToca(p, yo))
  const otras: [string, string, number][] = [...E.filter(x => FUERA.includes(x.id)).map(x => [x.id, x.nombre, F.filter(x.es).length] as [string, string, number]), ...(admin ? [['eliminadas', 'Eliminadas', borrados.length] as [string, string, number]] : [])]
  const filtrado = hayFiltros(filtros) || !!e || pestana === 'eliminadas', verTodos = () => { ponerFiltros(SIN); ponerPestana('todas') }, nuevo = <button className="go" onClick={() => ir('nuevo')}>Nuevo pago</button>
  const descargar = () => excelListado(lista, yo.rol, 'Pagos').then(() => avisar('Excel descargado'), () => avisar('No se pudo descargar. Probá de nuevo.'))
  if (cargando && !pagos.length) return <><Hero titulo={yo.rol === 'admin' || yo.rol === 'equipo' ? 'Pagos' : 'Mis operaciones'} pagos={[]} /><Esqueleto /></>
  return <><Hero titulo={admin || equipo ? 'Pagos' : 'Mis operaciones'} pagos={F} boton={!admin && !equipo && nuevo} />
    {!pagos.length && equipo ? <div className="aviso"><h3>Todavía no hay pagos</h3><p>Cuando un cliente cargue uno, lo vas a ver acá con cada paso.</p></div> : !pagos.length ? <div className="aviso"><h3>{admin ? 'Todavía no llegó ningún pago' : 'Todavía no cargaste ningún pago'}</h3><p>{admin ? 'Cuando un cliente cargue uno, lo vas a ver acá con su próximo paso.' : 'Subí la proforma, escribí el monto y seguí acá cada paso, hasta el SWIFT.'}</p>{admin ? <button className="go" onClick={() => ir('cuentas')}>Ver mis clientes</button> : <button className="go" onClick={() => ir('nuevo')}>Cargar el primer pago</button>}</div> : <>
      <Recorrido pagos={F} etapas={E.filter(x => !FUERA.includes(x.id))} otras={otras} />
      <BarraFiltros buscar={admin ? <button className="sec" aria-expanded={bajar} onClick={() => setBajar(!bajar)}>Descargar</button> : !equipo && <button className="sec" disabled={!lista.length} onClick={descargar}>Excel</button>} />
      {admin && bajar && <Descargar lista={F.filter(p => APROBADOS.includes(p.estado))} />}
      {!lista.length ? <div className="aviso"><h3>Ningún pago coincide</h3><p>Probá con otro nombre, otro paso o más fechas.</p><button className="go" onClick={verTodos}>Ver todos</button></div> : <>
        <div className="cuantos"><span role="status">{resumen(lista)}</span>{filtrado ? <button className="lk" onClick={verTodos}>Ver todos</button> : <button className="lk" onClick={() => ponerAsc(!asc)}>{asc ? 'Primero los viejos' : 'Primero los nuevos'}</button>}</div>
        {ancho && yo.rol !== 'final' ? <Tabla lista={lista} abrir={abrir} /> : <><ul className="pagos">{lista.slice(0, tope).map(p => <Tarjeta key={p.id} p={p} principal={p === primero} abrir={abrir} />)}</ul>{lista.length > tope && <p style={{ marginTop: 12 }}><button className="full" onClick={() => setTope(tope + 60)}>Mostrar más ({lista.length - tope})</button></p>}</>}</>}</>}
  </>
}

function Descargar({ lista }: { lista: Pago[] }) {
  const { filtros: f, cuentas } = useApp(), [solo, setSolo] = useState(false), [t, setT] = useState(''), { ocupado, error, hacer } = useAccion(), l = solo ? lista.filter(p => paraPagar(p) && lista_(p)) : lista
  const quien = (cuentas.find(c => c.id === f.cliente)?.nombre ?? 'Todos los clientes') + (f.beneficiario ? ', beneficiario ' + f.beneficiario : '') + (f.q.trim() ? `, búsqueda ${f.q.trim()}` : ''), titulo = `${quien}. ${textoPeriodo(f)}`, nombre = `Transferencias ${quien} ${textoPeriodo(f)}`
  const ir = (k: 'xlsx' | 'pdf') => { setT('Preparando el archivo…'); hacer(async () => { const d = await rpc<Exportado[]>('exportar_pagos', { p_ids: l.map(p => p.id) }); await (k === 'xlsx' ? excel(d, nombre) : pdfListado(d, titulo, nombre)); setT(`Archivo listo: ${d.length} ${d.length === 1 ? 'operación' : 'operaciones'}.`) }).then(o => o || setT('')) }
  return <section className="card stackv" style={{ marginBottom: 16 }}><h3>Descargar datos de transferencia</h3><p>{titulo}. Solo entran las operaciones aprobadas.</p><div style={{ maxWidth: 420 }}><label htmlFor="x_s">Qué incluir</label><select id="x_s" value={solo ? '1' : ''} onChange={e => setSolo(!!e.target.value)}><option value="">Todas las aprobadas</option><option value="1">Solo las confirmadas, para pagar</option></select></div><p>{l.length ? resumen(l) : 'No hay operaciones aprobadas con estos filtros.'}</p><div className="row"><button className="go" disabled={ocupado || !l.length} onClick={() => ir('xlsx')}>Descargar Excel</button><button className="go" disabled={ocupado || !l.length} onClick={() => ir('pdf')}>Descargar PDF</button></div><p className="s" role="status">{t}</p><Mal>{error}</Mal></section>
}
