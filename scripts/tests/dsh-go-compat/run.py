"""Exercise the IPA-revision DSH Go Dart client through an authenticated loopback SSH forward.

Usage: python run.py --mobile /path/to/dsh-go --dart /path/to/dart-sdk/bin/dart /path/to/dsh
Requires Python 3.11+, AsyncSSH 2.24.1, git and a built NousQuest CLI.
"""
import argparse
import asyncio
from contextlib import AsyncExitStack, asynccontextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import subprocess
import tempfile
import threading

import asyncssh

LOOP = '127.0.0.1'
MOBILE = 'd7977c0190262a62ac71ea1df9c9c419d548b753'
CLIENT_SRC = 'packages/dsh_client/lib/src'
MARKER = 'NQ-IPHONE-OK'


def export_client(repo, target):
    prefix = ['git', '-C', repo]
    files = subprocess.check_output([*prefix, 'ls-tree', '-r', '--name-only', MOBILE, CLIENT_SRC], text=True)
    (target / 'src').mkdir()
    for name in files.splitlines():
        path = target / 'src' / Path(name).relative_to(CLIENT_SRC)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(subprocess.check_output([*prefix, 'show', f'{MOBILE}:{name}']))
    shutil.copyfile(Path(__file__).with_name('chat.dart'), target / 'chat.dart')


def provider(key, hits):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass  # No request bodies or credentials in test output.

        def do_POST(self):
            if self.headers.get('x-api-key') != key and self.headers.get('Authorization') != 'Bearer ' + key:
                return self.send_error(401)
            if self.path.split('?')[0] != '/anthropic/v1/messages' and self.path.split('?')[0] != '/v1/messages':
                return self.send_error(404)
            body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            hits.append('Reply with the fixture marker.' in json.dumps(body['messages']))
            events = [
                dict(type='message_start', message=dict(id='local-response', model='local',
                     usage=dict(input_tokens=3, output_tokens=0))),
                dict(type='content_block_start', index=0, content_block=dict(type='text', text='')),
                *(dict(type='content_block_delta', index=0, delta=dict(type='text_delta', text=part))
                  for part in ['NQ-', 'IPHONE-OK']),
                dict(type='content_block_stop', index=0),
                dict(type='message_delta', delta=dict(stop_reason='end_turn'), usage=dict(output_tokens=2)),
                dict(type='message_stop'),
            ]
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.end_headers()
            for event in events:
                self.wfile.write(f'data: {json.dumps(event)}\n\n'.encode())
                self.wfile.flush()
    return Handler


@asynccontextmanager
async def child(*args, env, cwd, stdin=asyncio.subprocess.DEVNULL):
    process = await asyncio.create_subprocess_exec(*args, cwd=cwd, env=env, stdin=stdin,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT, start_new_session=True)
    try:
        yield process
    finally:
        if process.returncode is None:
            os.killpg(process.pid, signal.SIGTERM)
            try:
                await asyncio.wait_for(process.communicate(), 5)
            except TimeoutError:
                os.killpg(process.pid, signal.SIGKILL)
                await process.communicate()


async def endpoint(process, diagnostics):
    while line := await process.stdout.readline():
        match = re.search(rb'dsh (?:web|desktop): http://127\.0\.0\.1:(\d+)/\?token=([^\s]+)', line)
        if match:
            return int(match[1]), match[2]
        diagnostics.append(re.sub(r'token=[^\s&]+', 'token=<redacted>', line.decode(errors='replace').strip()))
    raise RuntimeError('web startup failed: ' + '\n'.join(diagnostics[-5:]))


async def forward(stack, web_port):
    host_key = asyncssh.generate_private_key('ssh-ed25519')
    user_key = asyncssh.generate_private_key('ssh-ed25519')
    public_key = user_key.convert_to_public()

    class FixtureSSH(asyncssh.SSHServer):
        def begin_auth(self, username):
            return True

        def public_key_auth_supported(self):
            return True

        def validate_public_key(self, username, key):
            return username == 'fixture' and key == public_key

        def connection_requested(self, dest_host, dest_port, *_):
            return dest_host == LOOP and dest_port == web_port

    ssh = await stack.enter_async_context(await asyncssh.listen(LOOP, 0, server_factory=FixtureSSH,
        server_host_keys=[host_key], config=None))
    options = dict(username='fixture', config=None, agent_path=None,
                   known_hosts=([host_key.convert_to_public()], [], []))
    try:
        async with asyncssh.connect(LOOP, ssh.get_port(), **options,
                                    client_keys=[asyncssh.generate_private_key('ssh-ed25519')]):
            raise RuntimeError('invalid SSH key accepted')
    except asyncssh.PermissionDenied:
        pass
    conn = await stack.enter_async_context(await asyncssh.connect(LOOP, ssh.get_port(), **options, client_keys=[user_key]))
    listener = await stack.enter_async_context(await conn.forward_local_port(LOOP, 0, LOOP, web_port))
    return listener.get_port()


