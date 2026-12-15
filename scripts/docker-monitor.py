"""Bounded Docker measurements. Only the local system timer writes to this database."""
import argparse
import fcntl
import json
import math
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import os
import time

RANGES = {"1h": (30, 3600), "24h": (300, 86400), "7d": (1800, 604800)}
RETENTION = {30: 7200, 300: 86400, 1800: 604800}
ID = re.compile(r"[0-9a-f]{64}")
MAX_TARGETS = 256
MAX_BYTES = 192 * 1024 * 1024


def docker(args, timeout=12):
    result = subprocess.run(["docker", *args], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            check=True, encoding="utf-8", timeout=timeout)
    return result.stdout.splitlines()


def amount(value):
    match = re.fullmatch(r"([0-9]+(?:[.][0-9]+)?)\s*([kmgtp]?)(i?)b", value.strip(), re.I)
    if not match:
        return None
    number, unit, binary = match.groups()
    total = float(number) * (1024 if binary else 1000) ** " kmgtp".index(unit.lower() or " ")
    return int(total) if math.isfinite(total) and total < 2**63 else None


def pair(value):
    parts = value.split("/")
    return [amount(s) for s in parts] if len(parts) == 2 else [None, None]


def stats():
    ids = [s for s in docker(["ps", "--no-trunc", "--format", "{{.ID}}"], 4) if ID.fullmatch(s)]
    if not ids:
        return [], False
    fmt = "{{.ID}}|{{.CPUPerc}}|{{.MemUsage}}|{{.NetIO}}|{{.BlockIO}}"
    rows = []
    for line in docker(["stats", "--no-stream", "--no-trunc", "--format", fmt, *ids[:MAX_TARGETS]]):
        fields = line.split("|")
        if len(fields) != 5 or fields[0] not in ids[:MAX_TARGETS]:
            continue
        key, cpu, ram, net, block = fields
        used, limit = pair(ram)
        # A container which stopped between ps and stats can return zero placeholders.
        if not limit or not re.fullmatch(r"[0-9]+(?:[.][0-9]+)?%", cpu):
            continue
        rows.append((key, [float(cpu[:-1]), used], pair(net) + pair(block)))
    return rows, len(ids) > MAX_TARGETS


EVENTS = {"die", "start", "stop", "restart", "oom", "destroy", "health_status: healthy",
          "health_status: unhealthy", "health_status: starting"}
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,62}")
MAX_EVENTS = 20000


def event_rows(since, now):
    # Ask for these six fields only. Never request or persist the entire Actor.
    fmt = '[{{.TimeNano}},{{json .Actor.ID}},{{json .Action}},' + ','.join(
        '{{json (index .Actor.Attributes "' + field + '")}}'
        for field in ("exitCode", "com.docker.compose.project", "com.docker.compose.service")) + ']'
    return docker(["events", "--since", str(since), "--until", str(now),
                   "--filter", "type=container", "--format", fmt], 4)


def save_events(db, since, now, lines):
    db.execute("DELETE FROM events WHERE ns<?", ((now-604800)*10**9,))
    gap = len(lines) >= 256
    for line in lines[-256:]:
        try:
            ns, key, action, code, project, service = json.loads(line)
            if (type(ns) is not int or not since*10**9 <= ns <= now*10**9 or not ID.fullmatch(key)
                    or action not in EVENTS):
                continue
            exit_code = int(code) if action == "die" and re.fullmatch("[0-9]{1,3}", code or "") else None
            if exit_code is not None and exit_code > 255:
                exit_code = None
            db.execute("INSERT OR IGNORE INTO events VALUES(?,?,?,?,?,?)",
                       (ns, key, action, exit_code, project if NAME.fullmatch(project or "") else "",
                        service if NAME.fullmatch(service or "") else ""))
        except (ValueError, TypeError):
            gap = True
    db.execute("DELETE FROM events WHERE ns < COALESCE((SELECT ns FROM events ORDER BY ns DESC LIMIT 1 OFFSET ?),0)",
               (MAX_EVENTS-1,))
    if gap:
        db.execute("INSERT OR REPLACE INTO state VALUES('eventGap',?)", (now,))
    db.execute("INSERT OR REPLACE INTO state VALUES('eventAt',?)", (now,))


def recent_events(db, key, start, now):
    return [[ns//10**6, action, code, project, service] for ns, action, code, project, service in db.execute(
        "SELECT ns,action,code,project,service FROM events WHERE id=? AND ns BETWEEN ? AND ? "
        "ORDER BY ns DESC LIMIT 101", (key, start*10**9, now*10**9))]


