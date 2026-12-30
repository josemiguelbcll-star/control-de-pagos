// Los pasos después de la carta: OK de fondos (administrador), aprobación y transferencia (equipo).
import { type ReactNode, useEffect, useState } from 'react'
import { preparar, rpc, subir } from '../lib/api'
import { lista, meToca, nombres, puedeAprobar } from '../lib/estados'
import { corta, datosGiro, enLetras, fmt, momento, textoGiro } from '../lib/formato'
import type { Detalle, Pago, Sociedad } from '../lib/tipos'
import { Sociedades } from './Sociedades'
import { Archivo, CartaVista, Confirmar, DescargarCarta, Entre, Esqueleto, Hero, Mal, Mensaje, Tag, Tarjeta, useAccion, useApp } from '../ui'

type Fondos = { id: string; nombre: string; usada: boolean; disponible: number; pagos: { id: string; costo: number | null; falta_comision: boolean }[] }
const usd = (n: number) => fmt(n)

/** Cuánto dinero tiene cada cliente, y cuánto queda con lo que se marca. */
export function DarOk({ pagos, solo }: { pagos: Pago[]; solo?: string }) {
  const { yo, ir, avisar } = useApp(), [F, setF] = useState<Fondos[] | null>(null), [mal, setMal] = useState(''), [marca, setMarca] = useState<string[]>(solo ? [solo] : []), [igual, setIgual] = useState(''), { ocupado, error, setError, hacer } = useAccion()
  const clave = pagos.map(p => p.id + p.version).join()
  useEffect(() => { let v = true; const f = () => rpc<Fondos[]>('para_ok').then(x => { if (v) { setF(x); setMal('') } }, e => v && setMal(e.message)); f(); document.addEventListener('actualizar', f); return () => { v = false; document.removeEventListener('actualizar', f) } }, [clave])
  if (mal) return <Mal>{mal}</Mal>
  if (!F) return <p className="s">Calculando los fondos…</p>
  const sigue = nombres(yo.equipo!.aprueba) || nombres(yo.equipo!.transfiere)
  const dar = (l: Pago[], p_igual: boolean) => hacer(() => rpc('dar_ok', { p_ids: l.map(p => p.id), p_igual }), `OK dado. Ahora le toca a ${sigue}`).then(ok => { setIgual(''); if (ok) setMarca(m => m.filter(x => !l.some(p => p.id === x))) })
  return <div className="fondos">{F.map(c => { const l = pagos.filter(p => p.cliente_id === c.id), e = l.filter(p => marca.includes(p.id)), costo = (p: Pago) => c.pagos.find(x => x.id === p.id)?.costo ?? null, usa = e.reduce((t, p) => t + (costo(p) ?? 0), 0), queda = c.disponible - usa, falta = c.usada && e.some(p => costo(p) != null) && queda < 0, sinCom = e.some(p => c.pagos.find(x => x.id === p.id)?.falta_comision), fuera = e.some(p => costo(p) == null)
    if (!l.length) return null
    return <section key={c.id} className="cli"><Entre><h4>{c.nombre}</h4><button className="lk" onClick={() => ir('cta/' + c.id)}>Ver cuenta</button></Entre>
      {l.map(p => <div key={p.id} className="el1"><label><input type="checkbox" checked={marca.includes(p.id)} disabled={!!solo || ocupado} onChange={x => { setError(''); setIgual(''); setMarca(m => x.target.checked ? [...m, p.id] : m.filter(k => k !== p.id)) }} /><span><strong>{p.beneficiario}</strong><small>{p.codigo}, el cliente confirmó el {corta(p.carta_ok)}</small></span><b>{fmt(p.monto, p.moneda)}</b></label>{!solo && <button className="lk" onClick={() => ir('operaciones/' + p.id)}>Ver el pago</button>}{p.nota_equipo && <div className="alert">{p.nota_equipo}</div>}</div>)}
      {c.usada ? <dl className="sumas"><div className={e.length ? '' : 'tot'}><dt>Dinero disponible</dt><dd>{usd(c.disponible)}</dd></div>{e.length > 0 && <><div><dt>Lo que marcaste{sinCom ? ', sin tu comisión' : ', con comisión'}</dt><dd>-{usd(usa)}</dd></div><div className={'tot' + (queda < 0 ? ' no' : '')}><dt>{queda < 0 ? 'Le falta' : 'Le queda'}</dt><dd>USD {usd(Math.abs(queda))}</dd></div></>}</dl> : <p className="s">No cargaste ingresos en su cuenta corriente, así que no se puede saber si le alcanza.</p>}
      {fuera && <p className="s">Los pagos en euros, o que no están en la cuenta corriente, no se restan acá.</p>}
      {!e.length ? <p className="s">Marcá los pagos que querés que salgan.</p> : igual === c.id ? <Confirmar titulo={`¿Dar el OK aunque falten USD ${usd(-queda)}?`} si="Sí, dar el OK" ocupado={ocupado} alNo={() => setIgual('')} alSi={() => dar(e, true)}><span>Queda registrado como excepción{yo.equipo!.aprueba.length ? `, y ${nombres(yo.equipo!.aprueba)} lo ve` : ''}.</span></Confirmar>
        : falta ? <div className="stackv" style={{ gap: 10 }}><button className="go full" disabled={ocupado} onClick={() => hacer(() => rpc('avisar_faltante', { p_ids: e.map(p => p.id) })).then(ok => ok && avisar(`Le avisamos a ${c.nombre}`))}>Avisarle que falta dinero</button><button className="full" disabled={ocupado} onClick={() => setIgual(c.id)}>Dar el OK igual</button></div>
        : <button className="go full" disabled={ocupado} onClick={() => dar(e, false)}>{e.length === 1 ? `Dar el OK a ${e[0].codigo}` : `Dar el OK a ${e.length} pagos`}</button>}</section> })}<Mal>{error}</Mal></div>
}