def desktop_command(executable, root):
    return [executable, f'--user-data-dir={root / "chromium"}', '--use-mock-keychain',
            '--disable-background-networking', '--disable-component-update', '--disable-gpu',
            '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']


async def run(options):
    with tempfile.TemporaryDirectory(prefix='nq-dsh-go-') as directory:
        root = Path(directory).resolve()
        work = root / 'workspace'
        work.mkdir()
        for name in ['home', 'tmp']:
            (root / name).mkdir()
        export_client(options.mobile, root)
        key = secrets.token_urlsafe(24)
        hits = []
        with ThreadingHTTPServer((LOOP, 0), provider(key, hits)) as model:
            thread = threading.Thread(target=model.serve_forever)
            thread.start()
            try:
                env = dict(HOME=str(root / 'home'), DSH_HOME=str(root / 'dsh'), DSH_AGENTS_HOME=str(root / 'agents'),
                           TMPDIR=str(root / 'tmp'), PATH='/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
                           XDG_CONFIG_HOME=str(root / 'config'), XDG_CACHE_HOME=str(root / 'cache'),
                           PUB_CACHE=str(root / 'pub'), CI='true', DART_SUPPRESS_ANALYTICS='true',
                           DEEPSEEK_API_KEY=key, DEEPSEEK_BASE_URL=f'http://{LOOP}:{model.server_port}', NO_COLOR='1')
                async with AsyncExitStack() as stack:
                    host_stdin = asyncio.subprocess.DEVNULL
                    if options.tauri:
                        resources = Path(options.cli[0]).resolve()
                        node = resources / 'runtime/primary-runtime/dependencies/node/bin/node'
                        command = [node, resources / 'desktop-host.mjs', resources]
                        env.update(DSH_PET_IN_PROCESS='1', DSH_DESKTOP_NODE_EXECUTABLE=str(node))
                        host_stdin = asyncio.subprocess.PIPE
                    elif options.desktop:
                        env.update(CFFIXED_USER_HOME=env['HOME'], ZDOTDIR=env['HOME'])
                        command = desktop_command(options.cli[0], root)
                    else:
                        command = [*options.cli, 'web', '--host', LOOP, '--port', '0', '--no-open']
                    web = await stack.enter_async_context(child(*command, env=env, cwd=work, stdin=host_stdin))
                    diagnostics = []
                    try:
                        web_port, token = await asyncio.wait_for(endpoint(web, diagnostics), 120 if options.tauri else 60)
                    except TimeoutError:
                        raise RuntimeError('web readiness timed out: ' + '\n'.join(diagnostics[-8:])) from None
                    print('Host announced its authenticated loopback URL', flush=True)
                    local_port = await forward(stack, web_port)
                    probe = await stack.enter_async_context(child(options.dart, root / 'chat.dart',
                        f'http://{LOOP}:{local_port}', f'{LOOP}:{web_port}', work,
                        cwd=root, env=env, stdin=asyncio.subprocess.PIPE))
                    probe.stdin.write(token + b'\n')
                    await probe.stdin.drain()
                    probe.stdin.close()
                    lines = []
                    try:
                        async with asyncio.timeout(40):
                            async for line in probe.stdout:
                                lines.append(line.decode(errors='replace').strip())
                            await probe.wait()
                    except TimeoutError:
                        raise RuntimeError(f'local provider calls={len(hits)}; probe timed out: ' + ' / '.join(lines[-16:])) from None
                    if probe.returncode:
                        raise RuntimeError('\n'.join(lines[-12:]).replace(key, '<redacted>').replace(token.decode(), '<redacted>'))
                    if not any(hits):
                        raise RuntimeError('local model did not receive the test prompt')
                    print('SSH key rejected/accepted; pinned host key; separate loopback forwarding port')
                    print(lines[-1])
            finally:
                model.shutdown()
                thread.join()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--tauri', action='store_true', help='start the desktop Host from unpacked macOS Tauri resources')
    modes.add_argument('--desktop', action='store_true', help='start the isolated macOS Electron shell')
    parser.add_argument('--mobile', required=True, type=Path)
    parser.add_argument('--dart', required=True, type=Path)
    parser.add_argument('cli', nargs='+', help='absolute executable and optional CLI entrypoint')
    asyncio.run(run(parser.parse_args()))