def signals(db, now):
    """Bounded event batch for the primary observer."""
    state = dict(db.execute("SELECT k,v FROM state"))
    rows = list(db.execute(
        "SELECT ns,id,action,code,project,service FROM events "
        "WHERE ns BETWEEN ? AND ? ORDER BY ns DESC LIMIT 501",
        ((now-300)*10**9, now*10**9)))
    return dict(now=now, eventAt=state.get("eventAt"), gap=state.get("eventGap", 0) >= now-300,
                limited=len(rows)>500, events=[[ns//10**6, key, action, code, project, service]
                                              for ns,key,action,code,project,service in rows[:500]])


def initialize(db):
    db.execute("PRAGMA busy_timeout=2500")
    db.execute("PRAGMA max_page_count=%d" % (MAX_BYTES // db.execute("PRAGMA page_size").fetchone()[0]))
    db.executescript("""
        CREATE TABLE IF NOT EXISTS previous(id TEXT PRIMARY KEY, t INTEGER, counters TEXT);
        CREATE TABLE IF NOT EXISTS samples(id TEXT, step INTEGER, t INTEGER, payload TEXT,
            PRIMARY KEY(id,step,t)) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS age ON samples(step,t);
        CREATE TABLE IF NOT EXISTS events(ns INTEGER, id TEXT, action TEXT, code INTEGER,
            project TEXT, service TEXT, PRIMARY KEY(ns,id,action)) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS by_container ON events(id,ns);
        CREATE TABLE IF NOT EXISTS state(k TEXT PRIMARY KEY, v INTEGER);
    """)


def sample(db, at, rows, truncated=False):
    # All three resolutions share one stats call. The first measurement is a baseline for rates.
    for step, duration in RETENTION.items():
        db.execute("DELETE FROM samples WHERE step=? AND t<?", (step, at-duration-step))
    db.execute("DELETE FROM previous WHERE t<?", (at-75,))
    for key, base, counters in rows:
        if not ID.fullmatch(key):
            continue
        prior = db.execute("SELECT t,counters FROM previous WHERE id=?", (key,)).fetchone()
        if prior and at <= prior[0]:
            continue
        elapsed = at - prior[0] if prior else 0
        old = json.loads(prior[1]) if prior else [None]*4
        values = base + [
            round((new-start)/elapsed, 3)
            if elapsed and start is not None and new is not None and new >= start else None
            for start, new in zip(old, counters)
        ]
        db.execute("INSERT OR REPLACE INTO previous VALUES(?,?,?)", (key, at, json.dumps(counters)))
        for step in RETENTION:
            bucket = at // step * step
            record = db.execute("SELECT payload FROM samples WHERE id=? AND step=? AND t=?",
                                (key, step, bucket)).fetchone()
            points = json.loads(record[0]) if record else [[0, 0, None] for _ in values]
            for point, value in zip(points, values):
                if value is not None:
                    point[0] += 1
                    point[1] += value
                    point[2] = max(point[2] or 0, value)
            db.execute("INSERT OR REPLACE INTO samples VALUES(?,?,?,?)",
                       (key, step, bucket, json.dumps(points, separators=(",", ":"), allow_nan=False)))
    db.executemany("INSERT OR REPLACE INTO state VALUES(?,?)", [("at", at), ("limited", int(truncated))])


def history(db, key, period, now):
    if not isinstance(key, str) or not ID.fullmatch(key) or period not in RANGES:
        raise ValueError("invalid_request")
    step, duration = RANGES[period]
    state = dict(db.execute("SELECT k,v FROM state"))
    result = []
    for stamp, data in db.execute("SELECT t,payload FROM samples WHERE id=? AND step=? AND t>=? AND t<=? ORDER BY t",
                                  (key, step, (now-duration)//step*step, now)):
        points = json.loads(data)
        result.append([stamp, [round(total/n, 3) if n else None for n,total,_ in points],
                       [peak for _,_,peak in points], points[0][0]])
    events = recent_events(db, key, now-duration, now)
    return dict(events=events[:100], eventsLimited=len(events)>100, eventAt=state.get("eventAt"),
                eventGap=state.get("eventGap", 0) >= now-duration, containerId=key, period=period, step=step, now=now, collected=state.get("at"),
                limited=bool(state.get("limited")), samples=result)


def collect(root, now):
    os.umask(0o077)
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (root/"collector.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with sqlite3.connect(str(root/"metrics.db")) as db:
            initialize(db)
            state = dict(db.execute("SELECT k,v FROM state"))
            last = state.get("eventAt", now-60)
            since = max(now-900, min(last-1, now-1))
            try:
                lines = event_rows(since, now)
                if last < now-900 or last > now:
                    db.execute("INSERT OR REPLACE INTO state VALUES('eventGap',?)", (now,))
                save_events(db, since, now, lines)
                db.commit()  # An unavailable stats snapshot must not erase an OOM or a brief restart.
            except (OSError, subprocess.SubprocessError):
                db.execute("INSERT OR REPLACE INTO state VALUES('eventGap',?)", (now,))
                db.commit()
            rows, limited = stats()
            sample(db, now, rows, limited)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["collect", "read", "signals"])
    parser.add_argument("root", type=Path)
    parser.add_argument("id", nargs="?")
    parser.add_argument("period", nargs="?", choices=tuple(RANGES))
    args = parser.parse_args()
    now = int(time.time())
    if args.action == "collect":
        collect(args.root, now)
    else:
        uri = (args.root/"metrics.db").resolve().as_uri() + "?mode=ro"
        with sqlite3.connect(uri, uri=True, timeout=2) as db:
            view = signals(db, now) if args.action == "signals" else history(db, args.id, args.period, now)
            print(json.dumps(view, separators=(",", ":"), allow_nan=False))


if __name__ == "__main__":
    try:
        main()
    except (BlockingIOError, sqlite3.Error, OSError, ValueError, subprocess.SubprocessError):
        sys.exit("docker_metrics_unavailable")
