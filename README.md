# Control de pagos

Aplicación para recibir proformas, aprobar pagos internacionales, emitir la carta de pago, que el cliente la confirme y subir el SWIFT. El SWIFT se carga directo, sin lectura automática. Tres usuarios: administrador, cliente y cliente final.

La app **no mueve dinero**: prepara, controla y registra.

## Probarla en tu computadora

Necesita Node 22 o más nuevo.

```
npm install
npm run demo
```

Abrí http://localhost:5173. Los usuarios de ejemplo aparecen en la terminal. Los datos son ficticios y se borran al cerrar. Para leer documentos de verdad, definí antes `ANTHROPIC_API_KEY`.

## Ponerla en marcha

**1. Supabase.** Creá un proyecto nuevo, separado de cualquier otro. Conviene un plan pago: incluye copias de seguridad diarias.

```
npx supabase login
npx supabase link --project-ref TU-PROYECTO
npx supabase db push
npx supabase config push
npx supabase secrets set ANTHROPIC_API_KEY=...
npx supabase functions deploy servidor
```

`config push` desactiva el registro abierto y activa la verificación en dos pasos. Confirmalo en Authentication: "Allow new users to sign up" tiene que estar apagado.

En la consola de Claude, un administrador tiene que habilitar la búsqueda web para que funcione el KYC. Poné también un límite de gasto mensual.

**2. Tu usuario.** Pide la URL y la clave secreta del proyecto (Settings, API Keys). No la guardes en ningún archivo.

```
npm run crear-admin
```

**3. Vercel.** Importá el repositorio y cargá `VITE_SUPABASE_URL` y `VITE_SUPABASE_KEY` (la clave **publicable**, nunca la secreta). Después, en Supabase, limitá la función a tu dominio:

```
npx supabase secrets set ORIGEN=https://tu-dominio.com
```

**4. Verificar.** Revisa desde afuera que nadie sin sesión pueda leer ni crear nada.

```
VITE_SUPABASE_URL=... VITE_SUPABASE_KEY=... npm run verificar
```

**5. Primer ingreso.** Entrá con la contraseña temporal, configurá la verificación en dos pasos y elegí tu contraseña. En Pendientes, abrí "Tus sociedades y cuentas" y completá cómo figura cada cuenta en la carta.

## Antes de invitar clientes

- [ ] Consultar con un abogado y con el banco si pagar proformas de terceros exige licencia o registro.
- [ ] Cargar documentos ya pagados, de distintos países y formatos, y comparar cada lectura con el original. La especificación propone 50.
- [ ] Probar en un iPhone y en un Android: cámara, subida, carta y descarga del SWIFT.
- [ ] Restaurar una copia de seguridad en un proyecto de prueba. La base no incluye los archivos: hay que copiarlos aparte.
- [ ] Empezar con dos o tres clientes.

## Cómo está armada

| Carpeta | Qué tiene |
|---|---|
| `supabase/migrations` | Tablas, permisos y todas las reglas. Es lo que decide quién ve y quién hace qué |
| `supabase/functions` | Ingreso, cuentas, lectura de documentos, comparación del SWIFT y KYC |
| `src` | Pantallas |
| `dev` | Entorno local, solo para pruebas |
| `pruebas` | Pruebas de permisos, estados, lectura y advertencias |

- El navegador no lee ni escribe tablas. Solo llama a funciones de la base, y cada una valida sesión, rol y estado.
- El modelo de IA solo transcribe documentos. Comparar, validar y aprobar lo hacen reglas fijas y una persona.
- Cuenta, SWIFT/BIC e importe se leen dos veces. Si no coinciden, se marcan. En un SWIFT, frenan el cierre.
- El historial solo se agrega: la base rechaza editarlo o borrarlo.

```
npm test                  # reglas y permisos
npm run test:pantallas    # recorrido en el navegador, con npm run demo abierto (Python y Playwright)
```

## Tareas del administrador del sistema

- **Se perdió el celular con el segundo factor:** en Supabase, Authentication, Users, abrí tu usuario y quitá el factor. Al entrar, se configura uno nuevo.
- **Cambiar de modelo:** `npx supabase secrets set ANTHROPIC_MODEL=...`. Por defecto usa `claude-sonnet-5-6`.

## Lo que todavía no incluye

- Avisos fuera de la app (celular, correo o WhatsApp).
- Consulta automática de listas oficiales de sanciones. El KYC es una búsqueda web: la consulta oficial se hace a mano.
- Usuario operador separado, segunda aprobación por monto, límites por cliente y varios usuarios por cliente.
- Cuenta corriente, comisiones y reportes por comprador.
