import { useState } from 'react'
import { rpc } from '../lib/api'
import { excel, type Exportado, pdfListado } from '../lib/descargas'
import { etapas, filtrar, hayFiltros, ordenar, paraPagar, porConfirmar, SIN, textoPeriodo } from '../lib/estados'
import { fecha, fmt, resumen } from '../lib/formato'
import type { Pago } from '../lib/tipos'
import { BarraFiltros, Hero, Mal, Pestanas, Tabla, Tag, useAccion, useApp } from '../ui'

const APROBADOS = ['aprobada', 'carta', 'incidente', 'cerrada']
export function Operaciones() {
  const { yo, pagos, filtros, pestana, asc, ir, cuentas, cargando, ponerFiltros, ponerPestana } = useApp(), admin = yo.rol === 'admin', [bajar, setBajar] = useState(false)
  const vivos = pagos.filter(p => !p.eliminado), F = filtrar(vivos, filtros, yo.rol), borrados = admin ? filtrar(pagos.filter(p => p.eliminado), filtros, yo.rol) : []
  const E = etapas(yo.rol, cuentas.length > 0 || vivos.some(p => p.estado === 'por_enviar' || p.estado === 'corregir')), e = E.find(x => x.id === pestana)
  const lista = ordenar(pestana === 'eliminadas' ? borrados : e ? F.filter(e.es) : F, filtros.por, yo.rol, asc), abrir = (p: Pago) => ir('operaciones/' + p.id)
  const T: [string, string, number][] = [['todas', 'Todas', F.length], ...E.map(x => [x.id, x.nombre, F.filter(x.es).length] as [string, string, number]), ...(admin ? [['eliminadas', 'Eliminadas', borrados.length] as [string, string, number]] : [])]
  const vacio = <p className="s">{cargando ? 'Cargando…' : hayFiltros(filtros) ? 'No hay operaciones con estos filtros. Probá con otra fecha, cliente, beneficiario o estado.' : pestana === 'todas' ? (admin ? 'Todavía no llegó ningún pago.' : 'Todavía no cargaste ningún pago.') : 'No hay operaciones en este estado.'}</p>

  if (yo.rol === 'final') return <><div className="head"><h2>Mis operaciones</h2><button className="go" onClick={() => ir('nuevo')}>Nuevo pago</button></div><Pestanas lista={T} />
    <div className="board one1"><div className="ops">{ordenar(lista, 'inicio', yo.rol, false).map(p => <button className="op" key={p.id} onClick={() => abrir(p)}><span><strong>{p.beneficiario || (p.leyendo ? 'Leyendo documento…' : 'Sin beneficiario')}</strong><small>{[p.codigo, p.ref, fecha(p.cargado)].filter(Boolean).join(', ')}</small></span><strong>{fmt(p.monto, p.moneda)}</strong><Tag p={p} rol={yo.rol} /></button>)}</div></div>{!lista.length && vacio}</>

  const curso = F.filter(p => ['en_revision', 'aprobada', 'carta', 'incidente'].includes(p.estado)), ok = F.filter(p => APROBADOS.includes(p.estado)), conf = admin ? [] : vivos.filter(porConfirmar)
  return <>
    <Hero titulo={admin ? 'Pagos' : 'Mis operaciones'} pagos={F} etapas={admin ? E.slice(0, 5) : E.filter(x => x.id !== 'rechazado' || F.some(p => p.estado === 'rechazada'))} lista={admin ? curso : ok}
      rotulo={admin ? `En curso, ${curso.length} ${curso.length === 1 ? 'operación' : 'operaciones'}` : ok.length ? `Total aprobado en ${ok.length} ${ok.length === 1 ? 'pago' : 'pagos'}` : 'Total aprobado'}
      boton={admin ? <button aria-expanded={bajar} onClick={() => setBajar(!bajar)}>Descargar</button> : <button onClick={() => ir('nuevo')}>Nuevo pago</button>} />
    {conf.length > 0 && <div className="alert ask"><span><strong>{conf.length === 1 ? `Confirmá la carta de ${conf[0].codigo}` : `Tenés ${conf.length} cartas por confirmar`}</strong>{conf.length === 1 ? `${fmt(conf[0].monto, conf[0].moneda)} a ${conf[0].beneficiario.replace(/\.$/, '')}. ` : ''}El pago se hace cuando la confirmes.</span><button className="go" onClick={() => (conf.length === 1 ? abrir(conf[0]) : (ponerFiltros(SIN), ponerPestana('confirmar')))}>Revisar</button></div>}
    <BarraFiltros />{admin && bajar && <Descargar lista={F.filter(p => APROBADOS.includes(p.estado))} />}<Pestanas lista={T} />{lista.length ? <Tabla lista={lista} abrir={abrir} /> : vacio}
  </>
}

function Descargar({ lista }: { lista: Pago[] }) {
  const { filtros: f, cuentas } = useApp(), [solo, setSolo] = useState(false), [t, setT] = useState(''), { ocupado, error, hacer } = useAccion(), l = solo ? lista.filter(paraPagar) : lista
  const quien = (cuentas.find(c => c.id === f.cliente)?.nombre ?? 'Todos los clientes') + (f.beneficiario ? ', beneficiario ' + f.beneficiario : ''), titulo = `${quien}. ${textoPeriodo(f)}`, nombre = `Transferencias ${quien} ${textoPeriodo(f)}`
  const ir = (k: 'xlsx' | 'pdf') => { setT('Preparando el archivo…'); hacer(async () => { const d = await rpc<Exportado[]>('exportar_pagos', { p_ids: l.map(p => p.id) }); await (k === 'xlsx' ? excel(d, nombre) : pdfListado(d, titulo, nombre)); setT(`Archivo listo: ${d.length} ${d.length === 1 ? 'operación' : 'operaciones'}.`) }).then(o => o || setT('')) }
  return <section className="card stackv" style={{ marginBottom: 16 }}><h3>Descargar datos de transferencia</h3><p>{titulo}. Solo entran las operaciones aprobadas.</p><div style={{ maxWidth: 420 }}><label htmlFor="x_s">Qué incluir</label><select id="x_s" value={solo ? '1' : ''} onChange={e => setSolo(!!e.target.value)}><option value="">Todas las aprobadas</option><option value="1">Solo las confirmadas, para pagar</option></select></div><p>{l.length ? resumen(l) : 'No hay operaciones aprobadas con estos filtros.'}</p><div className="row"><button className="go" disabled={ocupado || !l.length} onClick={() => ir('xlsx')}>Descargar Excel</button><button className="go" disabled={ocupado || !l.length} onClick={() => ir('pdf')}>Descargar PDF</button></div><p className="s" role="status">{t}</p><Mal>{error}</Mal></section>
}
