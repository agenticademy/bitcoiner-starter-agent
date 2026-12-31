import json, os, time, urllib.request, glob
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
os.makedirs('shots', exist_ok=True)
def api(path, body=None):
    r = urllib.request.Request('http://localhost:2009' + path, json.dumps(body).encode() if body is not None else None, {'Content-Type': 'application/json', 'X-Dashboard': 'page'})
    try: return json.load(urllib.request.urlopen(r, timeout=200))
    except urllib.error.HTTPError as e: return json.load(e)
def until(what, f, s):
    t = time.time()
    while time.time() - t < s:
        try:
            v = f()
            if v: print(f'ok   {what} ({time.time()-t:.0f} s)'); return v
        except SystemExit: raise
        except Exception as e:
            m = str(e).split('\n')[0][:160].replace(globals().get('address', '-'), '(address)')
            if m != globals().get('last'): globals()['last'] = m; print('     ', type(e).__name__, m)
        time.sleep(2)
    raise SystemExit(f'FAIL {what}')
tor = lambda: next(n for n in api('/api/status')['nodes'] if n['id'] == 'tor')
print(api('/api/act', {'tool': 'start_node', 'args': {'node': 'tor'}, 'yes': True}))
if os.environ['KIND'] == 'free':
    api('/api/model/local', {'id': 'qwen3.5-4b'}); until('the free model runs', lambda: api('/api/status')['model']['active'], 1000)
else: print(api('/api/model/key', {'provider': 'custom', 'baseURL': 'http://127.0.0.1:5055/v1', 'model': 'stand-in', 'apiKey': 'none'}))
until('Tor joined its network', lambda: tor()['state'] == 'ok', 240)
v = api('/api/onion', {'on': True}); assert v.get('on'), v.get('error')
address, key = v['address'], v['key']; print('ok   the address is made')

root = os.path.abspath('tor-browser/Browser'); o = Options(); o.binary_location = root + '/firefox'
o.add_argument('-headless')
for k, x in {'torbrowser.settings.enabled': True, 'torbrowser.settings.quickstart.enabled': True, 'app.update.enabled': False, 'intl.language_notification.shown': True}.items(): o.set_preference(k, x)
env = {**os.environ, 'LD_LIBRARY_PATH': f'{root}:{root}/TorBrowser/Tor', 'FONTCONFIG_PATH': f'{root}/fontconfig', 'HOME': root}
gd = glob.glob(os.environ.get('GECKOWEBDRIVER', '/usr/local/share/gecko_driver') + '/geckodriver*')[0]
d = webdriver.Firefox(options=o, service=Service(gd, env=env, log_output='shots/gecko.log', service_args=['--allow-system-access'])); d.set_page_load_timeout(120)
def shot(n):
    try: d.save_screenshot(f'shots/{n}.png')
    except Exception as e: print('no shot', e)
class chrome:
    def __enter__(s): d.set_context('chrome')
    def __exit__(s, *a): d.set_context('content')
