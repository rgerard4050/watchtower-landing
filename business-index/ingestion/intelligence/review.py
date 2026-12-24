"""Private match decisions. Original records and the generated candidate set stay intact."""
import json
import re
from datetime import datetime, timezone
from engine import get

FIELDS = ('name', 'address', 'suite', 'phone', 'website', 'coordinates', 'industry')


class Conflict(ValueError):
    pass


def decisions(c):
    if not c.execute("SELECT 1 FROM sqlite_master WHERE name='match_reviews'").fetchone():
        return {}
    # Replay the remaining actions in order. Undoing a merge can restore an earlier flag.
    rows = c.execute("""
        SELECT seq,a,b,action FROM match_reviews
        WHERE undone_seq IS NULL
          AND seq NOT IN (SELECT undone_seq FROM match_reviews WHERE undone_seq IS NOT NULL)
        ORDER BY seq
    """)
    return {(r['a'], r['b']): dict(r) for r in rows}


def normalized(field, value):
    text = str(value or '').strip().upper()
    if field == 'phone':
        if not re.fullmatch(r'[+()\d .-]+', text):
            return None
        digits = re.sub(r'\D', '', text)
        if re.fullmatch(r'1?[2-9]\d{2}[2-9]\d{6}', digits):
            return digits[-10:]
        return None
    text = re.sub(r'^(?:SUITE|STE|UNIT)\.?\s*', '', text).lstrip('# ')
    if re.fullmatch(r'[A-Z]|\d+[A-Z]?|[A-Z]\d+', text):
        return text.lstrip('0') or None


def eligibility(pair):
    if pair['score'] <= .7:
        return 'Score at most 70%'
    for field in ('suite','phone'):
        a,b = [normalized(field, r[field]) for r in pair['records']]
        if a and b and a != b:
            return f'{field.title()} conflict: {a} / {b}'
    return None


def ready_queue(c, pairs):
    # The stored sum for 0.9 can be 0.8999999999999999.
    threshold = min(.9, max((round(p['score'], 12) for p in pairs), default=.9))
    ready = []
    for p in pairs:
        if round(p['score'], 12) < threshold:
            continue
        data = snapshot(c,p['a'],p['b'])
        matches = len({v.strip() for v in p['reason'].split(',') if v.strip()})
        ready.append(dict(data, matches=matches, eligible=eligibility(data), flagged=p['flagged']))
    return sorted(ready,key=lambda p:(-round(p['score'],12),-p['matches']))


def queue(c):
    active = decisions(c)
    history = []
    if c.execute("SELECT 1 FROM sqlite_master WHERE name='match_reviews'").fetchone():
        history = [dict(r) for r in c.execute("""
            SELECT seq,observed,action,a,b,note,undone_seq FROM match_reviews ORDER BY seq DESC LIMIT 25
        """)]
    pairs = []
    for row in c.execute("SELECT a,b,score,reason FROM pairs ORDER BY score DESC,a,b"):
        action = active.get((row['a'], row['b']), {}).get('action')
        if action not in ('merge', 'separate'):
            pairs.append(dict(row, flagged=action == 'flag'))
    return dict(review_pairs=pairs, ready=ready_queue(c,pairs), history=history,
                version=history[0]['seq'] if history else 0,
                undo=max((d['seq'] for d in active.values()), default=None))


def evidence(c, record_id):
    record = c.execute('SELECT source,created FROM originals WHERE id=?', (record_id,)).fetchone()
    data = get(c, record_id) if record else {}
    facts = [dict(r) for r in c.execute("""
        SELECT field,value,source,ref,observed,verified,kind FROM facts WHERE id=? ORDER BY seq
    """, (record_id,))]
    for fact in facts:
        fact['value'] = json.loads(fact['value'])
    job = c.execute('SELECT checked,last_http FROM jobs WHERE id=?', (record_id,)).fetchone()
    reviews = [d for pair,d in decisions(c).items() if record_id in pair]
    return dict(id=record_id, source=record['source'] if record else None,
                imported=record['created'] if record else None, current=data, facts=facts,
                job=dict(job) if job else None, reviews=reviews)


def snapshot(c, a, b):
    pair = c.execute('SELECT a,b,score,reason FROM pairs WHERE a=? AND b=?', (a,b)).fetchone()
    if not pair or a == b:
        raise Conflict('Pair unavailable. Refresh the queue.')
    values = []
    for i in (a,b):
        data = get(c,i)
        values.append({field:data.get(field) for field in FIELDS})
    return dict(pair, records=values)


