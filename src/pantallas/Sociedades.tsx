import { useState } from 'react'
import { rpc } from '../lib/api'
import type { Sociedad } from '../lib/tipos'
import { Mal, useAccion, useApp } from '../ui'

/** dentro: se muestra en una operación. listo recibe la cuenta recién agregada. */
export function Sociedades({ dentro, abierto, listo }: { dentro?: boolean; abierto?: boolean; listo?: (id: string) => void }) {
  const { sociedades } = useApp(), [nueva, setNueva] = useState(!!abierto)
  return <details className={dentro ? undefined : 'card'} open={abierto || undefined}><summary>{dentro ? 'Agregar o cambiar cuentas' : 'Tus sociedades y cuentas'}</summary><div className="stackv">{sociedades.map(s => <Fila key={s.id} s={s} />)}{nueva ? <Fila listo={id => { setNueva(false); listo?.(id) }} /> : <div><button className="sm" onClick={() => setNueva(true)}>Agregar cuenta</button></div>}<p className="s">Con el banco y los últimos 4 números se distinguen cuando se elige de cuál sale un pago.</p></div></details>
}
function Fila({ s, listo }: { s?: Sociedad; listo?: (id: string) => void }) {
  const [n, setN] = useState(s?.nombre ?? ''), [c, setC] = useState(s?.cuenta ?? ''), { ocupado, error, hacer } = useAccion(), id = s?.id ?? 'nueva', cambio = !s || n !== s.nombre || c !== s.cuenta
  const guardar = async (activa: boolean) => { let r = ''; if (await hacer(async () => { r = await rpc<string>('guardar_sociedad', { p_id: s?.id ?? null, p_nombre: n, p_cuenta: c, p_activa: activa }) }, 'Cuenta guardada')) listo?.(r) }
  return <div className="stackv" style={{ gap: 8 }}><div className="fields"><div><label htmlFor={'sn_' + id}>Sociedad</label><input id={'sn_' + id} value={n} onChange={e => setN(e.target.value)} /></div><div><label htmlFor={'sc_' + id}>Banco y últimos 4 números</label><input id={'sc_' + id} placeholder="Banco *0000" value={c} onChange={e => setC(e.target.value)} /></div></div>
    <div className="row">{cambio && <button className="sm go" disabled={ocupado} onClick={() => guardar(s?.activa ?? true)}>Guardar</button>}{s && <button className="sm" disabled={ocupado} onClick={() => guardar(!s.activa)}>{s.activa ? 'Dejar de usar' : 'Volver a usar'}</button>}{s && !s.activa && <span className="tag">Sin usar</span>}</div><Mal>{error}</Mal></div>
}
