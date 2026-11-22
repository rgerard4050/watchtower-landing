import json
from pathlib import Path
from threading import Lock
from .models import AuditEntry
class JsonRepository:
    def __init__(self, data_dir="data"):
        self.data_dir=Path(data_dir); self.data_dir.mkdir(parents=True, exist_ok=True)
        self.state_path=self.data_dir/"state.json"; self.audit_path=self.data_dir/"audit_log.jsonl"; self._lock=Lock()
        if not self.state_path.exists(): self._write({"materials":{},"bounties":{},"assets":{},"listings":{},"wallets":{},"learning_signals":[]})
    def _read(self): return json.loads(self.state_path.read_text(encoding="utf-8"))
    def _write(self,s): self.state_path.write_text(json.dumps(s,indent=2),encoding="utf-8")
    def mutate(self,c,i,v):
        with self._lock:
            s=self._read(); s.setdefault(c,{})[i]=v; self._write(s)
    def append(self,c,v):
        with self._lock:
            s=self._read(); s.setdefault(c,[]).append(v); self._write(s)
    def get(self,c,i): return self._read().get(c,{}).get(i)
    def all_state(self): return self._read()
    def audit(self,e:AuditEntry):
        with self._lock:
            with self.audit_path.open("a",encoding="utf-8") as f: f.write(e.model_dump_json()+"\n")
