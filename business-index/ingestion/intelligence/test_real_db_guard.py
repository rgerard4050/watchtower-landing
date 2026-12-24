import os, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from audit import connect, _CANONICAL_PRIVATE

class RealDatabaseGuard(unittest.TestCase):
    def test_canonical_write_refused(self):
        with patch.dict(os.environ,{'SENTINEL_TEST_MODE':'1'},clear=False):
            with self.assertRaisesRegex(RuntimeError,'Refusing read-write connection'):
                connect(_CANONICAL_PRIVATE)
            with patch.dict(os.environ,{'SENTINEL_PRIVATE_DIR':str(_CANONICAL_PRIVATE)}):
                with self.assertRaises(RuntimeError):connect()
            with tempfile.TemporaryDirectory() as folder:
                c=connect(Path(folder))
                self.assertEqual(c.execute('pragma foreign_keys').fetchone()[0],1)
                c.close()