/** Quién hizo cada paso. Solo para el administrador y su equipo. */
export function Pasos({ p }: { p: Pago }) {
  const { yo } = useApp(), q = yo.equipo!, F: [string, string | null | undefined][] = [[q.admin + ' envió la carta', p.carta_en], ['El cliente confirmó la carta', p.carta_ok], [p.fondos_ok ? `${p.ok_por} dio el OK` : `OK de ${q.admin}`, p.fondos_ok],
    ...(p.visto || p.falta_visto || (!p.fondos_ok && q.aprueba.length) ? [[p.visto ? p.visto_por + ' aprobó' : 'Aprobación de ' + (nombres(q.aprueba) || q.admin), p.visto] as [string, string | null | undefined]] : []), [p.enviada ? p.enviada_por + ' transfirió' : 'Transferencia de ' + (nombres(q.transfiere) || q.admin), p.enviada], ['SWIFT', p.swift_en]]
  return <section className="card stackv"><h3>Quién hizo cada paso</h3><ul className="tl">{F.map(([n, d]) => <li key={n} className={d ? 'on' : ''}><span>{n}</span><span>{d ? momento(d) : 'Falta'}</span></li>)}</ul></section>
}

/** Para cuando se marcó "Ya la transferí" por error. */
export function Deshacer({ p }: { p: Pago }) {
  const { ocupado, error, hacer } = useAccion(), [si, setSi] = useState(false)
  return <>{si ? <Confirmar titulo="¿La transferencia no se hizo?" si="Sí, todavía no se hizo" ocupado={ocupado} alNo={() => setSi(false)} alSi={() => hacer(() => rpc('deshacer_enviada', { p_id: p.id }), 'Listo: vuelve a estar para transferir').then(ok => ok && setSi(false))}><span>Fijate en el banco que el dinero no haya salido. El pago vuelve a la lista para transferir.</span></Confirmar> : <button className="lk" style={{ justifySelf: 'start', minHeight: 44 }} onClick={() => setSi(true)}>Todavía no la transferí: deshacer</button>}<Mal>{error}</Mal></>
}

