"""Single-model durable queue. SQLite/checkpoints live on the provider's private volume."""
import json
import os
import re
import shutil
import sqlite3
import subprocess
import threading
import time
import uuid
from pathlib import Path
from contextlib import contextmanager


class JobError(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message
        super().__init__(message)


class Jobs:
    def __init__(self, root, split, synthesize, ttl=86400, max_pending=32,
                 budget=2_000_000_000, min_free=500_000_000):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.root.chmod(0o700)
        self.split, self.synthesize = split, synthesize
        self.ttl, self.max_pending = ttl, max_pending
        self.budget, self.min_free = budget, min_free
        self.lock = threading.RLock()
        self.wake = threading.Event()
        self.stopping = threading.Event()
        self.thread = None
        with self.db() as db:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, payload TEXT, status TEXT, done INTEGER, total INTEGER, created REAL, expires REAL, error TEXT, reserved INTEGER)')
            if 'revision' not in {row[1] for row in db.execute('PRAGMA table_info(jobs)')}:
                db.execute('ALTER TABLE jobs ADD COLUMN revision INTEGER NOT NULL DEFAULT 0')
            db.execute("UPDATE jobs SET status='queued', revision=revision+1 WHERE status='running'")

    @contextmanager
    def db(self):
        db = sqlite3.connect(self.root / 'jobs.sqlite', timeout=10)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def directory(self, ident):
        if not re.fullmatch('[a-f0-9]{32}', ident):
            raise JobError(404, 'tts_job_not_found')
        return self.root / ident

    def row(self, ident):
        self.directory(ident)
        with self.db() as db:
            row = db.execute('SELECT * FROM jobs WHERE id=?', (ident,)).fetchone()
        if not row or row['expires'] <= time.time():
            raise JobError(404, 'tts_job_not_found')
        return row

    def get(self, ident):
        row = self.row(ident)
        return dict(id=ident, revision=row['revision'], status=row['status'], completedChunks=row['done'], totalChunks=row['total'],
                    progress=round(100 * row['done'] / max(1, row['total'])),
                    expiresAt=row['expires'], response_format=json.loads(row['payload'])['response_format'], error=row['error'])

    def used(self):
        return sum(p.stat().st_size for p in self.root.rglob('*') if p.is_file())

    def capacity(self, extra=0):
        with self.db() as db:
            reserved = db.execute("SELECT COALESCE(SUM(reserved),0) FROM jobs WHERE status IN ('queued','running','cancelled','failed')").fetchone()[0]
        # Conservatively reserve whole retained jobs as well as existing bytes.
        if self.used() + reserved + extra > self.budget or shutil.disk_usage(self.root).free < self.min_free + extra:
            raise JobError(503, 'tts_storage_busy')

    def create(self, payload):
        with self.lock:
            self.cleanup()
            with self.db() as db:
                count = db.execute("SELECT COUNT(*) FROM jobs WHERE status IN ('queued','running')").fetchone()[0]
            if count >= self.max_pending:
                raise JobError(503, 'tts_queue_busy')
            reserved = max(1_000_000, len(payload['input']) * 6000)
            self.capacity(reserved)
            ident = uuid.uuid4().hex
            self.directory(ident).mkdir(mode=0o700)
            now = time.time()
            with self.db() as db:
                db.execute('INSERT INTO jobs (id,payload,status,done,total,created,expires,error,reserved) VALUES (?,?,?,?,?,?,?,?,?)',
                           (ident, json.dumps(payload), 'queued', 0, len(self.split(payload['input'])), now, now + self.ttl, '', reserved))
            self.wake.set()
            return self.get(ident)

    def action(self, ident, action):
        with self.lock:
            row = self.row(ident)
            if action == 'cancel' and row['status'] in ('queued', 'running'):
                status = 'cancelled'
            elif action == 'resume' and row['status'] in ('cancelled', 'failed'):
                with self.db() as db:
                    count = db.execute("SELECT COUNT(*) FROM jobs WHERE status IN ('queued','running')").fetchone()[0]
                if count >= self.max_pending:
                    raise JobError(503, 'tts_queue_busy')
                self.capacity()
                status = 'queued'
            else:
                raise JobError(409, 'tts_job_conflict')
            with self.db() as db:
                db.execute('UPDATE jobs SET status=?, error=?, revision=revision+1 WHERE id=?', (status, '', ident))
            self.wake.set()
            return self.get(ident)

    def delete(self, ident):
        with self.lock:
            row = self.row(ident)
            if row['status'] == 'running':
                raise JobError(409, 'tts_job_conflict')
            with self.db() as db:
                db.execute('DELETE FROM jobs WHERE id=?', (ident,))
            shutil.rmtree(self.directory(ident), ignore_errors=True)

    def cleanup(self):
        with self.lock:
            with self.db() as db:
                rows = db.execute("SELECT id FROM jobs WHERE expires<? AND status!='running'", (time.time(),)).fetchall()
                for row in rows:
                    shutil.rmtree(self.directory(row['id']), ignore_errors=True)
                    db.execute('DELETE FROM jobs WHERE id=?', (row['id'],))
            # Reap an orphan from a crash between directory creation and DB insert.
            with self.db() as db:
                known = {r[0] for r in db.execute('SELECT id FROM jobs')}
            for p in self.root.iterdir():
                if p.is_dir() and p.name not in known:
                    shutil.rmtree(p, ignore_errors=True)

    def output(self, ident):
        row = self.row(ident)
        if row['status'] != 'completed':
            raise JobError(409, 'tts_job_not_ready')
        return self.directory(ident) / ('audio.' + json.loads(row['payload'])['response_format'])

    def run_one(self):
        with self.lock:
            self.cleanup()
            with self.db() as db:
                row = db.execute("SELECT * FROM jobs WHERE status='queued' ORDER BY created LIMIT 1").fetchone()
                if not row:
                    return False
                db.execute("UPDATE jobs SET status='running', revision=revision+1 WHERE id=?", (row['id'],))
        ident = row['id']
        directory = self.directory(ident)
        payload = json.loads(row['payload'])
        try:
            pieces = self.split(payload['input'])
            for index in range(row['done'], len(pieces)):
                if self.stopping.is_set() or self.row(ident)['status'] != 'running':
                    return True
                with self.lock:
                    self.capacity()
                # A bounded piece uses the shared model lock; cancellation is cooperative.
                raw = self.synthesize(pieces[index], payload)
                with self.lock:
                    if self.row(ident)['status'] != 'running' or self.stopping.is_set():
                        return True
                    if self.used() + len(raw) > self.budget or shutil.disk_usage(self.root).free < self.min_free + len(raw):
                        raise JobError(503, 'tts_storage_busy')
                    temporary = directory / 'chunk.tmp'
                    temporary.write_bytes(raw)
                    os.replace(temporary, directory / f'{index:06d}.wav')
                    with self.db() as db:
                        db.execute('UPDATE jobs SET done=?, revision=revision+1 WHERE id=?', (index + 1, ident))
            manifest = directory / 'concat.txt'
            manifest.write_text('\n'.join(f"file '{index:06d}.wav'" for index in range(len(pieces))))
            ext = payload['response_format']
            temporary = directory / ('audio.tmp.' + ext)
            # ffmpeg reads disk chunks and writes output without buffering a long recording in RAM.
            args = ['ffmpeg', '-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '1', '-i', str(manifest)]
            args += ['-c:a', 'libmp3lame', '-b:a', '128k'] if ext == 'mp3' else ['-c:a', 'pcm_s16le']
            with self.lock:
                self.capacity()
            assembly_bytes = sum(p.stat().st_size for p in directory.glob('*.wav'))
            if self.used() + assembly_bytes > self.budget or shutil.disk_usage(self.root).free < self.min_free + assembly_bytes:
                raise JobError(503, 'tts_storage_busy')
            subprocess.run(args + [str(temporary)], check=True, capture_output=True, timeout=180)
            with self.lock:
                if self.row(ident)['status'] == 'running' and not self.stopping.is_set():
                    os.replace(temporary, directory / ('audio.' + ext))
                    with self.db() as db:
                        db.execute("UPDATE jobs SET status='completed', reserved=0, revision=revision+1 WHERE id=?", (ident,))
                    for p in directory.glob('*.wav'):
                        if p.name != 'audio.wav':
                            p.unlink()
                    manifest.unlink(missing_ok=True)
                else:
                    temporary.unlink(missing_ok=True)
        except Exception as exc:
            with self.db() as db:
                db.execute("UPDATE jobs SET status='failed', error=?, revision=revision+1 WHERE id=? AND status='running'",
                           (exc.message if isinstance(exc, JobError) else 'tts_generation_failed', ident))
        finally:
            if self.stopping.is_set():
                with self.db() as db:
                    db.execute("UPDATE jobs SET status='queued', revision=revision+1 WHERE id=? AND status='running'", (ident,))
        return True

    def start(self):
        if self.thread and self.thread.is_alive():
            return
        def work():
            while not self.stopping.is_set():
                try:
                    if self.run_one():
                        continue
                except Exception:
                    import logging
                    logging.exception('TTS queue maintenance failed')
                self.wake.wait(2)
                self.wake.clear()
        self.thread = threading.Thread(target=work, daemon=True)
        self.thread.start()

    def stop(self):
        self.stopping.set()
        self.wake.set()
        if self.thread:
            self.thread.join(timeout=15)
