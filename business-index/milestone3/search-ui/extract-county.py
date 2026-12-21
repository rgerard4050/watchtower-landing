"""Extract Census Marion County rings from the existing 2025 500k county ZIP."""
import json, struct, sys, zipfile
from pathlib import Path

with zipfile.ZipFile(sys.argv[1]) as z:
    stem = 'cb_2025_us_county_500k'
    db = z.read(stem+'.dbf')
    count, start, size = struct.unpack_from('<IHH', db, 4)
    index, = [i for i in range(count) if db[start+i*size:start+i*size+6] == b' 12083']
    offset = struct.unpack_from('>I', z.read(stem+'.shx'),100+index*8)[0]*2+8
    shape = z.read(stem+'.shp')
    assert struct.unpack_from('<I',shape,offset)[0] == 5
    n,total = struct.unpack_from('<II',shape,offset+36)
    parts = list(struct.unpack_from('<%dI'%n,shape,offset+44))+[total]
    pts = list(struct.iter_unpack('<dd',shape[offset+44+n*4:offset+44+n*4+total*16]))
    rings = [pts[a:b] for a,b in zip(parts,parts[1:])]
    Path(__file__).with_name('marion-rings.json').write_text(json.dumps(rings,separators=(',',':')))
    print(n,total)

