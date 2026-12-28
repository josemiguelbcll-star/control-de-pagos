import { useEffect, useRef, useState } from 'react'
import { ACEPTA, Falla, preparar, rpc, servidor, subir } from '../lib/api'
import { leerMonto } from '../lib/formato'
import type { Detalle } from '../lib/tipos'
import { CampoMonto, Mal, useApp } from '../ui'

export function NuevoPago({ corrige }: { corrige?: string }) {
  const { yo, ir, avisar, refrescar, cuentas } = useApp(), [archivos, setArchivos] = useState<File[]>([]), [texto, setTexto] = useState(''), [moneda, setMoneda] = useState('USD'), [final, setFinal] = useState(''), [error, setError] = useState(''), [paso, setPaso] = useState(''), [viejo, setViejo] = useState<Detalle | null>(null)
  const enviando = useRef(false)
  useEffect(() => { if (corrige) rpc<Detalle>('ver_pago', { p_id: corrige }).then(setViejo, e => setError(e.message)) }, [corrige])
  const tomar = async (l: FileList | null) => { if (!l?.length) return; setError(''); try { const n = await Promise.all([...l].map(preparar)); setArchivos(a => { if (a.length + n.length > 5) setError('Podés subir hasta 5 archivos.'); return [...a, ...n].slice(0, 5) }) } catch (e) { setError(e instanceof Falla ? e.message : 'No se pudo abrir el archivo.') } }
  const enviar = async () => {
    const n = leerMonto(texto); if (enviando.current) return
    if (!archivos.length) return setError('Subí la proforma o los datos bancarios.'); if (!n) { document.getElementById('monto')?.focus(); return setError('Escribí el monto a pagar.') }
    enviando.current = true; setError('')
    try {
      const docs = []; for (const [i, f] of archivos.entries()) { setPaso(archivos.length > 1 ? `Subiendo ${i + 1} de ${archivos.length}…` : 'Subiendo…'); docs.push(await subir(f, yo.id)) }
      setPaso('Enviando…'); const r = await rpc<{ id: string; codigo: string }>('enviar_pago', { p_monto: n, p_moneda: moneda, p_documentos: docs, p_final: final || null, p_reemplaza: corrige ?? null })
      servidor('leer', { id: r.id }).catch(console.error) // si falla, la lectura arranca cuando el administrador lo abre
      avisar(`Pago enviado. ${r.codigo} quedó ${yo.rol === 'final' ? 'en revisión' : 'en aprobación'}.`); await refrescar(); ir('operaciones')
    } catch (e) { setError(e instanceof Falla ? e.message : 'No se pudo enviar. Probá de nuevo.') }
    enviando.current = false; setPaso('')
  }
  const svg = (d: string, c = false) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} />{c && <circle cx="12" cy="13" r="3.5" />}</svg>
  return <div className="one"><div className="head"><h2>{corrige ? `Corregir ${viejo?.codigo ?? ''}` : 'Nuevo pago'}</h2></div>
    {viejo?.mensaje && <div className="alert block" style={{ marginBottom: 16 }}><strong>Te devolvieron el pago</strong>{viejo.mensaje}</div>}
    <section className="card stackv"><h3>Proforma o datos bancarios</h3>
      {archivos.map((f, i) => <div className="got" key={i}><Mini f={f} /><strong>{f.name}</strong><button disabled={!!paso} onClick={() => setArchivos(archivos.filter((_, k) => k !== i))}>Quitar</button></div>)}
      {!archivos.length ? <div className="pickers"><label className="pk">{svg('M4 8h3l2-3h6l2 3h3v11H4z', true)}Sacar foto<input type="file" accept="image/*" capture="environment" onChange={e => { tomar(e.target.files); e.target.value = '' }} /></label><label className="pk">{svg('M12 16V4M7 9l5-5 5 5M4 15v5h16v-5')}Subir archivo<input type="file" multiple accept={ACEPTA} onChange={e => { tomar(e.target.files); e.target.value = '' }} /></label></div>
        : archivos.length < 5 && !paso && <label className="alt">Agregar otro archivo<input type="file" multiple accept={ACEPTA} onChange={e => { tomar(e.target.files); e.target.value = '' }} /></label>}
      <h3 style={{ marginTop: 8 }}><label htmlFor="monto" style={{ font: 'inherit' }}>Monto a pagar</label></h3><CampoMonto id="monto" grande texto={texto} setTexto={t => { setTexto(t); setError('') }} moneda={moneda} setMoneda={setMoneda} />
      {!corrige && yo.rol === 'cliente' && cuentas.length > 0 && <div><label htmlFor="n_f">¿Para cuál de tus clientes? (opcional)</label><select id="n_f" value={final} onChange={e => setFinal(e.target.value)}><option value="">Es mío o no tiene cuenta</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></div>}
      <Mal>{error}</Mal><button className="go full" disabled={!!paso} onClick={enviar}>{paso || 'Enviar pago'}</button>{corrige && <button className="full" onClick={() => ir('operaciones/' + corrige)}>Cancelar</button>}
    </section></div>
}
function Mini({ f }: { f: File }) {
  const [u, setU] = useState(''); useEffect(() => { if (!f.type.startsWith('image/')) return; const x = URL.createObjectURL(f); setU(x); return () => URL.revokeObjectURL(x) }, [f])
  return u ? <img src={u} alt="Vista previa" /> : <i>{(f.name.split('.').pop() ?? '').toUpperCase().slice(0, 4)}</i>
}
