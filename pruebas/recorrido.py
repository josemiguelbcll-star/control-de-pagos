# Recorrido completo en el navegador contra la demo local (npm run demo).  python3 pruebas/recorrido.py
import base64, hashlib, hmac, re, struct, time, sys, os
from playwright.sync_api import sync_playwright
URL='http://localhost:'+os.environ.get('PUERTO_WEB','5173'); K='demo-clave-2026'; T=os.environ.get('SALIDA','/tmp/rec'); os.makedirs(T,exist_ok=True)
def totp(s):
    k=base64.b32decode(s); h=hmac.new(k,struct.pack('>Q',int(time.time()//30)),hashlib.sha1).digest(); o=h[19]&15; return '%06d'%((struct.unpack('>I',h[o:o+4])[0]&0x7fffffff)%10**6)
PDF=b'%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]>>endobj\ntrailer<</Root 1 0 R>>'
open(T+'/proforma.pdf','wb').write(PDF); open(T+'/swift.pdf','wb').write(PDF+b'swift'); open(T+'/swift-mal.pdf','wb').write(PDF+b'mal')
errs=[]; n=0
with sync_playwright() as p:
    b=p.chromium.launch()
    def persona(movil=True):
        c=b.new_context(viewport={'width':390,'height':844} if movil else {'width':1280,'height':860},is_mobile=movil,has_touch=movil,accept_downloads=True,permissions=['clipboard-read','clipboard-write']); g=c.new_page(); g.set_default_timeout(9000)
        g.on('pageerror',lambda e:errs.append(str(e))); g.on('console',lambda m:errs.append(m.text) if m.type=='error' else None); g.goto(URL); return g
    def B(g,t,i=0): g.get_by_role('button',name=t,exact=True).nth(i).click()
    def foto(g,t):
        global n; n+=1; g.wait_for_timeout(250); g.screenshot(path=f'{T}/{n:02d}-{t}.png'); w=g.evaluate('document.documentElement.scrollWidth'); v=g.viewport_size['width']; assert w<=v,(t,w)
    def entrar(g,u,k=K): g.fill('#l_u',u); g.fill('#l_c',k); B(g,'Ingresar')
    def ve(g,t): g.get_by_text(t).first.wait_for()
    def espera(g): g.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); g.wait_for_timeout(500)
    ok=lambda t:print('ok ',t)
    # cliente final carga
    f=persona(); entrar(f,'ferreteria.demo','mala-mala-mala'); ve(f,'Usuario o contraseña incorrectos'); entrar(f,'ferreteria.demo'); ve(f,'Mis operaciones'); B(f,'Nuevo pago'); f.set_input_files('input[type=file]:not([capture])',T+'/proforma.pdf'); B(f,'Enviar pago'); ve(f,'Escribí el monto a pagar'); f.fill('#monto','5.535,00'); ve(f,'cinco mil quinientos treinta y cinco'); foto(f,'final-nuevo'); B(f,'Enviar pago'); ve(f,'OP-101'); ok('el cliente final carga un pago')
    # cliente lo envía y carga uno propio
    c=persona(); entrar(c,'importadora.demo'); ve(c,'OP-101'); foto(c,'cliente-lista'); c.get_by_role('button',name=re.compile('^Novedades')).click(); ve(c,'Ferretería Demo cargó un pago'); foto(c,'cliente-novedades'); c.get_by_text('Ferretería Demo cargó un pago').click(); B(c,'Enviar a aprobación'); ve(c,'El pago está en aprobación'); ok('el cliente lo revisa desde la novedad y lo envía')
    # admin: segundo factor
    a=persona(False); entrar(a,'admin'); a.get_by_text('No puedo escanear').click(); s=a.locator('details strong').inner_text(); a.fill('#t_c','000000'); B(a,'Verificar'); ve(a,'El código no es correcto'); a.fill('#t_c',totp(s)); B(a,'Verificar'); ve(a,'OP-101'); ok('el administrador configura el segundo factor'); foto(a,'admin-lista')
    a.get_by_text('OP-101').click(); ve(a,'Primera vez que se paga'); ve(a,'KYC simulado'); foto(a,'admin-revision')
    # el cliente cambia el monto mientras el admin mira
    a.get_by_role('button',name='Aprobar',exact=True).click(); B(c,'Editar monto'); c.fill('#e_m','5536'); B(c,'Guardar monto'); ve(c,'Monto actualizado'); a.get_by_role('button',name='Sí, aprobar').click(); ve(a,'El pago cambió mientras lo mirabas'); ok('no aprueba si el monto cambió mientras miraba')
    ve(a,'Antes').__class__ if False else None; ve(a,'USD 5.536,00'); a.get_by_role('button',name='Aprobar',exact=True).click(); a.get_by_role('button',name='Sí, aprobar').click(); ve(a,'Lista, sin subir'); foto(a,'admin-aprobado'); ok('aprueba con advertencias a la vista')
    # sin cuenta elegida no se sube la carta; se puede cargar una nueva ahí mismo
    assert a.get_by_role('button',name='Copiar para el operador',exact=True).count()==0 and a.get_by_role('button',name='Subir al cliente',exact=True).is_disabled()
    a.get_by_text('Agregar o cambiar cuentas').click(); B(a,'Agregar cuenta'); a.fill('#sn_nueva','EMPRESA TRES LLC'); a.fill('#sc_nueva','Checking - *33'); B(a,'Guardar'); ve(a,'EMPRESA TRES LLC - Checking - *33'); foto(a,'admin-cuenta-nueva')
    a.get_by_label('Cuenta que paga').select_option(label='EMPRESA UNO LLC (Checking - *00)'); ve(a,'EMPRESA UNO LLC - Checking - *00'); a.reload(); ve(a,'EMPRESA UNO LLC - Checking - *00'); ok('elige y agrega la cuenta que paga desde la operación')
    espera(c); ve(c,'La carta de pago todavía no está subida'); B(a,'Subir al cliente'); ve(a,'la confirme.'); ve(a,'Se habilita cuando tu cliente confirme'); foto(a,'admin-espera-confirmacion')
    # el cliente pide una corrección y después confirma
    c.get_by_role('button',name=re.compile('^Operaciones')).click(); espera(c); ve(c,'1 espera tu respuesta'); foto(c,'cliente-aviso-carta'); B(c,'Revisar carta'); ve(c,'Revisá la carta de pago'); foto(c,'cliente-revisa-carta'); B(c,'Hay algo para corregir'); c.fill('#m_t','La cuenta que paga es otra'); B(c,'Enviar'); ve(c,'Lo que pediste')
    espera(a); ve(a,'pide corregir la carta'); foto(a,'admin-carta-observada'); B(a,'Corregir la carta'); B(a,'Subir al cliente'); ve(a,'la confirme.'); espera(c); B(c,'Está bien, confirmar'); ve(c,'¿Autorizás el pago de USD 5.536,00?'); c.get_by_role('alertdialog').scroll_into_view_if_needed(); foto(c,'cliente-autoriza'); B(c,'Sí, autorizar el pago'); ve(c,'Confirmaste la carta'); espera(a); ve(a,'Confirmada por Importadora Demo'); foto(a,'admin-confirmada'); ok('el cliente pide corregir la carta y después autoriza el pago')
    B(a,'Copiar para el operador'); ve(a,'Ya los copiaste'); t=a.evaluate('navigator.clipboard.readText()'); assert 'MONTO: USD 5,536.00' in t and 'Pagar desde: EMPRESA UNO' in t,t; ok('copia los datos para el operador')
    with c.expect_download() as d: B(c,'Descargar carta de pago')
    d.value.save_as(T+'/carta.pdf'); assert open(T+'/carta.pdf','rb').read(4)==b'%PDF'; foto(c,'cliente-ficha'); ok('la carta sale en PDF: '+d.value.suggested_filename)
    # el SWIFT se carga directo, con una confirmación, y se puede cambiar o quitar
    sw=lambda x: a.locator('.slot').nth(1).locator('input[type=file]').set_input_files(T+x)
    sw('/swift-mal.pdf'); ve(a,'¿Es el SWIFT de OP-101?'); foto(a,'admin-swift'); B(a,'No, volver'); sw('/swift-mal.pdf'); B(a,'Sí, subirlo'); ve(a,'Tu cliente ya lo ve'); espera(c); ve(c,'El SWIFT ya está subido'); B(a,'Quitar'); B(a,'Sí, quitarlo'); ve(a,'SWIFT quitado'); espera(c); ve(c,'Confirmaste la carta')
    sw('/swift.pdf'); B(a,'Sí, subirlo'); ve(a,'Tu cliente ya lo ve'); a.wait_for_timeout(2500); foto(a,'admin-swift-listo'); ok('sube, quita y vuelve a subir el SWIFT sin lectura')
    # el final no se entera hasta que se lo envían
    espera(f); f.get_by_text('OP-101').first.click(); ve(f,'Tu pago está programado'); assert f.get_by_text('Descargar SWIFT').count()==0; espera(c)
    c.get_by_role('button',name='Mis clientes').click(); ve(c,'Resumen general'); foto(c,'cliente-mis-clientes'); B(c,'Enviar SWIFT'); ve(c,'SWIFT: lo ve'); espera(f); ve(f,'La transferencia salió')
    with f.expect_download() as d: B(f,'Descargar SWIFT')
    d.value.save_as(T+'/s.pdf'); assert open(T+'/s.pdf','rb').read()==PDF+b'swift'; foto(f,'final-ficha'); ok('el cliente final descarga el SWIFT idéntico: '+d.value.suggested_filename)
    # devolver, corregir, rechazar, pendientes, exportar
    c.get_by_role('button',name='Nuevo pago').first.click(); c.set_input_files('input[type=file]:not([capture])',T+'/proforma.pdf'); c.fill('#monto','18450'); B(c,'Enviar pago'); ve(c,'OP-102')
    a.get_by_role('button',name=re.compile('^Pendientes')).click(); espera(a); ve(a,'Te falta 1 cosa'); foto(a,'admin-pendientes'); B(a,'Revisar'); ve(a,'ya se usó en OP-101'); B(a,'Devolver'); a.fill('#m_t','Falta la proforma firmada'); B(a,'Devolver'); ve(a,'Esperando la corrección'); espera(c); c.get_by_text('OP-102').first.click(); ve(c,'Falta la proforma firmada'); B(c,'Subir otro documento'); c.set_input_files('input[type=file]:not([capture])',T+'/proforma.pdf'); c.fill('#monto','100'); B(c,'Enviar pago'); ve(c,'quedó en aprobación'); ok('devolver y corregir')
    # el botón Actualizar trae lo nuevo, y avisa si no hay conexión
    c.get_by_role('button',name=re.compile('^Operaciones')).click(); B(c,'Actualizar'); ve(c,'Todo al día'); foto(c,'cliente-actualizar'); c.route('**/rest/v1/rpc/**',lambda r:r.abort()); B(c,'Actualizar'); ve(c,'No se pudo actualizar'); c.unroute('**/rest/v1/rpc/**'); B(c,'Actualizar'); ve(c,'Todo al día'); ok('botón Actualizar')
    # pegar un mensaje de WhatsApp en lugar de subir un archivo
    g=persona(); entrar(g,'andina.demo'); g.get_by_role('button',name='Nuevo pago').first.click(); foto(g,'pegar-opciones'); M='Hola, los datos:\nBeneficiary: Muestra Tools Co\nAccount: \u200e3901 0000 1234 5678 901\nSWIFT: EXMPCN22XXX\nMonto 7.000 dólares'
    g.evaluate('t=>navigator.clipboard.writeText(t)','Hola, después te paso'); B(g,'Pegar de WhatsApp'); g.fill('#monto','7000'); B(g,'Enviar pago'); ve(g,'no aparece un número de cuenta'); B(g,'Quitar mensaje')
    g.evaluate('t=>navigator.clipboard.writeText(t)',M); B(g,'Pegar de WhatsApp'); g.wait_for_function("document.querySelector('#n_m')?.value.includes('EXMPCN22XXX')"); foto(g,'pegar-mensaje'); B(g,'Enviar pago'); ve(g,'OP-103')
    a.get_by_role('button',name='Pagos',exact=True).click(); espera(a); a.get_by_text('OP-103').first.click(); a.locator('.mensaje').wait_for(); t=a.locator('.mensaje').inner_text(); assert 'Account: 3901 0000' in t and 'EXMPCN22XXX' in t,t; foto(a,'admin-ve-mensaje')
    g.get_by_role('button',name='Nuevo pago').first.click(); g.evaluate("async()=>{const c=document.createElement('canvas');c.width=c.height=60;const b=await new Promise(r=>c.toBlob(r));await navigator.clipboard.write([new ClipboardItem({'image/png':b})])}"); B(g,'Pegar de WhatsApp'); ve(g,'Imagen de WhatsApp.png'); foto(g,'pegar-imagen'); ok('pega un mensaje o una imagen de WhatsApp y el administrador lo ve')
    # el listado: recorrido, búsqueda y Excel del cliente
    c.get_by_role('button',name=re.compile('^Operaciones')).click(); espera(c); ve(c,'2 operaciones'); r=c.locator('.ruta button'); assert r.count()==5; assert c.locator('.pago').count()==2; r.nth(4).click(); ve(c,'1 operación'); assert c.locator('.pago').count()==1; foto(c,'cliente-filtrado'); B(c,'Ver todos')
    c.fill('#f_q','ferreteria'); ve(c,'1 operación'); c.fill('#f_q','zzz'); ve(c,'Ningún pago coincide'); foto(c,'cliente-sin-resultados'); B(c,'Ver todos'); ve(c,'2 operaciones'); assert 'termina en' in c.locator('.pago').nth(1).inner_text()
    with c.expect_download() as d: B(c,'Excel')
    d.value.save_as(T+'/listado.xlsx'); B(c,'Primero los nuevos'); ve(c,'Primero los viejos'); assert 'OP-101' in c.locator('.pago').first.inner_text(); ok('recorrido, búsqueda y Excel del cliente')
    a.get_by_role('button',name='Pagos',exact=True).click(); espera(a); foto(a,'admin-lista-final'); a.set_viewport_size({'width':390,'height':844}); foto(a,'admin-lista-celular'); a.set_viewport_size({'width':1280,'height':860}); B(a,'Descargar')
    with a.expect_download() as d: B(a,'Descargar Excel')
    d.value.save_as(T+'/x.xlsx')
    with a.expect_download() as d: B(a,'Descargar PDF')
    d.value.save_as(T+'/x.pdf'); ok('Excel y PDF: '+d.value.suggested_filename)
    # cuenta corriente: el pago entró al confirmarse, y la comisión se carga a mano
    a.get_by_role('button',name='Cta. corriente',exact=True).click(); ve(a,'Falta 1 comisión'); a.get_by_text('Importadora Demo').first.click(); ve(a,'Falta cargar la comisión (1)'); ve(a,'5.571,00'); B(a,'Guardar comisión'); ve(a,'Escribí al menos una comisión'); a.get_by_label('Comisión, %').fill('0,5'); ve(a,'5.598,68'); B(a,'Guardar comisión'); ve(a,'0,50% (27,68)')
    B(a,'Cargar movimiento'); a.get_by_label('De dónde viene').select_option('Fondeo USA'); a.fill('#mv_x','70394'); B(a,'Cargar'); ve(a,'Pusiste 70.394,00 en “Costo fijo”'); foto(a,'admin-falta-monto'); a.fill('#mv_m','500'); B(a,'Cargar'); ve(a,'no pueden sumar'); a.fill('#mv_x',''); a.fill('#mv_m','200.000'); a.fill('#mv_p','0,9'); a.set_input_files('section input[type=file]',T+'/swift.pdf'); ve(a,'Se acreditan USD 198.200,00'); assert a.get_by_label('Habilita cables sin comisión').is_checked(); foto(a,'admin-cargar-ingreso'); B(a,'Cargar'); ve(a,'192.601,32')
    for ben,mo in [('Proveedor Uno Ltd','168200'),('Proveedor Dos Ltd','50000'),('Proveedor Tres Ltd','12000')]:
        B(a,'Cargar movimiento'); B(a,'Salió un pago'); a.get_by_label('Beneficiario').fill(ben); a.fill('#mv_m',mo); ve(a,'Falta la comisión: la podés'); B(a,'Cargar'); ve(a,ben)
    ve(a,'Falta cargar la comisión (3)'); ve(a,'1 operación entera y parte de Proveedor Dos Ltd'); B(a,'Usar en las más antiguas'); ve(a,'La comisión va sobre 20.000,00'); B(a,'Guardar comisión'); ve(a,'el cupo no le alcanza entero'); a.get_by_label('Comisión, %').nth(1).fill('0,5'); ve(a,'50.100,00'); a.get_by_label('Comisión, %').nth(2).fill('0,75'); ve(a,'12.125,00'); a.wait_for_timeout(2500); foto(a,'admin-comisiones'); a.set_viewport_size({'width':390,'height':844}); a.get_by_text('Falta cargar la comisión (3)').scroll_into_view_if_needed(); foto(a,'admin-comisiones-celular'); a.set_viewport_size({'width':1280,'height':860}); B(a,'Guardar 3 comisiones'); ve(a,'0,50% sobre 20.000,00'); ve(a,'Te debe') if False else ve(a,'El cliente te debe'); ve(a,'37.823,68')
    B(a,'Cargar movimiento'); B(a,'Ajuste'); a.get_by_label('Motivo').fill('Crédito por error'); a.fill('#mv_m','850'); B(a,'Cargar'); ve(a,'36.973,68'); a.wait_for_timeout(3000); foto(a,'admin-cuenta')
    B(a,'Descargar')
    for k in ['fecha','planilla']:
        a.select_option('#bj_o',k)
        with a.expect_download() as d: B(a,'Descargar Excel')
        d.value.save_as(T+f'/cuenta-{k}.xlsx')
    with a.expect_download() as d: B(a,'Descargar PDF')
    d.value.save_as(T+'/cuenta.pdf'); a.set_viewport_size({'width':390,'height':844}); foto(a,'admin-cuenta-celular'); a.set_viewport_size({'width':1280,'height':860}); assert c.get_by_text('Cta. corriente').count()==0; ok('cuenta corriente: '+d.value.suggested_filename)
    # cuentas
    a.get_by_role('button',name='Clientes',exact=True).click(); B(a,'Nuevo cliente'); a.fill('#k_n','Cliente Nuevo'); a.fill('#k_u','cliente.nuevo'); B(a,'Generar'); k=a.input_value('#k_c'); a.get_by_label('Puede sumar a sus propios clientes finales').check(); B(a,'Crear acceso'); ve(a,'Acceso creado'); foto(a,'admin-cuentas'); g=persona(); entrar(g,'cliente.nuevo',k); ve(g,'Elegí tu contraseña'); g.fill('#c_n','clave-propia-1'); g.fill('#c_r','clave-propia-1'); B(g,'Guardar contraseña'); ve(g,'Todavía no cargaste ningún pago'); g.get_by_role('button',name='Mis clientes',exact=True).click(); foto(g,'cliente-nuevo-clientes'); ve(a,'Quitar permiso'); ok('cliente nuevo: primer ingreso con clave propia')
    B(a,'Suspender acceso'); ve(a,'Suspendido'); espera(g); ve(g,'Ingresá'); ok('suspender lo saca en el momento')
    b.close()
print('errores de consola:',[e for e in errs if '400' not in e and '401' not in e and 'ERR_FAILED' not in e and 'Failed to fetch' not in e])