def apply(c, request):
    if request.get('action') == 'auto_preview':
        from auto_resolution import plan
        try:
            c.execute('BEGIN')
            return plan(c)[0]
        finally:
            c.rollback()
    # Serialize decisions across tabs. Store the pre-action link for exact undo.
    c.execute('BEGIN IMMEDIATE')
    try:
        c.execute("""CREATE TABLE IF NOT EXISTS match_reviews(
            seq INTEGER PRIMARY KEY, observed TEXT NOT NULL,
            action TEXT NOT NULL CHECK(action IN ('merge','separate','flag','undo')),
            a TEXT NOT NULL, b TEXT NOT NULL, note TEXT NOT NULL,
            undone_seq INTEGER UNIQUE REFERENCES match_reviews(seq), prior_link TEXT
        )""")
        version = c.execute('SELECT coalesce(max(seq),0) FROM match_reviews').fetchone()[0]
        if request.get('version') != version:
            raise Conflict('The queue changed. Refresh before reviewing again.')
        active = decisions(c)
        action = request.get('action')
        if action == 'auto_resolve':
            from auto_resolution import plan
            if request.get('confirmed') is not True:
                raise ValueError('Confirm the automatic resolution summary first.')
            summary,actions = plan(c)
            if not actions or request.get('preview') != summary['preview']:
                raise Conflict('Proposals changed. Run the preview again.')
            for item in actions:
                record_action(c,active,item)
        elif action == 'bulk_separate':
            items = request.get('items')
            if not isinstance(items,list) or not items:
                raise ValueError('Select at least one pair.')
            # Validate the complete selection under the same write lock before any changes.
            ready = {(p['a'],p['b']):p for p in queue(c)['ready']}
            for item in items:
                if not isinstance(item,dict):
                    raise ValueError('Invalid selection.')
                current = ready.pop((item.get('a'),item.get('b')),None)
                if not current or current != item or not current['eligible']:
                    raise Conflict('Selection changed or ineligible. Refresh and check each pair.')
            for item in items:
                a,b = item['a'],item['b']
                record_action(c,active,dict(action='separate',a=a,b=b,
                              snapshot=snapshot(c,a,b),note='Bulk: '+item['eligible']))
        else:
            record_action(c,active,request)
    except:
        c.rollback()
        raise
    return queue(c)


def record_action(c, active, request):
    action = request.get('action')
    if action == 'merge' and request.get('confirmed') is not True:
        raise ValueError('Confirm the merge preview first.')
    note = request.get('note','')
    if not isinstance(note,str) or len(note)>500:
        raise ValueError('Notes must be at most 500 characters.')
    stamp = datetime.now(timezone.utc).isoformat(timespec='milliseconds')
    undo = None
    previous = None
    if action == 'undo':
        undo = max((d['seq'] for d in active.values()), default=None)
        if not undo or request.get('target') != undo:
            raise Conflict('There is no matching action to undo.')
        row = c.execute('SELECT * FROM match_reviews WHERE seq=?',(undo,)).fetchone()
        a,b = row['a'],row['b']
        if row['action'] != 'flag':
            if row['prior_link']:
                c.execute('UPDATE identity_links SET reason=?,first_seen=?,last_seen=?,active=? WHERE a=? AND b=?',
                          (*json.loads(row['prior_link']),a,b))
            else:
                # Only remove the local link created by this decision, never a source record.
                c.execute("DELETE FROM identity_links WHERE a=? AND b=? AND reason='operator merge'",(a,b))
        note = 'Undid '+row['action']
    else:
        if action not in ('merge','separate','flag'):
            raise ValueError('Unknown review action.')
        a,b = request.get('a'),request.get('b')
        if not isinstance(a,str) or not isinstance(b,str):
            raise ValueError('Select a pair.')
        if request.get('snapshot') != snapshot(c,a,b):
            raise Conflict('The comparison changed. Reopen this pair.')
        prior = active.get((a,b),{}).get('action')
        if prior and (prior!='flag' or action=='flag'):
            raise Conflict('This decision is already recorded.')
        if action=='merge' and any(d['action']=='merge' and (d['b'] in (a,b) or d['a']==b)
                                   for d in active.values()):
            raise Conflict('One of these records already has a conflicting canonical match.')
        if action != 'flag':
            c.execute("""CREATE TABLE IF NOT EXISTS identity_links(
                a TEXT,b TEXT,reason TEXT,first_seen TEXT,last_seen TEXT,active INTEGER,PRIMARY KEY(a,b))""")
            link = c.execute('SELECT reason,first_seen,last_seen,active FROM identity_links WHERE a=? AND b=?',(a,b)).fetchone()
            previous = json.dumps(list(link)) if link else None
            if action=='merge':
                c.execute("""INSERT INTO identity_links VALUES(?,?,'operator merge',?,?,1)
                    ON CONFLICT(a,b) DO UPDATE SET active=1,reason='operator merge',last_seen=excluded.last_seen""",
                          (a,b,stamp,stamp))
            else:
                c.execute('UPDATE identity_links SET active=0,last_seen=? WHERE a=? AND b=?',(stamp,a,b))
    c.execute("""INSERT INTO match_reviews(observed,action,a,b,note,undone_seq,prior_link)
        VALUES(?,?,?,?,?,?,?)""",(stamp,action,a,b,note.strip(),undo,previous))
