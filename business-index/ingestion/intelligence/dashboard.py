"""Local operator console. No static serving of the data directory."""
from report import *
from audit import get_private_dir
import classification_console as classes
from classification_review import unique
import os, secrets, stat, webbrowser, review
from contextlib import closing
from urllib.parse import urlsplit, parse_qs
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import unquote
PORT=int(os.environ.get('SENTINEL_PORT','45837'))
if not 1024 <= PORT <= 65535: raise ValueError('SENTINEL_PORT must be a nonprivileged loopback port')
HOST='127.0.0.1:'+str(PORT)
def token():
    file=get_private_dir()/'operator.key'
    if not file.exists():
        fd=os.open(file,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,'w') as f:f.write(secrets.token_urlsafe(40))
        if os.name=='nt':
            import subprocess
            subprocess.run(['icacls',str(file),'/inheritance:r','/grant:r',os.environ.get('USERNAME','')+':F'],check=True,capture_output=True)
    return file.read_text().strip()
class Console(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def send(self,status,b,typ='text/plain'):
        self.send_response(status)
        for k,v in {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
          'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
          'Content-Type':typ+'; charset=utf-8'}.items():self.send_header(k,v)
        self.end_headers();self.wfile.write(b.encode())
    def authorized(self):
        return secrets.compare_digest(self.headers.get('Authorization','').encode(),('Bearer '+token()).encode())
    def do_POST(self):
        if self.headers.get('Host')!=HOST or self.headers.get('Origin')!='http://'+HOST:
            return self.send(403,'Forbidden')
        if not self.authorized():return self.send(401,'Unauthorized')
        if self.path not in ('/review','/classifications'):return self.send(404,'Unavailable')
        try:
            size=int(self.headers.get('Content-Length',0))
            if not 0<size<=2*1024*1024 or self.headers.get_content_type()!='application/json':
                return self.send(400,'Expected a JSON decision.')
            request=json.loads(self.rfile.read(size),object_pairs_hook=unique)
            if not isinstance(request,dict):raise ValueError('Invalid decision.')
            if self.path=='/classifications':
                try:
                    return self.send(200,pack(classes.act(request)),'application/json')
                except (ValueError, OSError):
                    return self.send(409,'Stale or invalid classification. Check ledger and taxonomy.')
            with closing(connect()) as c:
                result=review.apply(c,request)
            self.send(200,pack(result),'application/json')
        except review.Conflict as exc:self.send(409,str(exc))
        except (ValueError,TypeError) as exc:self.send(400,str(exc))
        except sqlite3.Error:self.send(503,'Could not save this decision. Try again.')
    def do_GET(self):
        if self.headers.get('Host')!=HOST:return self.send(403,'Forbidden')
        if self.path in ['/','/dashboard.js']:
            file='dashboard.html' if self.path=='/' else 'dashboard.js'
            return self.send(200,(ROOT/file).read_text(encoding='utf-8-sig'),'text/html' if self.path=='/' else 'text/javascript')
        if not self.authorized():return self.send(401,'Unauthorized')
        if urlsplit(self.path).path=='/classifications':
            args=parse_qs(urlsplit(self.path).query)
            try:
                result=classes.page(args.get('view',['pending'])[0],int(args.get('page',['1'])[0]))
                return self.send(200,pack(result),'application/json')
            except (ValueError, OSError, sqlite3.Error):
                return self.send(409,'Check classification ledger, taxonomy and filter.')
        # This dashboard is live: immutable=1 can hide newly committed WAL rows.
        uri=(get_private_dir()/'evidence.sqlite').resolve().as_uri()+'?mode=ro'
        with closing(sqlite3.connect(uri,uri=True,timeout=10)) as c:
            c.execute("PRAGMA query_only=ON")
            c.execute("BEGIN")
            c.row_factory=sqlite3.Row
            if self.path=='/stats':
                return self.send(200,pack(metrics(c,dashboard=True)|review.queue(c)),'application/json')
            if self.path.startswith('/pair?'):
                args=parse_qs(urlsplit(self.path).query)
                try:
                    pair=review.snapshot(c,args.get('a',[''])[0],args.get('b',[''])[0])
                    return self.send(200,pack(pair),'application/json')
                except ValueError as exc:return self.send(409,str(exc))
            if self.path.startswith('/record/'):
                i=unquote(self.path[8:])
                return self.send(200,pack(review.evidence(c,i)),'application/json')
        return self.send(404,'Unavailable')
if __name__=='__main__':
    import socket
    if '--open' in sys.argv:
        token()
        webbrowser.open('http://'+HOST+'/')
        print('Enter the local operator key in the dashboard; it is not passed in the URL.')
    else:
        token()
        ThreadingHTTPServer(('127.0.0.1',PORT),Console).serve_forever()
