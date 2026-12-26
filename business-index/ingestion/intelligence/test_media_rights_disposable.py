import json, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from audit import connect, digest
import audit
import media

class MediaRightsDisposable(unittest.TestCase):
    def test_public_manifest_excludes_revoked_and_expired(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder); private=root/'private';private.mkdir()
            (private/'media').mkdir()
            data=b'\xff\xd8\xfffixture\xff\xd9'
            (private/'media'/'fixture.jpg').write_bytes(data)
            sha=digest(data)
            base=dict(id='a',sha=sha,file='fixture.jpg',source='https://example.org/photo',
                      kind='exterior',credit='Fixture',license='https://creativecommons.org/licenses/by/4.0/')
            db=connect(root/'db')
            try:
                for approved,expires,expected in [(True,'2099-01-01',True),(False,'2099-01-01',False),(True,'2000-01-01',False)]:
                    (root/'rights.json').write_text(json.dumps([dict(base,approved=approved,expires=expires)]))
                    with patch.object(media,'ROOT',root),patch.object(audit,'get_private_dir',lambda:private):
                        media.prepare(db,{'a':{'name':'Example','industry':'Retail'}})
                    manifest=json.loads((private/'public.json').read_text())
                    self.assertEqual(bool(manifest.get('a',{}).get('photos')),expected)
            finally:
                db.close()

    def test_approval_and_expiration_gate(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            private=root/'private';private.mkdir()
            (private/'media').mkdir()
            data=b'\xff\xd8\xfffixture\xff\xd9'
            (private/'media'/'fixture.jpg').write_bytes(data)
            sha=digest(data)
            base=dict(id='a',sha=sha,file='fixture.jpg',source='https://example.org/photo',
                      kind='exterior',credit='Fixture',license='https://creativecommons.org/licenses/by/4.0/')
            db=connect(root/'db')
            try:
                for approved,expires,expected in [(False,'2099-01-01',0),(True,'2000-01-01',0),(True,'2099-01-01',1)]:
                    (root/'rights.json').write_text(json.dumps([dict(base,approved=approved,expires=expires)]))
                    with patch.object(media,'ROOT',root),patch.object(audit,'get_private_dir',lambda:private):
                        result=media.check_media(db,{'a':{'name':'Example'}})
                    self.assertEqual(len(result.get('a',[])),expected)
                    self.assertEqual(db.execute('select count(*) from media where ok=1').fetchone()[0],expected)
            finally:
                db.close()
