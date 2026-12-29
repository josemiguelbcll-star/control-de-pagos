import { cuantosPendientes, diasDesde, filtrar, hayFiltros, PENDIENTES, porConfirmar } from '../lib/estados'
import { fmt, momento, totales } from '../lib/formato'
import type { Pago } from '../lib/tipos'
import { BarraFiltros, Pestanas, useApp } from '../ui'
import { Carta, Swift } from './Documentos'
import { DarOk } from './Equipo'
import { Sociedades } from './Sociedades'

const DEMORA = 3
export function Pendientes() {
  const { yo, pagos, filtros, pestana, ir } = useApp(), F = filtrar(pagos.filter(p => !p.eliminado), filtros, 'admin'), n = cuantosPendientes(F, yo)
  const G = PENDIENTES.map(g => ({ ...g, l: F.filter(p => g.es(p, yo)).sort((a, b) => diasDesde(g.desde(b)) - diasDesde(g.desde(a)) || a.num - b.num) })), sel = G.some(g => g.id === pestana) ? pestana : 'todas', tarde = G.filter(g => !['aprobar', 'fondos'].includes(g.id)).flatMap(g => g.l.filter(p => diasDesde(g.desde(p)) >= DEMORA)).length, espera = F.filter(p => p.estado === 'observada' || porConfirmar(p))
  const Fila = ({ p, g }: { p: Pago; g?: (typeof G)[0] }) => { const z = g ? diasDesde(g.desde(p)) : 0; return <div className="pn"><div className="big3"><span className="row" style={{ gap: '6px 10px' }}>{g && <span className={'tag ' + (z >= DEMORA ? 'h0' : '')}>{z ? `Hace ${z} ${z === 1 ? 'día' : 'días'}` : 'Desde hoy'}</span>}<span className="s">{p.codigo}, {p.cliente}{p.final && `, de ${p.final}`}</span></span><strong>{p.beneficiario || (p.leyendo ? 'Leyendo documento…' : 'Sin beneficiario')}</strong><span className="pa">{fmt(p.monto, p.moneda)}</span></div>
    <div className="pb">{!g ? <><p className="s">{porConfirmar(p) ? `Tiene que confirmar la carta. Se la subiste el ${momento(p.carta_en!)}.` : 'Se lo devolviste para que lo corrija.'}</p><button onClick={() => ir('operaciones/' + p.id)}>Ver el pago</button></> : ['aprobar', 'problema', 'visto'].includes(g.id) ? <button className="go full" onClick={() => ir('operaciones/' + p.id)}>Revisar</button> : <>{g.id === 'carta' || g.id === 'obs' ? <Carta p={p} /> : <Swift p={p} />}{g.id !== 'incidente' && <button className="lk" onClick={() => ir('operaciones/' + p.id)}>Ver el pago</button>}</>}</div></div> }
  return <><div className="head"><h2>Pendientes</h2></div><p className="pt">{n ? `Te ${n === 1 ? 'falta 1 cosa' : `faltan ${n} cosas`}${tarde ? `. ${tarde === 1 ? 'Hay 1 carta o pago' : `Hay ${tarde} cartas o pagos`} con ${DEMORA} días o más de espera` : ''}.` : hayFiltros(filtros) ? 'No te falta nada con estos filtros.' : 'Estás al día: no te falta nada.'}</p>
    <BarraFiltros /><Pestanas lista={[['todas', 'Todo', n], ...G.filter(g => !['incidente', 'obs', 'problema', 'fondos', 'visto'].includes(g.id) || g.l.length).map(g => [g.id, g.nombre, g.l.length] as [string, string, number])]} />
    <div className="stackv">{G.filter(g => g.l.length && (sel === 'todas' || sel === g.id)).map(g => <section className="card" key={g.id}><div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}><h3>{g.nombre} ({g.l.length})</h3><span className="s">{totales(g.l).map(([m, x]) => fmt(x, m)).join(' y ')}</span></div><p className="s">{g.ayuda}</p>{g.id === 'fondos' ? <DarOk pagos={g.l} /> : g.l.map(p => <Fila key={p.id} p={p} g={g} />)}</section>)}
      {espera.length > 0 && sel === 'todas' && <section className="card"><h3>Esperando al cliente ({espera.length})</h3><p className="s">No dependen de vos: te avisamos cuando responda.</p>{espera.map(p => <Fila key={p.id} p={p} />)}</section>}<Sociedades /></div></>
}
