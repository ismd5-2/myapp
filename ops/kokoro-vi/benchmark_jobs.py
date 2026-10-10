"""Manual bounded live benchmark. Restart requires an explicit staging container argument."""
import argparse
import json
import os
import re
import subprocess
import time
import urllib.request

parser = argparse.ArgumentParser()
parser.add_argument('--url', required=True)
parser.add_argument('--token-file', required=True, help='Private dotenv file containing KOKORO_API_TOKEN')
parser.add_argument('--restart-container', default='', help='Explicit isolated staging container; sends SIGKILL after one checkpoint')
args = parser.parse_args()
token = dict(line.strip().split('=', 1) for line in open(args.token_file) if line.strip() and '=' in line)['KOKORO_API_TOKEN']
def call(path, body=None):
    req = urllib.request.Request(args.url.rstrip('/') + path, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=20) as response:
        return json.load(response)
peak_memory = peak_cpu = 0
def sample():
    global peak_memory, peak_cpu
    if not args.restart_container:
        return
    stat = json.loads(subprocess.check_output(['docker', 'stats', '--no-stream', '--format', '{{json .}}', args.restart_container]))
    match = re.match(r'([0-9.]+)([A-Za-z]+)', stat['MemUsage'].split('/')[0].strip())
    if match:
        peak_memory = max(peak_memory, float(match[1]) * {'MiB': 1, 'GiB': 1024, 'KiB': 1/1024, 'B': 1/1048576}[match[2]])
    peak_cpu = max(peak_cpu, float(stat['CPUPerc'].rstrip('%')))
text = 'Xin chào QuangIT. Đây là kiểm thử phục hồi văn bản dài với hàng đợi bất đồng bộ. ' * 12
start = time.monotonic()
job = call('/v1/jobs', dict(input=text, voice='diem_trinh', speed=1, response_format='wav'))
ident = job['id']
restarted = False
checkpoint = 0
while time.monotonic() - start < 300:
    try:
        job = call('/v1/jobs/' + ident)
    except Exception:
        if restarted:
            time.sleep(1)
            continue
        raise
    sample()
    if job['status'] == 'failed':
        raise RuntimeError(job)
    if args.restart_container and not restarted and job['completedChunks'] >= 1:
        checkpoint = job['completedChunks']
        subprocess.run(['docker', 'kill', args.restart_container], check=True, stdout=subprocess.DEVNULL)
        subprocess.run(['docker', 'start', args.restart_container], check=True, stdout=subprocess.DEVNULL)
        restarted = True
        time.sleep(2)
        continue
    if job['status'] == 'completed':
        break
    time.sleep(1)
assert job['status'] == 'completed', job
req = urllib.request.Request(args.url.rstrip('/') + '/v1/jobs/' + ident + '/audio', headers={'Authorization': 'Bearer ' + token})
with urllib.request.urlopen(req, timeout=20) as response:
    audio = response.read()
assert audio[:4] == b'RIFF'
print(json.dumps(dict(characters=len(text), chunks=job['totalChunks'], checkpointBeforeSIGKILL=checkpoint,
                      elapsedSeconds=round(time.monotonic()-start, 2), wavBytes=len(audio),
                      peakSampleMiB=round(peak_memory, 2), peakSampleCPUPercent=peak_cpu,
                      restartResume='PASS' if restarted else 'NOT_RUN')))
