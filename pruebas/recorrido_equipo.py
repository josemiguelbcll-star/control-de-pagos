# Circuito con equipo, en el navegador, contra la demo local sin segundo factor (SIN_2FA=1 npm run demo).  python3 pruebas/recorrido_equipo.py
import os, re
from playwright.sync_api import sync_playwright
URL='http://localhost:5173'; K='demo-clave-2026'; T='/tmp/rec_eq'; os.makedirs(T,exist_ok=True); PDF=b'%PDF-1.4\n%'; errs=[]; n=0
for x in ['pro1','pro2','pro3','sw1','sw2','sw3']: open(f'{T}/{x}.pdf','wb').write(PDF+x.encode())
with sync_playwright() as p:
    b=p.chromium.launch()
    def persona(u,k=K,movil=True):
        c=b.new_context(viewport={'width':390,'height':844} if movil else {'width':1280,'height':860},is_mobile=movil,has_touch=movil,permissions=['clipboard-read','clipboard-write']); g=c.new_page(); g.set_default_timeout(9000)
        g.on('pageerror',lambda e:errs.append(str(e))); g.on('console',lambda m:errs.append(m.text) if m.type=='error' else None); g.goto(URL); g.fill('#l_u',u); g.fill('#l_c',k); B(g,'Ingresar'); return g
    def B(g,t,i=0): g.get_by_role('button',name=t,exact=True).nth(i).click()
    def M(g,t): g.locator('#menu button',has_text=t).click()
    def foto(g,t):
        global n; n+=1; g.wait_for_timeout(300); g.screenshot(path=f'{T}/{n:02d}-{t}.png'); w=g.evaluate('document.documentElement.scrollWidth'); assert w<=g.viewport_size['width'],(t,w)
    def ve(g,t):
        try: g.get_by_text(t).first.wait_for()
        except Exception: g.screenshot(path=T+'/falla.png',full_page=True); print('FALTA',t); raise
    def fin(g): g.locator('.dl').get_by_text('Terminada',exact=True).wait_for()
    def espera(g): g.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); g.wait_for_timeout(600)
    ok=lambda t:print('ok ',t)
    a=persona('admin',movil=False); c=persona('importadora.demo')
    def cargar(doc,monto): M(c,'Nuevo pago'); c.set_input_files('input[type=file]:not([capture])',f'{T}/{doc}.pdf'); c.fill('#monto',monto); B(c,'Enviar pago'); ve(c,'quedó en aprobación')
    def carta(op): # administrador aprueba y envía la carta; el cliente confirma
        M(a,'Pagos'); espera(a); a.get_by_text(op).first.click(); ve(a,'KYC simulado'); B(a,'Aprobar'); B(a,'Sí, aprobar'); ve(a,'Lista, sin subir'); assert 'EMPRESA' not in a.locator('.paper').first.inner_text(); B(a,'Subir al cliente'); ve(a,'la confirme.')
        M(c,'Operaciones'); espera(c); c.get_by_role('button',name='Revisar carta').first.click(); B(c,'Está bien, confirmar'); B(c,'Sí, autorizar el pago'); ve(c,'Confirmaste la carta')
    cargar('pro1','5000'); carta('OP-101'); espera(a); a.get_by_label(re.compile('Checking')).check(); B(a,'Usar esta cuenta'); ve(a,'Copiar para el operador'); assert a.get_by_text('Tu OK').count()==0; ok('sin equipo, el circuito es el de siempre')
    # suma a Fran y a Rodo
    M(a,'Usuarios'); ve(a,'Tu equipo'); clave={}
    for nom,per in [('Fran',['Aprueba las transferencias que tienen tu OK','Todos los pagos y en qué paso están','De qué cliente es cada pago, y su proforma']),('Rodo',['Hace las transferencias y sube el SWIFT'])]:
        B(a,'Agregar persona'); B(a,'Agregar'); ve(a,'Escribí el nombre'); a.fill('#k_n',nom); B(a,'Agregar'); ve(a,'Marcá al menos una'); [a.get_by_label(x,exact=True).check() for x in per]; a.fill('#k_u',nom.lower()); B(a,'Generar'); clave[nom]=a.input_value('#k_c'); a.get_by_label('Pedirle que la cambie').uncheck(); foto(a,'agregar-'+nom); B(a,'Agregar'); ve(a,'Acceso creado')
    foto(a,'usuarios'); a.set_viewport_size({'width':390,'height':844}); M(a,'Usuarios'); foto(a,'usuarios-celular'); a.set_viewport_size({'width':1280,'height':860}); fr=persona('fran',clave['Fran']); ve(fr,'No tenés nada por aprobar'); foto(fr,'fran-vacio'); ro=persona('rodo',clave['Rodo']); ve(ro,'No hay transferencias pendientes'); foto(ro,'rodo-vacio'); ok('agrega a Fran y a Rodo, y cada uno entra')
    assert fr.locator('#menu button').all_inner_texts()==['Por aprobar','Pagos'] and ro.locator('#menu button').all_inner_texts()==['Transferir','Hechas'],(fr.locator('#menu button').all_inner_texts())
    # ingreso, otro pago, y el OK
    M(a,'Cta. corriente'); a.get_by_text('Importadora Demo').first.click(); B(a,'Cargar movimiento'); a.fill('#mv_m','8000'); B(a,'Cargar'); ve(a,'Movimiento cargado')
    cargar('pro2','4000'); carta('OP-102'); M(a,'Pagos'); espera(a); foto(a,'admin-pagos'); M(a,'Pendientes'); ve(a,'Dinero disponible'); ve(a,'8.000,00'); foto(a,'admin-ok'); a.get_by_label(re.compile('OP-101')).check(); a.get_by_label(re.compile('OP-102')).check(); ve(a,'Le falta'); ve(a,'1.070,00'); foto(a,'admin-ok-falta'); B(a,'Avisarle que falta dinero'); ve(a,'Le avisamos'); espera(c); c.get_by_role('button',name=re.compile('^Novedades')).click(); ve(c,'Falta dinero para hacer tu transferencia'); foto(c,'cliente-falta-dinero')
    a.get_by_label(re.compile('OP-102')).uncheck(); ve(a,'Le queda'); a.set_viewport_size({'width':390,'height':844}); foto(a,'admin-ok-celular'); a.set_viewport_size({'width':1280,'height':860}); B(a,'Dar el OK a OP-101'); ve(a,'Ahora le toca a Fran'); ok('mira los fondos, avisa si falta y da el OK')
    # Fran devuelve, vuelve a tener OK y aprueba
    espera(fr); ve(fr,'OP-101'); foto(fr,'fran-por-aprobar'); B(fr,'Revisar'); ve(fr,'Aprobar transferencia'); assert fr.get_by_text('KYC').count()==0; foto(fr,'fran-ficha'); B(fr,'Devolver a Administrador'); fr.fill('#m_t','Confirmá la cuenta'); B(fr,'Devolver'); ve(fr,'Transferencia devuelta')
    espera(a); ve(a,'Fran la devolvió: Confirmá la cuenta'); foto(a,'admin-devuelta'); a.get_by_label(re.compile('OP-101')).check(); B(a,'Dar el OK a OP-101'); ve(a,'Ahora le toca a Fran'); M(fr,'Por aprobar'); espera(fr); B(fr,'Revisar'); assert not ro.get_by_text('OP-101').count(); B(fr,'Aprobar transferencia'); ve(fr,'Elegí de qué cuenta sale.'); fr.get_by_label(re.compile('Checking')).check(); foto(fr,'fran-elige-cuenta'); B(fr,'Aprobar transferencia, sale de Checking - *00'); ve(fr,'Ahora la transfiere Rodo'); M(fr,'Pagos'); foto(fr,'fran-pagos'); ok('Fran devuelve con motivo y después aprueba')
    # Rodo avisa un problema, se resuelve, transfiere y sube el SWIFT
    espera(ro); ve(ro,'Para hacer ahora'); assert ro.get_by_text('Importadora').count()==0; foto(ro,'rodo-lista'); ro.locator('.pie button').first.click(); ve(ro,'Datos para cargar la transferencia SWIFT'); ve(ro,'Falta la cuenta de Anita'); M(a,'Usuarios'); a.locator('.op',has_text='Importadora Demo').click(); a.fill('#k_a','1234'); foto(a,'cliente-anita'); B(a,'Guardar cambios'); ve(a,'Cambios guardados'); espera(ro); ve(ro,'Cargala en Anita, cuenta comitente'); foto(ro,'rodo-ficha'); B(ro,'Cambiar cuenta'); ro.get_by_label(re.compile('EMPRESA DOS')).check(); foto(ro,'rodo-cambia-cuenta'); B(ro,'Usar esta cuenta'); ve(ro,'Cuenta cambiada'); espera(fr); fr.get_by_role('button',name=re.compile('^Novedades')).click(); ve(fr,'Rodo cambió la cuenta que paga'); foto(fr,'fran-aviso'); espera(a); a.get_by_role('button',name=re.compile('^Novedades')).click(); ve(a,'Rodo cambió la cuenta que paga'); foto(a,'admin-aviso'); B(ro,'Cambiar cuenta'); ro.get_by_label(re.compile('Checking')).check(); B(ro,'Usar esta cuenta'); ro.locator('.sale',has_text='Checking').wait_for(); B(ro,'Copiar todo'); t=ro.evaluate('navigator.clipboard.readText()'); assert 'MONTO: USD 5,000.00' in t and 'Pagar desde: Checking - *00, EMPRESA UNO LLC' in t,t; ve(ro,'Ya se copiaron')
    B(ro,'Avisar un problema'); ro.fill('#m_t','El banco no responde'); B(ro,'Avisar'); ve(ro,'Frenada por un problema'); M(a,'Pendientes'); espera(a); ve(a,'Transferencias con un problema'); a.locator('.pn',has_text='OP-101').get_by_role('button').first.click(); ve(a,'Rodo avisó: El banco no responde'); foto(a,'admin-problema'); B(a,'Ya está resuelto'); ve(a,'La transfiere Rodo'); foto(a,'admin-ficha-lista')
    espera(ro); B(ro,'Ya la transferí'); ve(ro,'Falta el SWIFT'); foto(ro,'rodo-falta-swift')
    # los dos eligen un SWIFT: queda el primero
    espera(a); a.locator('.slot').nth(1).locator('input[type=file]').set_input_files(T+'/sw2.pdf'); ro.set_input_files('input[type=file]',T+'/sw1.pdf'); foto(ro,'rodo-confirma-swift'); B(ro,'Sí, subirlo'); fin(ro); foto(ro,'rodo-terminada'); M(ro,'Transferir'); ve(ro,'No hay transferencias pendientes'); M(ro,'Hechas'); ve(ro,'OP-101'); foto(ro,'rodo-hechas')
    espera(c); M(c,'Operaciones'); c.get_by_text('OP-101').first.click(); ve(c,'El SWIFT ya está subido'); t=c.locator('main').inner_text(); assert not re.search('Fran|Rodo',t),t; foto(c,'cliente-ficha'); espera(a); ve(a,'Tu cliente ya lo ve'); ve(a,'Ya subieron el SWIFT mientras elegías el tuyo'); assert a.get_by_role('button',name='Sí, subirlo').count()==0; foto(a,'admin-terminada'); ok('Rodo avisa un problema, transfiere y sube el SWIFT; el cliente no ve al equipo')
    # excepción, y el SWIFT lo sube el administrador
    M(a,'Pendientes'); espera(a); a.get_by_label(re.compile('OP-102')).check(); ve(a,'Le falta'); B(a,'Dar el OK igual'); B(a,'Sí, dar el OK'); ve(a,'OK dado'); M(a,'Usuarios'); a.locator('.op',has_text='Vos').click(); a.get_by_label(re.compile('Puedo aprobar yo')).check(); ve(a,'Guardado'); foto(a,'vos'); M(fr,'Por aprobar'); espera(fr); B(fr,'Revisar'); ve(fr,'El OK fue una excepción'); foto(fr,'fran-excepcion')
    M(a,'Pagos'); espera(a); a.get_by_text('OP-102').first.click(); a.get_by_label(re.compile('Checking')).check(); foto(a,'admin-aprueba'); B(a,'Aprobar en lugar de Fran, sale de Checking - *00'); ve(a,'El SWIFT lo puede subir cualquiera'); espera(ro); M(ro,'Transferir'); espera(ro); ro.locator('.pie button').first.click(); ro.locator('.up input').set_input_files(T+'/sw3.pdf'); a.locator('.slot').nth(1).locator('input[type=file]').set_input_files(T+'/sw2.pdf'); B(a,'Sí, subirlo'); ve(a,'Tu cliente ya lo ve'); 
    if ro.get_by_role('button',name='Sí, subirlo').count(): B(ro,'Sí, subirlo')
    fin(ro); foto(ro,'rodo-segundo'); ok('el administrador aprueba en lugar de Fran y sube el SWIFT primero')
    M(a,'Usuarios'); a.locator('.op',has_text='Fran').click(); B(a,'Suspender acceso'); ve(a,'Acceso suspendido'); espera(fr); ve(fr,'Ingresá'); ok('suspender a Fran lo saca en el momento')
    b.close()
print('errores de consola:',[e for e in errs if '401' not in e and '400' not in e])
