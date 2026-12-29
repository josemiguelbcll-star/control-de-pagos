// Carta de pago y SWIFT de un pago aprobado. Se usa en la ficha (completo) y en Pendientes (breve).
import { type ReactNode, useEffect, useState } from 'react'
import { preparar, rpc, servidor, subir } from '../lib/api'
import { nombres } from '../lib/estados'
import { fmt, hoy, momento } from '../lib/formato'
import type { CartaDatos, Comparacion, Detalle, Pago } from '../lib/tipos'
import { Sociedades } from './Sociedades'
import { Archivo, CartaVista, Confirmar, DescargarCarta, Mal, useAccion, useApp } from '../ui'

const Diferencias = ({ c }: { c?: Comparacion }) => <dl className="kv dif">{(c ?? []).map(x => <div key={x.campo}><dt>{x.campo}</dt><dd>{x.leido || 'No se pudo leer'}{!x.ok && <span className="s" style={{ display: 'block', fontWeight: 400 }}>Aprobado: {x.esperado}</span>}</dd><span className={'tag ' + (x.ok ? 's2' : 'h')}>{x.ok ? 'Coincide' : 'Distinto'}</span></div>)}</dl>

function Subir({ p, tipo, children, enlace }: { p: Pago; tipo: 'carta'; children: ReactNode; enlace?: boolean }) {
  const { yo } = useApp(), { ocupado, error, hacer } = useAccion()
  const tomar = (f?: File) => f && hacer(async () => { const d = await subir(await preparar(f), yo.id), doc = await rpc<string>('adjuntar_documento', { p_id: p.id, p_tipo: tipo, p_documento: d }); await servidor('comprobante', { doc }) })
  return <><label className={enlace ? 'alt' : 'up' + (ocupado ? ' off' : '')}>{ocupado ? 'Subiendo…' : children}<input type="file" disabled={ocupado} accept="image/*,.pdf,.docx,.txt" onChange={e => { tomar(e.target.files?.[0]); e.target.value = '' }} /></label><Mal>{error}</Mal></>
}