/** Sube el SWIFT repitiendo los datos del pago: el cliente lo ve en el momento. */
function SubirSwift({ p, cambiar }: { p: Pago; cambiar?: boolean }) {
  const { yo } = useApp(), { ocupado, error, setError, hacer } = useAccion(), [f, setF] = useState<File | null>(null)
  return <>{f ? <Confirmar titulo={cambiar ? `¿Reemplazar el SWIFT de ${p.codigo}?` : `¿Es el SWIFT de ${p.codigo}?`} si={ocupado ? 'Subiendo…' : cambiar ? 'Sí, reemplazarlo' : 'Sí, subirlo'} ocupado={ocupado} alNo={() => setF(null)} alSi={() => hacer(async () => rpc('subir_swift', { p_id: p.id, p_documento: await subir(await preparar(f), yo.id), p_cambiar: !!cambiar }), cambiar ? 'SWIFT cambiado' : 'SWIFT subido: operación terminada').then(ok => { if (ok ? cambiar : true) setF(null) })}><span>{p.beneficiario}, {fmt(p.monto, p.moneda)}. Archivo: {f.name}. {cambiar ? `El cliente deja de ver el anterior, y le avisamos a ${yo.equipo!.admin}.` : 'El cliente lo ve en el momento.'}</span></Confirmar>
    : <label className={cambiar ? 'chg' : 'up'} style={cambiar ? { position: 'relative', margin: 0, justifySelf: 'start' } : undefined}>{cambiar ? 'Cambiar SWIFT' : 'Subir SWIFT'}<input type="file" accept="image/*,.pdf,.docx,.txt" onChange={e => { setError(''); setF(e.target.files?.[0] ?? null); e.target.value = '' }} /></label>}<Mal>{error}</Mal></>
}

/** Cuentas de las que puede salir el dinero. El banco va primero: el nombre de la empresa se puede repetir. */
function Cuentas({ l, v, set }: { l: Sociedad[]; v: string; set: (id: string) => void }) {
  return <fieldset className="per cta"><legend>¿De qué cuenta sale?</legend>{l.map(s => <label key={s.id}><input type="radio" name="cta" checked={v === s.id} onChange={() => set(s.id)} /><span><strong>{s.cuenta || s.nombre}</strong><small>{s.cuenta ? s.nombre : 'Sin banco cargado'}</small></span></label>)}</fieldset>
}
/** Para el administrador: la elige si nadie de su equipo aprueba, y la corrige después de la aprobación. */
export function CuentaQuePaga({ p }: { p: Pago }) {
  const { sociedades } = useApp(), act = sociedades.filter(s => s.activa), hoy = sociedades.find(s => s.id === p.sociedad_id), [abre, setAbre] = useState(false), [v, setV] = useState(p.sociedad_id ?? ''), { ocupado, error, setError, hacer } = useAccion()
  const guardar = () => { if (!act.some(s => s.id === v)) return setError('Elegí de qué cuenta sale.'); hacer(() => rpc('elegir_sociedad', { p_id: p.id, p_sociedad: v }), 'Cuenta elegida').then(ok => ok && setAbre(false)) }
  return <section className={'card stackv' + (hoy ? '' : ' todo')}>{hoy && !abre ? <Entre><span><span className="s">Sale de</span><br /><strong style={{ fontWeight: 650 }}>{hoy.cuenta || hoy.nombre}</strong>{hoy.cuenta && <><br /><span className="s">{hoy.nombre}</span></>}</span><button className="sm" onClick={() => { setV(p.sociedad_id ?? ''); setAbre(true) }}>Cambiar</button></Entre>
    : <><Cuentas l={act} v={v} set={x => { setError(''); setV(x) }} /><Mal>{error}</Mal><div className="row"><button className="go" disabled={ocupado} onClick={guardar}>Usar esta cuenta</button>{hoy && <button onClick={() => { setError(''); setAbre(false) }}>Cancelar</button>}</div></>}<Sociedades dentro abierto={!act.length} listo={setV} /></section>
}

