import { rpc } from '../lib/api'
import { fmt, momento } from '../lib/formato'
import { useAccion, useApp } from '../ui'

export function Novedades() {
  const { novedades: l, ir } = useApp(), { hacer } = useAccion(), q = l.filter(n => !n.leida).length
  return <div className="one nw"><div className="head"><h2>Novedades</h2>{q > 0 && <button className="sm" onClick={() => hacer(() => rpc('leer_novedades'))}>Marcar todas como leídas</button>}</div>{l.length ? <><p style={{ marginBottom: 14 }}>{q ? `Tenés ${q} sin leer.` : 'Leíste todo.'}</p><div className="card nl">{l.map(n => <button key={n.id} className={n.leida ? '' : 'un'} onClick={() => { hacer(() => rpc('leer_novedades', { p_id: n.id })); if (n.abre) ir('operaciones/' + n.pago_id) }}><i aria-hidden="true" /><span><strong>{n.titulo}</strong>{n.detalle && <span>{n.detalle}</span>}<small>{[n.codigo, n.beneficiario].filter(Boolean).join(', ')}, {fmt(n.monto, n.moneda).replace(' ', '\u00a0')}</small></span><time>{momento(n.en)}{!n.leida && <span className="vh">, sin leer</span>}</time></button>)}</div></> : <p>Todavía no hay novedades. Acá te vas a enterar de cada cambio en tus pagos.</p>}</div>
}
