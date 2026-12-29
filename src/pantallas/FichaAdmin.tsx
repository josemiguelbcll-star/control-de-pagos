import { useEffect, useRef, useState } from 'react'
import { rpc, servidor } from '../lib/api'
import { controles } from '../lib/controles'
import { CAMPOS, CAMPOS_CARTA, datosGiro, enLetras, fmt, leerMonto, limpio, momento, nombreCuenta, textoGiro, TITULAR } from '../lib/formato'
import { conEquipo, lista } from '../lib/estados'
import type { Datos, Detalle, Kyc } from '../lib/tipos'
import { Archivo, Confirmar, Entre, Fechas, Mal, Mensaje, Tag, useAccion, useApp } from '../ui'
import { Carta, Swift } from './Documentos'
import { Aprobar, CuentaQuePaga, DarOk, Pasos } from './Equipo'

const NIVEL = { consistente: ['Datos consistentes', 's4'], revisar: ['Para revisar', 's1'], riesgo: ['Riesgo', 'h'], sin_datos: ['Sin datos suficientes', 's1'] }
const KF = [['registro', 'Registro'], ['constitucion', 'Constitución'], ['direccion', 'Dirección'], ['actividad', 'Actividad'], ['web', 'Sitio web'], ['sanciones', 'Sanciones']] as const