export function Carta({ p, d }: { p: Pago; d?: Detalle }) {
  const { sociedades } = useApp(), activas = sociedades.filter(s => s.activa), [soc, setSoc] = useState(p.sociedad_id ?? ''), [f, setF] = useState(p.fecha_envio ?? hoy()), [vista, setVista] = useState<CartaDatos | null>(null), [otro, setOtro] = useState(false), { ocupado, error, hacer } = useAccion()
  const s = activas.some(x => x.id === soc) ? soc : '', propia = d?.interno?.carta_propia, subida = p.carta_en, archivo = d?.documentos.find(x => x.tipo === 'carta')
  useEffect(() => { if (!d || subida || propia || !s || !f) return; let v = true; rpc<CartaDatos>('previsualizar_carta', { p_id: p.id, p_sociedad: s, p_fecha: f }).then(c => v && setVista(c), () => {}); return () => { v = false } }, [d, subida, propia, s, f, p.id])
  const publicar = (igual = false) => hacer(() => rpc('subir_carta', { p_id: p.id, p_sociedad: s, p_fecha: f, p_propia: !!propia, p_igual: igual }), 'Carta subida: falta que el cliente la confirme')
  const elegir = (id: string) => { const antes = s; setSoc(id); return hacer(() => rpc('elegir_sociedad', { p_id: p.id, p_sociedad: id }), 'Cuenta elegida').then(ok => { if (!ok) setSoc(antes) }) }
  if (subida) return <div className="slot"><h4>Carta de pago</h4>
    {p.carta_ok ? <p><strong style={{ fontWeight: 600 }}>{p.carta_ok_por === 'Administrador' ? 'Confirmada por otro medio' : `Confirmada por ${p.carta_ok_por}`}</strong> el {momento(p.carta_ok)}.</p>
      : p.carta_obs ? <><div className="alert block"><strong>{p.cliente} pide corregir la carta</strong>{p.carta_obs}</div><button className="go full" disabled={ocupado} onClick={() => hacer(() => rpc('quitar_carta', { p_id: p.id }), 'Ya podés corregirla')}>Corregir la carta</button><p className="s">Se la quitamos al cliente. Cambiás lo que haga falta y la volvés a subir.</p></>
      : <><p><strong style={{ fontWeight: 600 }}>Esperando que {p.cliente} la confirme.</strong> La ve desde el {momento(subida)}.</p>{d && (otro ? <Confirmar titulo="¿Tu cliente ya te confirmó la carta?" si="Sí, ya confirmó" ocupado={ocupado} alNo={() => setOtro(false)} alSi={() => hacer(() => rpc('confirmar_carta', { p_id: p.id, p_carta_en: subida }), 'Carta confirmada')}><span>Usalo si te lo dijo por WhatsApp o teléfono. Queda registrado a tu nombre y tu cliente lo ve.</span></Confirmar> : <button disabled={ocupado} onClick={() => setOtro(true)}>Ya me confirmó por otro medio</button>)}</>}
    {d && <>{d.carta ? <><details><summary>Ver documento</summary><CartaVista c={d.carta} /></details><DescargarCarta c={d.carta} /></> : archivo && <Archivo d={archivo} codigo={p.codigo} />}{!p.carta_obs && <div><button className="sm" disabled={ocupado} onClick={() => hacer(() => rpc('quitar_carta', { p_id: p.id }), 'La carta ya no la ve el cliente')}>Quitársela al cliente</button></div>}</>}<Mal>{error}</Mal></div>
  return <div className="slot"><h4>Carta de pago</h4>
    {propia && propia.estado !== 'coincide' ? propia.estado === 'leyendo' ? <p>Leyendo tu carta y comparándola con lo aprobado…</p> : <><div className="alert block"><strong>{propia.estado === 'error' ? 'No se pudo leer la carta que subiste' : 'La carta que subiste no coincide con lo aprobado'}</strong>Tu cliente no la ve.</div><Diferencias c={propia.comparacion} />{archivo && <Archivo d={archivo} codigo={p.codigo} />}<div className="row"><button onClick={() => hacer(() => rpc('descartar_carta', { p_id: p.id }))}>Descartar</button><button disabled={ocupado} onClick={() => publicar(true)}>Subir igual</button></div></>
    : <><p><strong style={{ fontWeight: 600 }}>Lista, sin subir.</strong> Cuando la subas, tu cliente la tiene que confirmar.</p>
      <div><label htmlFor={'s_' + p.id}>Cuenta que paga</label><select id={'s_' + p.id} value={s} disabled={ocupado || !activas.length} onChange={e => elegir(e.target.value)}>{!s && <option value="">{activas.length ? 'Elegí la cuenta' : 'Todavía no cargaste cuentas'}</option>}{activas.map(x => <option key={x.id} value={x.id}>{x.nombre}{x.cuenta && ` (${x.cuenta})`}</option>)}</select></div>
      {d ? <Sociedades dentro abierto={!activas.length} listo={elegir} /> : !activas.length && <p className="bad">Abrí la operación para cargar la cuenta que paga.</p>}
      <button className="go full" disabled={ocupado || !s || !f} onClick={() => publicar()}>Subir al cliente</button>
      {d && <>{propia ? <><p className="s">Vas a subir tu propio archivo. Coincide con lo aprobado.</p>{archivo && <Archivo d={archivo} codigo={p.codigo} />}<button onClick={() => hacer(() => rpc('descartar_carta', { p_id: p.id }))}>Volver a la carta generada</button></>
        : <><div><label htmlFor="c_f">Fecha de envío prevista</label><input type="date" id="c_f" value={f} onChange={e => setF(e.target.value)} /></div>{vista && <CartaVista c={vista} />}<Subir p={p} tipo="carta" enlace>O usar un archivo propio</Subir></>}</>}</>}
    <Mal>{error}</Mal></div>
}

