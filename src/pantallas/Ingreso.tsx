import { type FormEvent, useEffect, useState } from 'react'
import { Falla, sb, servidor } from '../lib/api'
import type { Yo } from '../lib/tipos'

const mal = (e: unknown) => (e instanceof Falla ? e.message : 'Algo falló. Probá de nuevo.')
export function Clave({ id, rotulo, valor, poner, auto }: { id: string; rotulo: string; valor: string; poner: (v: string) => void; auto: string }) {
  const [ver, setVer] = useState(false)
  return <div><label htmlFor={id}>{rotulo}</label><div className="peek"><input id={id} type={ver ? 'text' : 'password'} autoComplete={auto} autoCapitalize="off" spellCheck={false} value={valor} onChange={e => poner(e.target.value)} /><button type="button" aria-label={`${ver ? 'Ocultar' : 'Mostrar'} ${rotulo.toLowerCase()}`} onClick={() => setVer(!ver)}>{ver ? 'Ocultar' : 'Ver'}</button></div></div>
}
type Sesion = { access_token: string; refresh_token: string }

export function Ingreso({ alEntrar }: { alEntrar: () => void }) {
  const [u, setU] = useState(''), [c, setC] = useState(''), [e, setE] = useState(''), [o, setO] = useState(false)
  const entrar = async (ev: FormEvent) => {
    ev.preventDefault(); if (!u.trim() || !c) return setE('Escribí tu usuario y tu contraseña.'); setO(true); setE('')
    try { const s = await servidor<Sesion>('ingreso', { usuario: u, clave: c }); const { error } = await sb.auth.setSession(s); if (error) throw error; alEntrar() } catch (x) { setE(mal(x)); setC('') } setO(false)
  }
  return <div className="one"><div className="head"><h2>Ingresá</h2></div><form className="card stackv" onSubmit={entrar}><div><label htmlFor="l_u">Usuario</label><input id="l_u" autoComplete="username" autoCapitalize="off" spellCheck={false} value={u} onChange={x => setU(x.target.value)} /></div><Clave id="l_c" rotulo="Contraseña" valor={c} poner={setC} auto="current-password" /><p className="bad" role="alert">{e}</p><button className="go full" disabled={o}>{o ? 'Ingresando…' : 'Ingresar'}</button><p className="s">Si olvidaste tu contraseña, pedile una nueva a quien te dio el acceso.</p></form></div>
}

export function CambiarClave({ yo, alTerminar, alSalir }: { yo: Yo; alTerminar: () => void; alSalir: () => void }) {
  const [a, setA] = useState(''), [n, setN] = useState(''), [r, setR] = useState(''), [e, setE] = useState(''), [o, setO] = useState(false)
  const guardar = async (ev: FormEvent) => {
    ev.preventDefault(); if (n !== r) return setE('Las contraseñas no coinciden.'); setO(true); setE('')
    try { const s = await servidor<Sesion>('mi_clave', { actual: a, nueva: n }); const { error } = await sb.auth.setSession(s); if (error) throw error; alTerminar() } catch (x) { setE(mal(x)) } setO(false)
  }
  return <div className="one"><div className="head"><h2>{yo.debe_cambiar ? 'Elegí tu contraseña' : 'Cambiar contraseña'}</h2></div><form className="card stackv" onSubmit={guardar}><p>{yo.debe_cambiar ? 'La que recibiste es temporal. Elegí una nueva para seguir.' : 'Usuario: ' + yo.usuario}</p>
    {!yo.debe_cambiar && <Clave id="c_a" rotulo="Contraseña actual" valor={a} poner={setA} auto="current-password" />}<Clave id="c_n" rotulo="Contraseña nueva" valor={n} poner={setN} auto="new-password" /><Clave id="c_r" rotulo="Repetí la contraseña nueva" valor={r} poner={setR} auto="new-password" />
    <p className="s">Al menos 10 caracteres.</p><p className="bad" role="alert">{e}</p><button className="go full" disabled={o}>Guardar contraseña</button><button type="button" className="full" onClick={alSalir}>{yo.debe_cambiar ? 'Salir' : 'Cancelar'}</button></form></div>
}

/** Segundo factor del administrador: la primera vez lo configura, después pide el código. */
export function SegundoFactor({ alEntrar, alSalir }: { alEntrar: () => void; alSalir: () => void }) {
  const [f, setF] = useState<{ id: string; qr?: string; secreto?: string } | null>(null), [c, setC] = useState(''), [e, setE] = useState(''), [o, setO] = useState(false)
  useEffect(() => { let v = true; (async () => {
    const { data, error } = await sb.auth.getUser(); if (error) throw error
    const l = data.user.factors ?? [], ok = l.find(x => x.status === 'verified' && x.factor_type === 'totp'); if (ok) return v && setF({ id: ok.id })
    for (const x of l) if (x.status !== 'verified') await sb.auth.mfa.unenroll({ factorId: x.id })
    const n = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Control de pagos ' + Date.now(), issuer: 'Control de pagos' }); if (n.error) throw n.error
    if (v) setF({ id: n.data.id, qr: n.data.totp.qr_code, secreto: n.data.totp.secret })
  })().catch(x => { console.error(x); if (v) setE('No se pudo preparar la verificación. Salí y volvé a ingresar.') }); return () => { v = false } }, [])
  const verificar = async (ev: FormEvent) => { ev.preventDefault(); if (!f) return; setO(true); setE(''); const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: f.id, code: c.replace(/\D/g, '') }); setO(false); if (error) { setC(''); return setE('El código no es correcto o ya venció. Probá con el que muestra ahora la app.') } alEntrar() }
  return <div className="one"><div className="head"><h2>Verificación en dos pasos</h2></div><form className="card stackv" onSubmit={verificar}>
    {f?.qr ? <><p>Abrí Google Authenticator, 1Password u otra app de códigos en tu celular y escaneá esta imagen. Es por única vez.</p><img src={f.qr} alt="Código para escanear con la app" style={{ width: 200, background: '#fff', padding: 10, borderRadius: 8 }} /><details><summary>No puedo escanear</summary><p>Cargá esta clave en la app: <strong style={{ overflowWrap: 'anywhere' }}>{f.secreto}</strong></p></details><p className="s">Guardá la clave en un lugar seguro. Si perdés el celular, la vas a necesitar.</p></> : <p>Escribí el código de 6 dígitos que muestra tu app.</p>}
    <div><label htmlFor="t_c">Código</label><input id="t_c" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={c} onChange={x => setC(x.target.value)} /></div><p className="bad" role="alert">{e}</p><button className="go full" disabled={o || !f}>Verificar</button><button type="button" className="full" onClick={alSalir}>Salir</button></form></div>
}
