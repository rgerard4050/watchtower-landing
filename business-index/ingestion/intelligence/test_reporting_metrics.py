import tempfile, unittest
from pathlib import Path
from audit import connect, issue
from report import metrics

class ReportingMetrics(unittest.TestCase):
    def test_website_throughput_counts(self):
        with tempfile.TemporaryDirectory() as folder:
            c=connect(Path(folder))
            try:
                c.executescript("""
insert into jobs values('never','https://a.example','2026-01-01',0,null,null,null,null);
insert into jobs values('fresh','https://b.example','2026-01-01',0,200,null,'sig','2026-01-02');
insert into jobs values('retry','https://c.example','2026-01-01',2,500,null,null,'2026-01-02');
insert into events(at,task,id,result,cost) values('t','website','x','r',0);
insert into events(at,task,id,result,cost) values('t','website','y','r',0);
""")
                issue(c,'retry','website','refresh paused after retries',45,'fixture')
                m=metrics(c)
                self.assertEqual((m['website_jobs'],m['website_never_checked'],m['website_checked'],
                                  m['website_refreshed'],m['website_retry_paused'],m['website_calls']),(3,1,2,1,1,2))
                for retired in ('attempted','website_ok','processed','website_queue'):
                    self.assertNotIn(retired,m)
            finally:
                c.close()

if __name__=='__main__':
    unittest.main()
