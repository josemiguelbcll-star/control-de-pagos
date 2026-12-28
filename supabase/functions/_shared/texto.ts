// Excel y Word a texto. Los PDF y las fotos van directo al modelo, sin pasar por acá.
import { Buffer } from 'node:buffer'
import mammoth from 'npm:mammoth@1.8.0'
import * as XLSX from 'npm:@e965/xlsx@0.20.3'
import type { Archivo } from './lectura.ts'

export async function textoDe(a: Archivo): Promise<string> {
  const ext = a.nombre.split('.').pop()?.toLowerCase()
  if (ext === 'docx') return (await mammoth.extractRawText({ buffer: Buffer.from(a.bytes) })).value
  if (ext === 'xlsx' || ext === 'xls') { const w = XLSX.read(a.bytes, { type: 'array' }); return w.SheetNames.slice(0, 6).map((n: string) => `Hoja ${n}\n${XLSX.utils.sheet_to_csv(w.Sheets[n], { blankrows: false })}`).join('\n\n') }
  if (ext === 'txt' || ext === 'csv') return new TextDecoder().decode(a.bytes)
  throw new Error('Este formato no se puede leer automáticamente.')
}
