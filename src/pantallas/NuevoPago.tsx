import { useEffect, useRef, useState } from 'react'
import { ACEPTA, Falla, limpiarMensaje, loCopiado, mensajeAArchivo, preparar, rpc, servidor, subir } from '../lib/api'
import { leerMonto } from '../lib/formato'
import type { Detalle } from '../lib/tipos'
import { CampoMonto, Mal, useApp } from '../ui'

export function NuevoPago({ corrige }: { corrige?: string }) {
  const { yo, ir, avisar, refrescar, cuentas } = useApp(), [archivos, setArchivos] = useState<File[]>([]), [texto, setTexto] = useState(''), [moneda, setMoneda] = useState('USD'), [final, setFinal] = useState(''), [error, setError] = useState(''), [paso, setPaso] = useState(''), [viejo, setViejo] = useState<Detalle | null>(null), [msj, setMsj] = useState<string | null>(null), caja = useRef<HTMLTextAreaElement>(null)
  const enviando = useRef(false)
  useEffect(() => { if (corrige) rpc<Detalle>('ver_pago', { p_id: corrige }).then(setViejo, e => setError(e.message)) }, [corrige])
  const tomar = async (l: FileList | File[] | null) => { if (!l?.length) return; setError(''); try { const n = await Promise.all([...l].map(preparar)); setArchivos(a => { const max = msj ? 4 : 5; if (a.length + n.length > max) setError('Podés subir hasta 5 archivos.'); return [...a, ...n].slice(0, max) }) } catch (e) { setError(e instanceof Falla ? e.message : 'No se pudo abrir el archivo.') } }
  const pegar = async () => {
    setError(''); const c = await loCopiado()
    if (c instanceof File) return tomar([c])
    setMsj((c ?? '').slice(0, 20000)); setTimeout(() => caja.current?.focus({ preventScroll: !!c }))
  }
  const enviar = async () => {
    const m = limpiarMensaje(msj ?? '')
    const n = leerMonto(texto); if (enviando.current) return
    if (!archivos.length && !m) return setError(msj === null ? 'Subí la proforma o los datos bancarios.' : 'Pegá el mensaje con los datos bancarios.')
    if (!archivos.length && m.replace(/\D/g, '').length < 6) return setError('En el mensaje no aparece un número de cuenta. Copialo completo, o agregá la proforma.')
    if (!n) { document.getElementById('monto')?.focus(); return setError('Escribí el monto a pagar.') }
    enviando.current = true; setError('')
    try {
      const docs = [], todo = m ? [...archivos, mensajeAArchivo(m)] : archivos; for (const [i, f] of todo.entries()) { setPaso(todo.length > 1 ? `Subiendo ${i + 1} de ${todo.length}…` : 'Subiendo…'); docs.push(await subir(f, yo.id)) }
      setPaso('Enviando…'); const r = await rpc<{ id: string; codigo: string }>('enviar_pago', { p_monto: n, p_moneda: moneda, p_documentos: docs, p_final: final || null, p_reemplaza: corrige ?? null })
      servidor('leer', { id: r.id }).catch(console.error) // si falla, la lectura arranca cuando el administrador lo abre
      avisar(`Pago enviado. ${r.codigo} quedó ${yo.rol === 'final' ? 'en revisión' : 'en aprobación'}.`); await refrescar(); ir('operaciones')
    } catch (e) { setError(e instanceof Falla ? e.message : 'No se pudo enviar. Probá de nuevo.') }
    enviando.current = false; setPaso('')
  }
  const svg = (d: string, c = false) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} />{c && <circle cx="12" cy="13" r="3.5" />}</svg>
  return <div className="one"><div className="head"><h2>{corrige ? `Corregir ${viejo?.codigo ?? ''}` : 'Nuevo pago'}</h2></div>
    {viejo?.mensaje && <div className="alert block" style={{ marginBottom: 16 }}><strong>Te devolvieron el pago</strong>{viejo.mensaje}</div>}
    <section className="card stackv" onPaste={e => { const l = [...e.clipboardData.files]; if (l.length && !paso) { e.preventDefault(); tomar(l) } }}><h3>Proforma o datos bancarios</h3>
      {archivos.map((f, i) => <div className="got" key={i}><Mini f={f} /><strong>{f.name}</strong><button disabled={!!paso} onClick={() => setArchivos(archivos.filter((_, k) => k !== i))}>Quitar</button></div>)}
      {msj !== null && <div><label htmlFor="n_m">Mensaje de WhatsApp</label><textarea id="n_m" ref={caja} className="msj" maxLength={20000} disabled={!!paso} value={msj} placeholder="Mantené apretado acá y elegí Pegar" onChange={e => { setMsj(e.target.value); setError('') }} /><div className="row" style={{ justifyContent: 'space-between' }}><span className="s">{msj ? 'Revisá que esté completo.' : 'Copiá el mensaje en WhatsApp y pegalo acá.'}</span><button className="lk" disabled={!!paso} onClick={() => { setMsj(null); setError('') }}>Quitar mensaje</button></div></div>}
      {!archivos.length && msj === null ? <div className="pickers"><label className="pk">{svg('M4 8h3l2-3h6l2 3h3v11H4z', true)}Sacar foto<input type="file" accept="image/*" capture="environment" onChange={e => { tomar(e.target.files); e.target.value = '' }} /></label><label className="pk">{svg('M12 16V4M7 9l5-5 5 5M4 15v5h16v-5')}Subir archivo<input type="file" multiple accept={ACEPTA} onChange={e => { tomar(e.target.files); e.target.value = '' }} /></label><button className="pk pg" onClick={pegar}>{svg('M9 4h6v3H9zM9 5.500H5V21h14V5.500h-4M8.500 12h7M8.500 16h5')}Pegar de WhatsApp</button></div>
        : !paso && <div className="mas2">{archivos.length + (msj ? 1 : 0) < 5 && <label className="alt">{archivos.length ? 'Agregar otro archivo' : 'Agregar proforma o foto'}<input type="file" multiple accept={ACEPTA} onChange={e => { tomar(e.target.files); e.target.value = '' }} /></label>}{msj === null && archivos.length < 5 && <button className="lk" onClick={pegar}>Pegar de WhatsApp</button>}</div>}
      <h3 style={{ marginTop: 8 }}><label htmlFor="monto" style={{ font: 'inherit' }}>Monto a pagar</label></h3><CampoMonto id="monto" grande texto={texto} setTexto={t => { setTexto(t); setError('') }} moneda={moneda} setMoneda={setMoneda} />
      {!corrige && yo.rol === 'cliente' && cuentas.length > 0 && <div><label htmlFor="n_f">¿Para cuál de tus clientes? (opcional)</label><select id="n_f" value={final} onChange={e => setFinal(e.target.value)}><option value="">Es mío o no tiene cuenta</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></div>}
      <Mal>{error}</Mal><button className="go full" disabled={!!paso} onClick={enviar}>{paso || 'Enviar pago'}</button>{corrige && <button className="full" onClick={() => ir('operaciones/' + corrige)}>Cancelar</button>}
    </section></div>
}
function Mini({ f }: { f: File }) {
  const [u, setU] = useState(''); useEffect(() => { if (!f.type.startsWith('image/')) return; const x = URL.createObjectURL(f); setU(x); return () => URL.revokeObjectURL(x) }, [f])
  return u ? <img src={u} alt="Vista previa" /> : <i>{(f.name.split('.').pop() ?? '').toUpperCase().slice(0, 4)}</i>
}
