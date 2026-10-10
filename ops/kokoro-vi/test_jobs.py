"""CPU-free regression of persistence, concurrency admission, cancel/resume and disk output."""
import io
import tempfile
import unittest
import wave
from jobs import Jobs, JobError


def audio(text, payload):
    out = io.BytesIO()
    with wave.open(out, 'wb') as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(24000)
        wav.writeframes(b'\0\0' * 1200)
    return out.getvalue()


class QueueTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.q = Jobs(self.tmp.name, lambda text: [text[i:i+5] for i in range(0, len(text), 5)], audio,
                      budget=50_000_000, min_free=0, max_pending=1)
        self.payload = dict(input='abcdefghijk', voice='diem_trinh', speed=1, response_format='wav')

    def tearDown(self):
        self.q.stop()
        self.tmp.cleanup()

    def test_cancel_resume_and_admission(self):
        job = self.q.create(self.payload)
        with self.assertRaises(JobError) as busy:
            self.q.create(self.payload)
        self.assertEqual(busy.exception.status, 503)
        self.assertEqual(self.q.action(job['id'], 'cancel')['status'], 'cancelled')
        self.assertFalse(self.q.run_one())
        self.q.action(job['id'], 'resume')
        self.q.run_one()
        self.assertEqual(self.q.get(job['id'])['status'], 'completed')
        with wave.open(str(self.q.output(job['id']))) as wav:
            self.assertEqual(wav.getnframes(), 3600)

    def test_checkpoint_restart(self):
        calls = []
        def fail(text, payload):
            calls.append(text)
            if len(calls) == 2:
                raise RuntimeError('interrupted')
            return audio(text, payload)
        self.q.synthesize = fail
        job = self.q.create(self.payload)
        self.q.run_one()
        self.assertEqual(self.q.get(job['id'])['completedChunks'], 1)
        self.q = Jobs(self.tmp.name, self.q.split, audio, budget=50_000_000, min_free=0)
        self.q.action(job['id'], 'resume')
        self.q.run_one()
        self.assertEqual(self.q.get(job['id'])['status'], 'completed')
        self.assertEqual(self.q.get(job['id'])['completedChunks'], 3)

    def test_expiry_and_path_isolation(self):
        job = self.q.create(self.payload)
        with self.assertRaises(JobError):
            self.q.get('../jobs.sqlite')
        with self.q.db() as db:
            db.execute('UPDATE jobs SET expires=0 WHERE id=?', (job['id'],))
        self.q.cleanup()
        with self.assertRaises(JobError):
            self.q.get(job['id'])
        self.assertFalse(self.q.directory(job['id']).exists())

    def test_cancel_during_piece(self):
        job = self.q.create(self.payload)
        def cancel(text, payload):
            self.q.action(job['id'], 'cancel')
            return audio(text, payload)
        self.q.synthesize = cancel
        self.q.run_one()
        self.assertEqual(self.q.get(job['id'])['status'], 'cancelled')
        self.assertEqual(self.q.get(job['id'])['completedChunks'], 0)

    def test_storage_budget(self):
        self.q.budget = 1
        with self.assertRaises(JobError) as busy:
            self.q.create(self.payload)
        self.assertEqual(busy.exception.message, 'tts_storage_busy')

    def test_mp3(self):
        self.payload['response_format'] = 'mp3'
        job = self.q.create(self.payload)
        self.q.run_one()
        self.assertEqual(self.q.get(job['id'])['status'], 'completed')
        self.assertGreater(self.q.output(job['id']).stat().st_size, 100)


if __name__ == '__main__':
    unittest.main()
