"""Read-only operator console. No static serving of the data directory."""
from report import *
import secrets, webbrowser, os
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import unquote
PORT=45837
HOST='127.0.0.1:'+str(PORT)
def token():
    file=PRIVATE/'operator.key'
    if not file.exists():
        with file.open('x') as f:f.write(secrets.token_urlsafe(40))
    return file.read_text().strip()
class Console(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def send(self,status,b,typ='text/plain'):
        self.send_response(status)
        for k,v in {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
          'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
          'Content-Type':typ+'; charset=utf-8'}.items():self.send_header(k,v)
        self.end_headers();self.wfile.write(b.encode())
    def do_GET(self):
        if self.headers.get('Host')!=HOST:return self.send(403,'Forbidden')
        if self.path in ['/','/dashboard.js']:
            file='dashboard.html' if self.path=='/' else 'dashboard.js'
            return self.send(200,(ROOT/file).read_text(encoding='utf-8-sig'),'text/html' if self.path=='/' else 'text/javascript')
        if not secrets.compare_digest(self.headers.get('Authorization','').encode(),('Bearer '+token()).encode()):return self.send(401,'Unauthorized')
        with sqlite3.connect((PRIVATE/'evidence.sqlite').as_uri()+'?mode=ro',uri=True) as c:
            c.row_factory=sqlite3.Row
            if self.path=='/stats':return self.send(200,pack(metrics(c)),'application/json')
            if self.path.startswith('/record/'):
                i=unquote(self.path[8:])
                return self.send(200,pack([dict(r) for r in c.execute('select * from facts where id=? order by seq desc',(i,))]),'application/json')
        return self.send(404,'Unavailable')
if __name__=='__main__':
    import socket
    if '--open' in sys.argv:
        webbrowser.open('http://'+HOST+'/#'+token())
    else:
        token()
        ThreadingHTTPServer(('127.0.0.1',PORT),Console).serve_forever()