export function FichaAdmin({ p, recargar }: { p: Detalle; recargar: () => Promise<void> }) {
  const { yo, ir, sociedades, avisar } = useApp(), i = p.interno!, { ocupado, error, setError, hacer } = useAccion(), [modo, setModo] = useState<'' | 'aprobar' | 'devolver' | 'rechazar' | 'borrar' | 'editar'>('')
  const [kyc, setKyc] = useState<'' | 'buscando' | string>(''), pedido = useRef(''), rev = p.estado === 'en_revision', d = p.datos, ck = rev ? controles(p) : [], frena = ck.some(c => c.frena), aprobado = ['aprobada', 'carta', 'incidente', 'cerrada'].includes(p.estado)
  // La lectura y el KYC arrancan solos cuando hacen falta, una vez por pago.
  useEffect(() => { if (rev && i.demorada && !i.corregido) servidor('leer', { id: p.id }).catch(console.error) }, [p.id, rev, i.demorada, i.corregido])
  const buscarKyc = async (forzar = false) => { setKyc('buscando'); try { await servidor<Kyc>('kyc', { id: p.id, forzar }); await recargar(); setKyc('') } catch (e: any) { setKyc(e.message) } }
  useEffect(() => { const k = p.id + d.beneficiary; if (rev && i.lectura_estado === 'ok' && d.holderType === 'empresa' && d.beneficiary && !i.kyc && pedido.current !== k) { pedido.current = k; buscarKyc() } })
  if (p.eliminado) return <Marco volver={() => ir('operaciones')} izq={<section className="card stackv"><Entre><span className="s">{p.codigo}, {p.cliente}</span><span className="tag h">Eliminada</span></Entre><div className="sum"><strong>{fmt(p.monto, p.moneda)}</strong><span className="s">{p.beneficiario || 'Sin beneficiario'}</span></div><p>La eliminó: {p.eliminado_por}.</p><div><button className="go" disabled={ocupado} onClick={() => hacer(() => rpc('restaurar_pago', { p_id: p.id }), p.codigo + ' restaurada')}>Restaurar</button></div><Mal>{error}</Mal></section>} der={<Historia p={p} />} />

  const aprobar = async () => { if (await hacer(() => rpc('aprobar_pago', { p_id: p.id, p_version: p.version, p_advertencias: ck.map(c => c.texto) }), 'Pago aprobado')) setModo(''); else { setModo(''); recargar() } }
  const copiar = async (t: string, ok: string) => { try { await navigator.clipboard.writeText(t); avisar(ok); return true } catch { setError('El navegador no dejó copiar.'); return false } }
  const izq = <section className="card stackv"><Entre><span className="s">{p.codigo}, {p.cliente}{p.final && `, cliente final: ${p.final}`}</span><Tag p={p} rol="admin" /></Entre>
    <div className="sum"><span className="s">Monto del pago</span><strong>{fmt(p.monto, p.moneda)}</strong><span className="s">{enLetras(p.monto)}</span>{Number(i.lectura?.total) > 0 && <span className="s">Total de la proforma: {fmt(Number(i.lectura!.total), i.lectura!.currency)}{i.lectura!.terms && `. ${i.lectura!.terms}`}</span>}</div>
    <div className="big3"><span className="s">Se paga a</span><strong>{d.beneficiary || (p.leyendo ? 'Leyendo documento…' : 'Falta el beneficiario')}</strong><span className="s">Cuenta</span><strong>{d.account || 'Falta'}</strong><span className="s">{[d.bank, d.swift].filter(Boolean).join(', ')}</span></div>
    {p.anita ? <p className="s">Cuenta comitente en Anita: {p.anita}</p> : yo.equipo?.transfiere.length ? <p className="s">Falta la cuenta de Anita de este cliente. <button className="lk" onClick={() => ir('cuentas/' + p.cliente_id)}>Cargarla</button></p> : null}
    {(p.enviada || p.estado === 'cerrada') && p.sociedad_id && (s => s && <p className="s">Salió de: {nombreCuenta(s)}</p>)(sociedades.find(s => s.id === p.sociedad_id))}
    {modo === 'borrar' ? <Confirmar titulo={`¿Eliminar ${p.codigo} por ${fmt(p.monto, p.moneda)}?`} si="Sí, eliminar" ocupado={ocupado} alNo={() => setModo('')} alSi={async () => { if (await hacer(() => rpc('eliminar_pago', { p_id: p.id }), p.codigo + ' eliminada')) ir('operaciones') }}>{['carta', 'incidente', 'cerrada'].includes(p.estado) && <span>Si la transferencia ya se ejecutó, eliminarla de la lista no frena ni devuelve el giro.</span>}</Confirmar>
      : modo !== 'editar' && <div className="row">{(rev || p.estado === 'aprobada') && <button onClick={() => setModo('editar')}>Modificar</button>}<button onClick={() => setModo('borrar')}>Eliminar</button></div>}
    <Fechas p={p} rol="admin" todas /></section>

  const der = <>
    {rev && modo !== 'editar' && <SaldoCliente p={p} />}
    {rev && modo !== 'editar' && <section className="card stackv"><h3>{ck.length ? (ck.length === 1 ? '1 advertencia' : ck.length + ' advertencias') : 'Sin advertencias'}</h3>
      {ck.map((c, k) => <div key={k} className={'alert ' + (c.persona ? 'big' : c.grave ? 'block' : '')}><span>{c.texto}</span>{c.persona && d.holderType === 'dudoso' && <div><button disabled={ocupado} onClick={() => hacer(() => rpc('modificar_pago', { p_id: p.id, p_monto: p.monto, p_moneda: p.moneda, p_datos: { ...d, holderType: 'empresa' } }))}>Es una empresa</button></div>}</div>)}
      {i.lectura_estado === 'error' && !i.corregido && <div><button onClick={() => hacer(() => servidor('leer', { id: p.id, reintento: true }))}>Volver a leer</button></div>}
      <div><strong style={{ fontWeight: 600 }}>KYC</strong><br />{d.beneficiary && d.holderType !== 'empresa' ? 'No aplica: el titular no es una empresa' : i.kyc ? `${NIVEL[i.kyc.nivel][0]}. ${i.kyc.resumen}` : kyc === 'buscando' ? 'Buscando información…' : kyc || 'Se busca cuando termina la lectura'}</div>
      {modo === 'aprobar' ? <Confirmar titulo={`¿Aprobar igual con ${ck.length === 1 ? 'esta advertencia' : `estas ${ck.length} advertencias`}?`} si="Sí, aprobar" ocupado={ocupado} alSi={aprobar} alNo={() => setModo('')} />
        : modo === 'devolver' ? <Mensaje rotulo="¿Qué tiene que corregir el cliente?" boton="Devolver" ocupado={ocupado} alNo={() => setModo('')} alEnviar={t => hacer(() => rpc('devolver_pago', { p_id: p.id, p_mensaje: t }), 'Pago devuelto').then(ok => ok && setModo(''))} />
        : modo === 'rechazar' ? <Mensaje rotulo="Mensaje para el cliente (opcional)" boton="Rechazar pago" ocupado={ocupado} alNo={() => setModo('')} alEnviar={t => hacer(() => rpc('rechazar_pago', { p_id: p.id, p_mensaje: t }), 'Pago rechazado').then(ok => ok && setModo(''))} />
        : <div className="act"><button className="go" disabled={frena || ocupado} onClick={() => (ck.length ? setModo('aprobar') : aprobar())}>Aprobar</button><button onClick={() => setModo('devolver')}>Devolver</button><button onClick={() => setModo('rechazar')}>Rechazar</button></div>}<Mal>{error}</Mal></section>}
    {p.problema && <section className="alert block"><strong>La transferencia está frenada</strong>{p.problema}<div><button className="go" disabled={ocupado} onClick={() => hacer(() => rpc('resolver_problema', { p_id: p.id }), 'Listo: puede seguir')}>Ya está resuelto</button></div></section>}
    {(p.estado === 'carta' || p.estado === 'incidente') && p.carta_ok && !p.enviada && (p.visto || !yo.equipo?.aprueba.length && !p.falta_visto) && <CuentaQuePaga p={p} />}
    {p.falta_fondos && <section className="card stackv todo"><h3>Tu OK para transferir</h3><DarOk key={p.id} pagos={[p]} solo={p.id} /></section>}
    {p.falta_visto && <Aprobar p={p} />}
    {aprobado && <section className="card stackv"><h3>Carta de pago y SWIFT</h3><div className="slots"><Carta p={p} d={p} /><Swift p={p} d={p} /></div></section>}
    {aprobado && p.estado !== 'cerrada' && (!p.carta_ok || lista(p)) && <section className="card stackv"><h3>Datos para cargar la transferencia SWIFT</h3>{!p.carta_ok ? <p>Se {conEquipo(yo) ? 'arman' : 'habilitan'} cuando {p.cliente} confirme la carta de pago. Así no sale ningún pago sin su autorización.</p> : <><button className="go full" onClick={async () => { if (!p.sociedad_id) return setError('Primero elegí de qué cuenta sale.'); if (await copiar(textoGiro(p, sociedades.find(s => s.id === p.sociedad_id)), 'Datos copiados')) hacer(() => rpc('marcar_copiado', { p_id: p.id })) }}>{conEquipo(yo) ? 'Copiar todo' : 'Copiar para el operador'}</button><p className="s">{i.copiado ? `Ya los copiaste: ${momento(i.copiado)}. Fijate de no enviarlos dos veces.` : 'Se copia todo junto, listo para pegar en WhatsApp o correo.'}</p>
      <dl className="kv">{datosGiro(p).map(([n, v]) => <div key={n}><dt>{n}</dt><dd>{v || 'No figura'}</dd>{v ? <button className="sm" aria-label={'Copiar ' + n} onClick={() => copiar(n === 'MONTO' ? p.monto.toFixed(2) : v, n + ' copiado')}>Copiar</button> : <span />}</div>)}</dl></>}{p.estado === 'aprobada' && <div><button disabled={ocupado} onClick={() => hacer(() => rpc('volver_a_revision', { p_id: p.id }))}>Volver a revisión</button></div>}<Mal>{error}</Mal></section>}
    {(p.estado === 'rechazada' || p.estado === 'observada') && <section className="card stackv"><h3>{p.estado === 'rechazada' ? 'Pago rechazado' : 'Esperando la corrección del cliente'}</h3><p>Mensaje al cliente: {p.mensaje}</p>{p.estado === 'rechazada' && <div><button onClick={() => hacer(() => rpc('volver_a_revision', { p_id: p.id }))}>Volver a revisión</button></div>}<Mal>{error}</Mal></section>}
    {modo === 'editar' && <Editar p={p} cerrar={() => setModo('')} />}
    <div className="two"><section className="card stackv"><h3>Documento original</h3>{p.documentos.filter(x => x.tipo === 'origen').map(x => <Archivo key={x.id} d={x} codigo={p.codigo} />)}</section>
      <section className="card stackv"><h3>Datos leídos</h3>{p.leyendo && !i.corregido && <p className="s">Leyendo el documento…</p>}<dl className="kv">{[...CAMPOS, ...CAMPOS_CARTA].filter(([k]) => d[k] || ['beneficiary', 'account', 'swift'].includes(k)).map(([k, n]) => { const v = k === 'holderType' ? TITULAR[d.holderType ?? 'dudoso'] : d[k], l = i.lectura?.[k] ?? ''; return <div key={k} style={{ gridTemplateColumns: 'minmax(0,1fr)' }}><dt>{n}</dt><dd>{k !== 'holderType' && i.lectura && limpio(l) !== limpio(d[k]) && <span className="was">{l || '(vacío)'}</span>}{v || 'Falta'}</dd></div> })}</dl></section></div>
    {d.beneficiary && d.holderType === 'empresa' && <FichaKyc k={i.kyc} estado={kyc} buscar={() => buscarKyc(true)} />}
    {conEquipo(yo) && p.carta_en && <Pasos p={p} />}
    <Historia p={p} /></>
  return <Marco volver={() => history.length > 1 ? history.back() : ir('operaciones')} izq={izq} der={der} />
}
/** Antes de aprobar: si al cliente le alcanza. Aparece solo si se le lleva cuenta corriente. */
function SaldoCliente({ p }: { p: Detalle }) {
  const { ir } = useApp(), [s, setS] = useState<{ saldo: number; total: number | null; cupo_libre: number; usada: boolean } | null>(null)
  useEffect(() => { let v = true; rpc<any>('saldo_para_pago', { p_pago: p.id }).then(x => v && setS(x), () => {}); return () => { v = false } }, [p.id, p.version])
  if (!s?.usada) return null
  const queda = s.total == null ? null : s.saldo - s.total
  return <section className={queda != null && queda < 0 ? 'alert' : 'card'} style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}><span><strong style={{ fontWeight: 600 }}>{queda == null ? `Saldo de ${p.cliente}: ${fmt(s.saldo, 'USD')}` : queda < 0 ? `A ${p.cliente} le faltan ${fmt(-queda, 'USD')} para cubrir este pago` : `Con este pago, a ${p.cliente} le quedan ${fmt(queda, 'USD')}`}</strong><br />{queda != null && <span style={{ fontSize: 14 }}>Saldo {fmt(s.saldo)}. Falta restar tu comisión.{s.cupo_libre > 0 && ` Tiene un cupo sin comisión de ${fmt(s.cupo_libre)}.`}</span>}</span><button className="sm" onClick={() => ir('cta/' + p.cliente_id)}>Ver cuenta</button></section>
}
const Marco = ({ izq, der, volver }: { izq: React.ReactNode; der: React.ReactNode; volver: () => void }) => <div className="board one1 open"><div id="det" className="stackv"><button className="bk" onClick={volver}>Volver</button><div className="dl">{izq}</div><div className="dr stackv">{der}</div></div></div>
const Historia = ({ p }: { p: Detalle }) => <section className="card stackv"><h3>Historial</h3><ul className="log">{p.historial.map((h, k) => <li key={k}>{momento(h.en)}, {h.quien}: {h.accion}{h.interno && ' (solo lo ves vos)'}</li>)}</ul></section>

