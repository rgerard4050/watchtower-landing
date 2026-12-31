"""Run the private pipeline. Public site changes require a separate preview build."""
from webcheck import *
from audit import reconcile_missing_issues
from report import report
import argparse

def run():
    parser=argparse.ArgumentParser()
    parser.add_argument('mode',choices=['report','correct','undo','publish-input'])
    for f in ('id','field','reason','value'):parser.add_argument('--'+f)
    args=parser.parse_args()
    with connect() as c:
        if not (PRIVATE/'baseline.json').exists() or c.execute('select count(*) from originals').fetchone()[0]!=8340:raise ValueError('Offline audit incomplete')
        if args.mode in ('correct','undo'):
            correct(c,args.id,args.field,args.value,args.reason,args.mode=='undo');c.commit()
        if args.mode in ('publish-input','correct','undo'):
            from media import prepare
            data=effective(c)
            prepare(c,data)
            c.commit()
        resolved, reopened = reconcile_missing_issues(c)
        c.commit()
        print(pack({'missing_reconciled': resolved, 'missing_reopened': reopened}))
        report(c)
        from summary import create
        create(c)
if __name__=='__main__':run()
