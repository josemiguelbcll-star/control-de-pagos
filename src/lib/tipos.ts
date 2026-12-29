export type Rol = 'admin' | 'cliente' | 'final' | 'equipo'
/** Lo que el administrador le habilita a cada persona de su equipo. */
export type Permisos = Record<'aprueba' | 'transfiere' | 'sigue' | 'cliente' | 'kyc' | 'saldos', boolean>
export type Equipo = { admin: string; aprueba: string[]; transfiere: string[]; admin_aprueba: boolean }
export type Estado = 'por_enviar' | 'corregir' | 'en_revision' | 'observada' | 'aprobada' | 'carta' | 'cerrada' | 'incidente' | 'rechazada'
export type Yo = { id: string; rol: Rol; nombre: string; usuario: string; puede_abrir: boolean; debe_cambiar: boolean; segundo_factor: boolean; de: string | null; permisos?: Permisos; equipo?: Equipo }
export type Datos = Record<'beneficiary' | 'address' | 'street' | 'city' | 'province' | 'country' | 'bank' | 'bankAddress' | 'bankCity' | 'bankCountry' | 'account' | 'swift' | 'bankCode' | 'intermediary' | 'ref', string> & { holderType?: 'empresa' | 'persona' | 'dudoso' }
export type Pago = {
  id: string; codigo: string; num: number; monto: number; moneda: string; estado: Estado; beneficiario: string; ref: string; leyendo: boolean; plaza?: string; cuenta?: string
  cargado: string; recibido?: string | null; aprobado: string | null; carta_en: string | null; swift_en: string | null
  final_id?: string | null; final?: string | null; ver_carta?: boolean; ver_swift?: boolean; hay_carta?: boolean; carta_ok?: string | null; carta_ok_por?: string; carta_obs?: string; hay_swift?: boolean
  cliente_id?: string; cliente?: string; titular?: string; eliminado?: string | null; eliminado_por?: string | null; sociedad_id?: string | null; fecha_envio?: string | null; version?: number; swift_estado?: string | null
  falta_fondos?: boolean; fondos_ok?: string | null; ok_por?: string | null; falta_visto?: boolean; visto?: string | null; visto_por?: string | null; enviada?: string | null; enviada_por?: string | null; problema?: string; sin_fondos?: boolean; nota_equipo?: string; sociedad?: string | null; sociedad_cuenta?: string | null; anita?: string | null
}
export type Documento = { id: string; tipo: 'origen' | 'carta' | 'swift'; nombre: string; ruta: string; mime: string; subido: string; publicado: boolean }
export type CartaDatos = { codigo: string; empresa: string; secciones: { titulo: string; filas: [string, string | null][] }[] }
export type Comparacion = { campo: string; esperado: string; leido: string; ok: boolean }[]
export type Kyc = { nivel: 'consistente' | 'revisar' | 'riesgo' | 'sin_datos'; resumen: string; alertas: string[]; fuentes: { url: string; titulo: string }[]; en: string } & Record<'registro' | 'constitucion' | 'direccion' | 'actividad' | 'web' | 'sanciones', string>
export type Interno = {
  lectura: (Record<string, string> & { total: any }) | null; dudas: string[]; lectura_estado: 'pendiente' | 'leyendo' | 'ok' | 'error'; lectura_error: string; corregido: boolean; demorada: boolean
  monto_antes: number | null; moneda_antes: string | null; monto_por: string | null; swift: (Record<string, any> & { comparacion: Comparacion }) | null; swift_estado: 'leyendo' | 'error' | 'coincide' | 'difiere' | null; swift_demorado: boolean | null
  carta_propia: { doc: string; estado: 'leyendo' | 'error' | 'coincide' | 'difiere'; inicio: string; comparacion?: Comparacion } | null; copiado: string | null; faltas: string[]; kyc: Kyc | null
  antecedentes: { pagos_previos: number; misma_cuenta: number; pagado: number; duplicados: string[]; mismo_archivo: string[] }
}
export type Detalle = Pago & { datos: Datos; mensaje: string; mensaje_final: string; carta: CartaDatos | null; documentos: Documento[]; historial: { en: string; quien: string; accion: string; interno: boolean }[]; interno?: Interno; copiado?: string | null; otra_cuenta?: boolean; kyc?: Kyc | null }
export type Cuenta = { id: string; rol: Rol; cliente_id: string | null; nombre: string; contacto: string; usuario: string; puede_abrir: boolean; activo: boolean; debe_cambiar: boolean; bloqueado: boolean; ultimo_ingreso: string | null; sin_acceso: boolean; operaciones: number; permisos?: Permisos | null; anita?: string | null; historial: { en: string; quien: string; accion: string }[] }
export type Novedad = { id: number; pago_id: string; codigo: string; titulo: string; detalle: string; en: string; leida: boolean; abre: boolean; beneficiario: string; monto: number; moneda: string }
export type Sociedad = { id: string; nombre: string; cuenta: string; activa: boolean }

// ---------- cuenta corriente (solo administrador) ----------
export type Clase = 'ingreso' | 'cable' | 'ajuste'
export type Movimiento = { id: string; fecha: string; clase: Clase; concepto: string; nota: string; pago_id: string | null; codigo: string | null; moneda_pago: string | null; monto: number; pct: number; comision: number; fijo: number; neto: number; cupo: number; cupo_usado: number; falta: boolean; caido: boolean; comprobante: { ruta: string; nombre: string; mime: string } | null; anulado: string | null; anulado_motivo: string; editado: string | null; saldo: number }
export type Fuera = { id: string; codigo: string; beneficiario: string; monto: number; moneda: string; fecha: string | null }
export type CuentaCte = { id: string; nombre: string; fijo: number; fijo_hasta: number; cerrada_hasta: string | null; saldo: number; cupo_libre: number; fuera: Fuera[]; movimientos: Movimiento[] }
export type ResumenCta = { id: string; nombre: string; saldo: number; faltan: number; fuera: number; ultimo: string | null }
