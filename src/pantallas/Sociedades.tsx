import { useState } from 'react'
import { rpc } from '../lib/api'
import type { Sociedad } from '../lib/tipos'
import { Mal, useAccion, useApp } from '../ui'

export function Sociedades() {
  const { sociedades } = useApp(), [nueva, setNueva] = useState(false)
  return <details className="card"><summary>Tus sociedades y cuentas</summary><div className="stackv">{sociedades.map(s => <Fila key={s.id} s={s} />)}{nueva ? <Fila listo={() => setNueva(false)} /> : <div><button className="sm" onClick={() => setNueva(true)}>Agregar sociedad</button></div>}<p className="s">Los cambios no modifican las cartas que ya subiste.</p></div></details>
}
function Fila({ s, listo }: { s?: Sociedad; listo?: () => void }) {
  const [n, setN] = useState(s?.nombre ?? ''), [c, setC] = useState(s?.cuenta ?? ''), { ocupado, error, hacer } = useAccion(), id = s?.id ?? 'nueva', cambio = !s || n !== s.nombre || c !== s.cuenta
  const guardar = (activa: boolean) => hacer(() => rpc('guardar_sociedad', { p_id: s?.id ?? null, p_nombre: n, p_cuenta: c, p_activa: activa }), 'Sociedad guardada').then(ok => ok && listo?.())
  return <div className="stackv" style={{ gap: 8 }}><div className="fields"><div><label htmlFor={'sn_' + id}>Sociedad</label><input id={'sn_' + id} value={n} onChange={e => setN(e.target.value)} /></div><div><label htmlFor={'sc_' + id}>Cuenta, como querés que figure</label><input id={'sc_' + id} placeholder="Checking - *00" value={c} onChange={e => setC(e.target.value)} /></div></div>
    <div className="row">{cambio && <button className="sm go" disabled={ocupado} onClick={() => guardar(s?.activa ?? true)}>Guardar</button>}{s && <button className="sm" disabled={ocupado} onClick={() => guardar(!s.activa)}>{s.activa ? 'Dejar de usar' : 'Volver a usar'}</button>}{s && !s.activa && <span className="tag">Sin usar</span>}</div><Mal>{error}</Mal></div>
}