/** El SWIFT se carga directo. Antes de subirlo se repiten los datos del pago, porque el cliente lo ve en el momento. */
export function Swift({ p, d }: { p: Pago; d?: Detalle }) {
  const { yo } = useApp(), { ocupado, error, setError, hacer } = useAccion(), [f, setF] = useState<File | null>(null), [cambia, setCambia] = useState(false), [quita, setQuita] = useState(false), doc = d?.documentos.find(x => x.tipo === 'swift'), listo = p.estado === 'cerrada'
  const antes = p.problema ? 'Primero hay que resolver el problema que avisaron.' : p.falta_fondos ? 'Se habilita después de tu OK para transferir.' : p.falta_visto ? 'Se habilita cuando esté la segunda aprobación.' : ''
  if (p.carta_ok && !listo && antes) return <div className="slot"><h4>SWIFT</h4><p className="s">{antes}</p></div>
  if (!p.carta_ok && !listo) return <div className="slot"><h4>SWIFT</h4><p className="s">Se habilita cuando tu cliente confirme la carta de pago.</p></div>
  const elegir = (t: string, clase: string) => <label className={clase} style={clase === 'chg' ? { position: 'relative', margin: 0 } : undefined}>{t}<input type="file" accept="image/*,.pdf,.docx,.txt" onChange={e => { setError(''); setQuita(false); setCambia(listo); setF(e.target.files?.[0] ?? null); e.target.value = '' }} /></label>
  const ver = () => { const u = URL.createObjectURL(f!); window.open(u, '_blank'); setTimeout(() => URL.revokeObjectURL(u), 60000) }
  return <div className="slot"><h4>SWIFT</h4>
    {listo ? <p>Subido el {momento(p.swift_en!)}. Tu cliente ya lo ve.{p.final_id && (p.ver_swift ? ` ${p.final} también lo ve.` : ` ${p.final} todavía no: tu cliente se lo tiene que enviar.`)}</p> : p.estado === 'incidente' && <div className="alert">El SWIFT anterior no coincidía con lo aprobado. Subí el correcto.</div>}
    {!listo && !!yo.equipo?.transfiere.length && <p className="s">{p.enviada ? `${p.enviada_por} hizo la transferencia el ${momento(p.enviada)}. ` : `La transfiere ${nombres(yo.equipo.transfiere)}. `}El SWIFT lo puede subir cualquiera de los dos: queda el primero.</p>}
    {f && listo && !cambia ? <div className="alert">Ya subieron el SWIFT mientras elegías el tuyo. Queda ese.</div> : f ? <Confirmar titulo={`¿Es el SWIFT de ${p.codigo}?`} si={ocupado ? 'Subiendo…' : 'Sí, subirlo'} ocupado={ocupado} alNo={() => setF(null)} alSi={() => hacer(async () => rpc('subir_swift', { p_id: p.id, p_documento: await subir(await preparar(f), yo.id), p_cambiar: cambia }), 'SWIFT subido: operación terminada').then(ok => { if (ok || listo) setF(null) })}><span>{p.beneficiario}, {fmt(p.monto, p.moneda)}. La app no lo revisa y tu cliente lo ve en el momento.</span><button className="lk" style={{ color: 'inherit', textDecoration: 'underline', justifySelf: 'start', padding: 0, overflowWrap: 'anywhere', textAlign: 'left' }} onClick={ver}>Ver {f.name}</button></Confirmar>
      : quita ? <Confirmar titulo="¿Quitar el SWIFT?" si="Sí, quitarlo" ocupado={ocupado} alNo={() => setQuita(false)} alSi={() => hacer(() => rpc('quitar_swift', { p_id: p.id }), 'SWIFT quitado').then(ok => ok && setQuita(false))}><span>Tu cliente deja de verlo y la operación vuelve a "Para pagar".</span></Confirmar>
      : listo ? d && <>{doc && <Archivo d={doc} codigo={p.codigo} />}<div className="row">{elegir('Cambiar SWIFT', 'chg')}<button onClick={() => setQuita(true)}>Quitar</button></div></> : elegir('Subir SWIFT', 'up')}
    <Mal>{error}</Mal></div>
}