try:
    time.sleep(5)
    with chrome(): print('starts at', d.execute_script("return [gBrowser.currentURI.spec, Services.appinfo.version, typeof TorConnect, Services.prefs.getBoolPref('torbrowser.settings.quickstart.enabled', null)].join(' | ')"))
    def joined():
        with chrome():
            st = d.execute_script("try { return JSON.stringify([TorConnect.stageName, TorConnect.enabled]) + (['Start','Offline','ChooseRegion'].includes(TorConnect.stageName) ? (TorConnect.beginBootstrapping(), ' begin') : '') } catch (e) { return String(e) }")
            if st != globals().get('stage'): globals()['stage'] = st; print('     ', st)
        d.get('https://check.torproject.org/'); return 'Congratulations' in d.page_source
    until('Tor Browser joined the network by itself', joined, 240)
    try: d.get('http://localhost:2009/'); print('localhost in Tor Browser:', d.title)
    except Exception as e: print('ok   localhost does not open in Tor Browser:', str(e).split('\n')[0][:110].replace(address, '(address)'))
    d.set_page_load_timeout(90)
    def prompt():
        with chrome():
            if d.execute_script("return !!document.getElementById('tor-clientauth-notification') && document.getElementById('notification-popup').state === 'open'"): return True
        try: d.get(f'http://{address}/')
        except Exception as e: print('     ', str(e).split('\n')[0][:90].replace(address, '(address)'))
        time.sleep(3)
    until('without the key it asks for one', prompt, 240); shot('asks')
    print('page behind it:', d.title.replace(address, '(address)'))
    with chrome():
        print(d.execute_script("""const n = document.getElementById('tor-clientauth-notification'), i = n.querySelector('input'); i.focus(); i.value = arguments[0];
          i.dispatchEvent(new Event('input', { bubbles: true })); n.button.click(); return [...n.querySelectorAll('[id]')].map(x => x.id).join(' ')""", key))
    def page():
        if d.find_elements(By.ID, 'card-tor'): return True
        try: d.get(f'http://{address}/')
        except Exception as e: print('     ', str(e).split('\n')[0][:90].replace(address, '(address)'))
        time.sleep(4); return bool(d.find_elements(By.ID, 'card-tor'))
    until('with the key the dashboard opens', page, 240)
    d.set_window_size(1300, 950); time.sleep(6); shot('open')
    print('    ', d.execute_script("return [location.protocol, isSecureContext, document.querySelector('#machine').textContent].join(' | ')"))
    box = d.find_element(By.ID, 'text'); box.send_keys('In one short sentence: what is a Bitcoin node?'); d.find_element(By.ID, 'send').click()
    def said():
        a = [x.text for x in d.find_elements(By.CSS_SELECTOR, '.msg.it') if x.text.strip()]
        busy = d.find_element(By.ID, 'send').text
        return a and busy == 'Send' and a[-1]
    print('    ', until('the model of the computer answers in Tor Browser', said, 1100)[:300]); shot('answer')
    r = d.execute_async_script("""const done = arguments[0]; const post = (p, b) => fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dashboard': 'page' }, body: JSON.stringify(b) }).then(async r => r.status + ' ' + (await r.text()).slice(0, 120));
      Promise.all([post('/api/act', { tool: 'start_node', args: { node: 'btc-mainnet' }, yes: true }), post('/api/onion', { on: false }), fetch('/api/onion').then(r => r.text()), fetch('/mcp', { method: 'POST' }).then(r => r.status)]).then(done)""")
    print('refused from there:', *r, sep='\n     ')
    with chrome(): d.execute_script("Services.prefs.setIntPref('browser.security_level.security_slider', 2)")
    time.sleep(3); d.get(f'http://{address}/'); time.sleep(10); print('at Safer the page draws:', bool(d.find_elements(By.ID, 'card-tor'))); shot('safer')
    with chrome(): d.execute_script("Services.prefs.setIntPref('browser.security_level.security_slider', 1)")
    time.sleep(3); d.get(f'http://{address}/'); time.sleep(10); print('at Safest the page draws:', bool(d.find_elements(By.ID, 'card-tor'))); shot('safest')
finally:
    shot('end'); d.quit()
print('after a restart of Tor:'); os.system('docker restart bitcoiner-tor-1 > /dev/null')
def held():
    out = os.popen("""docker exec bitcoiner-tor-1 sh -c 'c=$(od -An -tx1 -v /var/lib/tor/control_auth_cookie | tr -d " \\n"); printf "AUTHENTICATE $c\\r\\nGETINFO onions/detached\\r\\nQUIT\\r\\n" | nc -w 5 127.0.0.1 9051'""").read(); return address[:56] in out
until('Tor has the address again', held, 150)
v2 = api('/api/onion', {'on': False}); print('off:', v2, 'held:', held())