/** Aprobar en segundo lugar. La usa el equipo, y el administrador cuando lo reemplaza. */
export function Aprobar({ p, children }: { p: Detalle; children?: ReactNode }) {
  const { yo, ir, sociedades } = useApp(), dice = p.carta?.empresa, act = sociedades.filter(s => s.activa), [cta, setCta] = useState(dice ? p.sociedad_id ?? '' : ''), va = act.find(s => s.id === cta), { ocupado, error, setError, hacer } = useAccion(), [no, setNo] = useState(false), eq = yo.rol === 'equipo', otro = nombres(yo.equipo!.aprueba), sale = nombres(yo.equipo!.transfiere) || yo.equipo!.admin
  return <section className="card stackv todo"><h3>{eq ? 'Revisá y aprobá la transferencia' : otro ? `Falta que apruebe ${otro}` : 'Falta la segunda aprobación'}</h3>
    <p>{p.ok_por} dio el OK el {momento(p.fondos_ok!)}. {p.sin_fondos ? '' : 'Ya miró los fondos.'}</p>{p.sin_fondos && <div className="alert block"><strong>El OK fue una excepción</strong>Al cliente todavía le faltaba dinero cuando se dio.</div>}
    {eq && p.otra_cuenta && <div className="alert block"><strong>La cuenta es distinta de la usada antes con este proveedor</strong>Confirmala por teléfono antes de aprobar.</div>}{children}
    {puedeAprobar(yo) && (no ? <Mensaje rotulo={`¿Por qué se la devolvés a ${yo.equipo!.admin}?`} boton="Devolver" ocupado={ocupado} alNo={() => setNo(false)} alEnviar={t => hacer(() => rpc('devolver_al_admin', { p_id: p.id, p_mensaje: t }), 'Transferencia devuelta').then(ok => ok && ir(yo.permisos?.sigue ? 'operaciones/' + p.id : 'aprobar'))} />
      : <div className="stackv" style={{ gap: 10 }}><Cuentas l={act} v={cta} set={x => { setError(''); setCta(x) }} />{!act.length && <p className="s">No hay cuentas cargadas.</p>}{dice && va && va.nombre !== dice && <div className="alert block"><strong>No es la empresa que dice la carta</strong>El cliente confirmó una carta que dice {dice}.</div>}<Mal>{error}</Mal><button className="go full" disabled={ocupado} onClick={() => va ? hacer(() => rpc('visto_pago', { p_id: p.id, p_version: p.version, p_sociedad: va.id }), `Aprobada. Ahora la transfiere ${sale}`).then(ok => ok && eq && ir('aprobar')) : setError('Elegí de qué cuenta sale.')}>{!eq && otro ? `Aprobar en lugar de ${otro}` : 'Aprobar transferencia'}{va && `, sale de ${va.cuenta || va.nombre}`}</button>{eq && <button className="full" onClick={() => setNo(true)}>Devolver a {yo.equipo!.admin}</button>}</div>)}{no && <Mal>{error}</Mal>}</section>
}

/** En Anita, cada cliente tiene su cuenta comitente. La transferencia se carga ahí. */
function Anita({ p, copiar }: { p: Pago; copiar: (t: string, ok: string) => void }) {
  const { yo } = useApp()
  return p.anita ? <div className="anita"><span>Cargala en Anita, cuenta comitente<strong>{p.anita}</strong></span><button className="sm" onClick={() => copiar(p.anita!, 'Cuenta de Anita copiada')}>Copiar</button></div> : <div className="alert">Falta la cuenta de Anita de este cliente. Pedísela a {yo.equipo!.admin} antes de cargarla.</div>
}

/** Quien transfiere puede cambiar la cuenta hasta que la transferencia está hecha. */
function SaleDe({ p, cambia }: { p: Pago; cambia: boolean }) {
  const { yo, sociedades } = useApp(), [abre, setAbre] = useState(false), [v, setV] = useState(''), { ocupado, error, setError, hacer } = useAccion(), avisa = [yo.equipo!.admin, ...yo.equipo!.aprueba.filter(n => n !== yo.nombre)].join(' y ')
  if (abre && cambia) return <div className="stackv"><Cuentas l={sociedades} v={v} set={x => { setError(''); setV(x) }} /><p className="s">Si la cambiás, les llega un aviso a {avisa}.</p><Mal>{error}</Mal><div className="row"><button className="go" disabled={ocupado} onClick={() => v === p.sociedad_id ? setAbre(false) : hacer(() => rpc('elegir_sociedad', { p_id: p.id, p_sociedad: v }), `Cuenta cambiada. Avisamos a ${avisa}`).then(ok => ok && setAbre(false))}>Usar esta cuenta</button><button onClick={() => { setError(''); setAbre(false) }}>Cancelar</button></div></div>
  return <div className="sale"><span className="s">Sale de</span><strong>{p.sociedad_cuenta || p.sociedad}</strong>{p.sociedad_cuenta && <span className="s">{p.sociedad}</span>}{cambia && sociedades.length > 1 && <div style={{ marginTop: 6 }}><button className="sm" onClick={() => { setV(p.sociedad_id ?? ''); setAbre(true) }}>Cambiar cuenta</button></div>}</div>
}

