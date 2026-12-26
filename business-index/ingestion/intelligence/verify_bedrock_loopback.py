"""Standalone Windows wire check. Only an unsigned loopback endpoint is permitted."""
from http.server import HTTPServer,BaseHTTPRequestHandler
import threading,subprocess,tempfile,json,os
from pathlib import Path
import bedrock_transport as b
from aws_offline import NovaPlan,MODEL,REGION,ACCOUNT
from classification_review import digest
from test_bedrock_control import reply
if not __debug__: raise RuntimeError('requires assertions')
seen=[]
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_POST(self):
  seen.append((self.path,json.loads(self.rfile.read(int(self.headers['Content-Length']))),self.headers.get('Authorization')))
  self.send_response(200)
  self.send_header('Content-Type','application/json')
  self.end_headers()
  self.wfile.write(reply().encode())
plan=NovaPlan(ACCOUNT,REGION,enabled=True,input_nano=2,output_nano=3,budget_nano=30000)
req=plan.prepare({'a':dict(source_id='a',text='test',url='https://example.org',captured_at='2026-01-01T00:00:00Z',sha256=digest('test'))},['tech'])['request']
with HTTPServer(('127.0.0.1',0),Handler) as server,tempfile.TemporaryDirectory() as d:
 p=Path(d)/'request.json'
 p.write_text(json.dumps(req))
 args=b._command('bedrock-runtime','converse',p)
 if args[:5]!=[b.CLI,'bedrock-runtime','converse','--region','us-east-2'] or args.count('--endpoint-url')!=1:
  raise RuntimeError('unexpected CLI command')
 if args[args.index('--endpoint-url')+1]!='https://bedrock-runtime.us-east-2.amazonaws.com':
  raise RuntimeError('unexpected endpoint')
 args[args.index('--endpoint-url')+1]='http://127.0.0.1:'+str(server.server_port)
 env={k:v for k,v in b._environment(dict(AccessKeyId='x',SecretAccessKey='x',SessionToken='x')).items() if k not in ('AWS_ACCESS_KEY_ID','AWS_SECRET_ACCESS_KEY','AWS_SESSION_TOKEN')}
 env.update(USERPROFILE=d,HOME=d,AWS_CLI_TELEMETRY_ENABLED='false')
 threading.Thread(target=server.serve_forever,daemon=True).start()
 try:r=subprocess.run(args+['--no-sign-request'],env=env,capture_output=True,timeout=25)
 finally:server.shutdown()
 print('exit',r.returncode,'requests',len(seen))
 assert r.returncode==0 and len(seen)==1
 path,body,auth=seen[0]
 from urllib.parse import unquote
 assert unquote(path)=='/model/amazon.nova-lite-v1:0/converse' and auth is None
 assert body=={k:v for k,v in req.items() if k!='modelId'}
 result=json.loads(r.stdout)
 assert result['usage']['totalTokens']==110 and result['output']==json.loads(reply())['output']
 print('PASS unsigned CLI wire contract')