function Editar({ p, cerrar }: { p: Detalle; cerrar: () => void }) {
  const [v, setV] = useState<Datos>({ ...p.datos }), [m, setM] = useState(fmt(p.monto)), [mo, setMo] = useState(p.moneda), { ocupado, error, setError, hacer } = useAccion()
  return <section className="card stackv"><h3>Modificar los datos</h3>{p.estado === 'aprobada' && <p className="bad">El pago ya está aprobado. Si lo modificás, vuelve a Por aprobar.</p>}<div className="fields"><div><label htmlFor="d_m">Monto</label><input id="d_m" inputMode="decimal" value={m} onChange={e => setM(e.target.value)} /></div><div><label htmlFor="d_mo">Moneda</label><select id="d_mo" value={mo} onChange={e => setMo(e.target.value)}><option>USD</option><option>EUR</option></select></div>
    {[...CAMPOS, ...CAMPOS_CARTA].map(([k, n]) => <div className="w" key={k}><label htmlFor={'d_' + k}>{n}</label>{k === 'holderType' ? <select id={'d_' + k} value={v.holderType ?? 'dudoso'} onChange={e => setV({ ...v, holderType: e.target.value as any })}>{Object.entries(TITULAR).map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select> : <input id={'d_' + k} autoComplete="off" maxLength={400} value={v[k] ?? ''} onChange={e => setV({ ...v, [k]: e.target.value })} />}</div>)}</div>
    <Mal>{error}</Mal><div className="row"><button className="go" disabled={ocupado} onClick={() => { const n = leerMonto(m); if (!n) return setError('Escribí un monto válido.'); hacer(() => rpc('modificar_pago', { p_id: p.id, p_monto: n, p_moneda: mo, p_datos: v }), 'Datos guardados').then(ok => ok && cerrar()) }}>Guardar datos</button><button onClick={cerrar}>Cancelar</button></div></section>
}
function FichaKyc({ k, estado, buscar }: { k: Kyc | null; estado: string; buscar: () => void }) {
  return <section className="card stackv"><Entre><h3>KYC de la empresa</h3>{k && <span className={'tag ' + NIVEL[k.nivel][1]}>{NIVEL[k.nivel][0]}</span>}</Entre>
    {estado === 'buscando' ? <p className="s">Buscando información de la empresa…</p> : k ? <><p>{k.resumen}</p><dl className="kv">{KF.map(([a, n]) => <div key={a} style={{ gridTemplateColumns: '8em minmax(0,1fr)' }}><dt>{n}</dt><dd style={{ fontWeight: 400 }}>{k[a] || 'No encontrado'}</dd></div>)}</dl>{k.alertas.map((a, x) => <div key={x} className="alert">{a}</div>)}
      {k.fuentes.length ? <div className="s"><strong>Fuentes</strong><ul className="log">{k.fuentes.map(f => <li key={f.url}><a href={f.url} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit', overflowWrap: 'anywhere' }}>{f.titulo}</a></li>)}</ul></div> : <p className="s">La búsqueda no devolvió fuentes: verificalo a mano.</p>}<p className="s">Buscado el {momento(k.en)}.</p></> : <Mal>{estado}</Mal>}
    <p className="s">Es una búsqueda web. No reemplaza la consulta en las listas oficiales, como la de <a href="https://sanctionssearch.ofac.treas.gov/" target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>OFAC</a>.</p>{estado !== 'buscando' && <div><button className="sm" onClick={buscar}>{k ? 'Buscar de nuevo' : 'Buscar'}</button></div>}</section>
}