export function FichaEquipo({ p }: { p: Detalle }) {
  const { yo, ir, avisar } = useApp(), k = yo.permisos!, { ocupado, error, setError, hacer } = useAccion(), [mal, setMal] = useState(false), d = p.datos, toca = k.transfiere && p.estado === 'carta' && !!p.carta_ok && !p.falta_fondos && !p.falta_visto
  const copiar = async (t: string, ok: string) => { try { await navigator.clipboard.writeText(t); avisar(ok); return true } catch { setError('El navegador no dejó copiar.'); return false } }
  const doc = (t: string) => p.documentos.filter(x => x.tipo === t), carta = doc('carta')[0], swift = doc('swift')[0]
  return <div className="board one1 open"><div id="det" className="stackv"><button className="bk" onClick={() => history.length > 1 ? history.back() : ir('')}>Volver</button>
    <div className="dl"><section className="card stackv"><Entre><span className="s">{[p.codigo, p.cliente, p.final && 'de ' + p.final].filter(Boolean).join(', ')}</span><Tag p={p} rol="equipo" /></Entre>
      <div className="sum"><span className="s">Monto</span><strong>{fmt(p.monto, p.moneda)}</strong><span className="s">{enLetras(p.monto)}</span></div>
      <div className="big3"><span className="s">Se paga a</span><strong>{d.beneficiary || 'Todavía sin beneficiario'}</strong>{d.account && <><span className="s">Cuenta</span><strong>{d.account}</strong></>}<span className="s">{[d.bank, d.swift].filter(Boolean).join(', ')}</span></div>{p.sociedad && <SaleDe p={p} cambia={!!toca && !p.enviada} />}</section></div>
    <div className="dr stackv">
      {k.aprueba && p.falta_visto && <Aprobar p={p} />}
      {toca && p.problema && <section className="card stackv"><h3>Frenada por un problema</h3><p>{p.problema}</p><p className="s">Te avisamos cuando {yo.equipo!.admin} lo resuelva.</p></section>}
      {toca && !p.problema && <section className="card stackv todo"><h3>{p.enviada ? 'Falta el SWIFT' : 'Datos para cargar la transferencia SWIFT'}</h3>
        {p.enviada ? <><p>{p.enviada_por === yo.nombre ? 'La marcaste' : `${p.enviada_por} la marcó`} como hecha el {momento(p.enviada)}. Para terminar, cargala en Anita y subí el SWIFT.</p><Anita p={p} copiar={copiar} /><SubirSwift p={p} /><Deshacer p={p} /></> : <><button className="go full" onClick={async () => { if (await copiar(textoGiro(p, p.sociedad ? { id: '', nombre: p.sociedad, cuenta: p.sociedad_cuenta ?? '', activa: true } : undefined), 'Datos copiados')) hacer(() => rpc('marcar_copiado', { p_id: p.id })) }}>Copiar todo</button>{p.copiado && <p className="s">Ya se copiaron: {momento(p.copiado)}. Fijate de no hacerla dos veces.</p>}<Anita p={p} copiar={copiar} />
          <dl className="kv">{datosGiro(p).map(([n, v]) => <div key={n}><dt>{n}</dt><dd>{v || 'No figura'}</dd>{v ? <button className="sm" aria-label={'Copiar ' + n} onClick={() => copiar(n === 'MONTO' ? p.monto.toFixed(2) : v, n + ' copiado')}>Copiar</button> : <span />}</div>)}</dl>
          {mal ? <Mensaje rotulo="¿Qué pasó?" boton="Avisar" ocupado={ocupado} alNo={() => setMal(false)} alEnviar={t => hacer(() => rpc('avisar_problema', { p_id: p.id, p_mensaje: t }), 'Aviso enviado').then(ok => ok && setMal(false))} /> : <div className="stackv" style={{ gap: 10 }}><button className="go full" disabled={ocupado} onClick={() => hacer(() => rpc('marcar_enviada', { p_id: p.id }), 'Marcada como hecha. Falta el SWIFT')}>Ya la transferí</button><SubirSwift p={p} /><button className="full" onClick={() => setMal(true)}>Avisar un problema</button></div>}</>}<Mal>{error}</Mal></section>}
      {k.transfiere && p.estado === 'cerrada' && p.anita && <section className="card"><Anita p={p} copiar={copiar} /></section>}
      {swift && <section className="card stackv"><h3>SWIFT</h3><Archivo d={swift} codigo={p.codigo} grande rotulo="Descargar SWIFT" />{k.transfiere && p.estado === 'cerrada' && <SubirSwift p={p} cambiar />}</section>}
      {(p.carta || carta) && <section className="card stackv"><h3>Carta de pago</h3>{p.carta ? <><details><summary>Ver carta</summary><CartaVista c={p.carta} /></details><DescargarCarta c={p.carta} /></> : <Archivo d={carta} codigo={p.codigo} />}</section>}
      {doc('origen').length > 0 && <section className="card stackv"><h3>Proforma</h3>{doc('origen').map(x => <Archivo key={x.id} d={x} codigo={p.codigo} />)}</section>}
      {k.kyc && <section className="card stackv"><h3>KYC de la empresa</h3>{p.kyc ? <><p>{p.kyc.resumen}</p>{p.kyc.alertas.map((a, i) => <div key={i} className="alert">{a}</div>)}</> : <p className="s">No hay un KYC cargado para este proveedor.</p>}</section>}
      <Pasos p={p} /></div></div></div>
}

