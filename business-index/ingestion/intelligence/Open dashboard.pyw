"""Double-click on Windows to open the private console."""
from dashboard import Console,ThreadingHTTPServer,PORT,token,HOST
import threading,webbrowser,urllib.request
url='http://'+HOST+'/'
try:
    server=ThreadingHTTPServer(('127.0.0.1',PORT),Console)
except OSError:
    with urllib.request.urlopen(url,timeout=5) as r:
        if b'Sentinel' not in r.read():raise RuntimeError('Port in use')
else:
    threading.Thread(target=server.serve_forever,daemon=True).start()
webbrowser.open(url+'#'+token())
if 'server' in globals():threading.Event().wait()
