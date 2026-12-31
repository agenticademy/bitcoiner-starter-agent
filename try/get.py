# The newest Tor Browser for Linux, checked against the project's own list of sums.
import urllib.request, re, hashlib, subprocess
base = 'https://dist.torproject.org/torbrowser/'
get = lambda u: urllib.request.urlopen(u, timeout=120).read()
vs = [v for v in re.findall(r'href="(\d+\.\d+(?:\.\d+)?)/"', get(base).decode())]
v = max(vs, key=lambda x: [int(n) for n in x.split('.')])
name = f'tor-browser-linux-x86_64-{v}.tar.xz'
sums = get(f'{base}{v}/sha256sums-signed-build.txt').decode()
data = get(f'{base}{v}/{name}')
assert re.search(hashlib.sha256(data).hexdigest() + r'\s+' + re.escape(name), sums), 'wrong sum'
open('tb.tar.xz', 'wb').write(data); subprocess.check_call(['tar', 'xf', 'tb.tar.xz']); print('Tor Browser', v)