const L: Record<string, [string, (p: Pago) => boolean, string, string]> = {
  aprobar: ['Por aprobar', p => !!p.falta_visto, 'No tenés nada por aprobar', 'Cuando haya una transferencia para revisar, aparece acá.'],
  transferir: ['Para transferir', p => p.estado === 'carta' && !!p.carta_ok && !p.falta_fondos && !p.falta_visto, 'No hay transferencias pendientes', 'Cuando una quede aprobada, aparece acá con todos los datos.'],
  hechas: ['Hechas', p => p.estado === 'cerrada', 'Todavía no hay ninguna', 'Acá quedan las que ya tienen SWIFT.'],
}
export function Listado({ cual }: { cual: string }) {
  const { yo, pagos, cargando, ir } = useApp(), [t, es, vacio, ayuda] = L[cual], l = pagos.filter(es).sort((a, b) => cual === 'hechas' ? b.num - a.num : a.num - b.num), uno = l.find(p => meToca(p, yo)), abrir = (p: Pago) => ir('operaciones/' + p.id)
  if (cargando && !pagos.length) return <><Hero titulo={t} pagos={[]} /><Esqueleto /></>
  const G: [string, Pago[]][] = cual === 'transferir' ? [['Frenadas por un problema', l.filter(p => p.problema)], ['Para hacer ahora', l.filter(p => lista(p) && !p.enviada)], ['Hechas, falta el SWIFT', l.filter(p => lista(p) && p.enviada)]] : [['', l]]
  return <>{cual === 'hechas' ? <div className="head"><h2>{t}</h2></div> : <Hero titulo={t} pagos={l} rotulo="por completar" />}{!l.length ? <div className="aviso"><h3>{vacio}</h3><p>{ayuda}</p></div> : G.filter(g => g[1].length).map(([n, x]) => <section key={n} style={{ marginTop: 18 }}>{n && <h3 style={{ marginBottom: 8 }}>{n}</h3>}<ul className="pagos">{x.map(p => <Tarjeta key={p.id} p={p} principal={p === uno} abrir={abrir} />)}</ul></section>)}</>
}

export function Saldos() {
  const [l, setL] = useState<{ id: string; nombre: string; saldo: number; esperando: number }[] | null>(null), [error, setError] = useState('')
  useEffect(() => { const f = () => { rpc<any>('ver_saldos').then(x => { setL(x); setError('') }, e => setError(e.message)) }; f(); document.addEventListener('actualizar', f); return () => document.removeEventListener('actualizar', f) }, [])
  return <div className="one"><div className="head"><h2>Saldos</h2></div><Mal>{error}</Mal>{l && !l.length && <p>Todavía no hay movimientos cargados.</p>}<div className="stackv">{l?.map(c => <section className="card fondos" key={c.id}><h3>{c.nombre}</h3><dl className="sumas"><div><dt>Disponible</dt><dd>{usd(c.saldo + c.esperando)}</dd></div>{c.esperando > 0 && <div><dt>Pagos confirmados que esperan el OK</dt><dd>-{usd(c.esperando)}</dd></div>}<div className="tot"><dt>Saldo</dt><dd>USD {usd(c.saldo)}</dd></div></dl></section>)}</div></div>
}
