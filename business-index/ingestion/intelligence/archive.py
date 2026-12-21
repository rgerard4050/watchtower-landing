"""Content-addressed local snapshots, outside all Pages output trees."""
from audit import *
import io
from zipfile import ZipFile,ZIP_DEFLATED
def archive(root):
    if not (root/'business-index/assets/search-fl.json').is_file():raise ValueError('Not a release')
    dest=PRIVATE/'archive'
    dest.mkdir(exist_ok=True)
    temp=dest/'building.zip'
    buffer=io.BytesIO()
    with ZipFile(buffer,'w',compression=ZIP_DEFLATED,compresslevel=2) as z:
        for p in root.rglob('*'):
            if p.is_file() and not p.is_symlink():z.write(p,p.relative_to(root).as_posix())
    temp.write_bytes(buffer.getvalue())
    with ZipFile(buffer) as z:
        if z.testzip() is not None:raise ValueError('Archive readback failed')
        if len(json.loads(z.read('business-index/assets/search-fl.json')))<8340:raise ValueError('Insufficient input')
    with temp.open('rb') as f:sha=hashlib.file_digest(f,'sha256').hexdigest()
    target=dest/(sha+'.zip')
    if target.exists():temp.unlink()
    else:temp.rename(target)
    if (root/'business-index/assets/maplibre-gl.js').exists():
        (PRIVATE/'map-archive.txt').write_text(target.name)
    print(target)
    return target
def restore(path,destination):
    if path.parent.resolve()!=(PRIVATE/'archive').resolve() or destination.exists():raise ValueError('Require immutable snapshot and new target')
    with path.open('rb') as f:
        if hashlib.file_digest(f,'sha256').hexdigest()!=path.stem:raise ValueError('Archive changed')
    with ZipFile(path) as z:
        for file in z.namelist():
            if not (destination/file).resolve().is_relative_to(destination.resolve()):raise ValueError('Path outside release')
        z.extractall(destination)
if __name__=='__main__':
    if len(sys.argv)==3:restore(Path(sys.argv[1]),Path(sys.argv[2]))
    else:archive(Path(sys.argv[1]))
