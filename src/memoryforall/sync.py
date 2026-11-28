"""Local HTTP handshake for browser extensions."""
import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock
from .kb import PLATFORMS, _utc, parse, validate

DEFAULT_PORT = 8765


def make_server(kb, port=DEFAULT_PORT):
    lock = Lock()

    class Handler(BaseHTTPRequestHandler):
        def origin(self):
            origin = self.headers.get('Origin', '')
            return origin if re.fullmatch(r'chrome-extension://[a-zA-Z0-9_-]+', origin) else None

        def respond(self, status, body=None):
            data = json.dumps(body).encode() if body is not None else b''
            self.send_response(status)
            if self.origin():
                self.send_header('Access-Control-Allow-Origin', self.origin())
                self.send_header('Vary', 'Origin')
                self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
                self.send_header('Access-Control-Allow-Headers', 'Content-Type')
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self):
            self.respond(204 if self.origin() else 403)
        def do_POST(self):
            if not self.origin():
                self.respond(403, {'error': 'extension origin required'})
                return
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if not 1 <= length <= 10000000:
                    raise ValueError('invalid content length')
                data = json.loads(self.rfile.read(length))
                if not isinstance(data, dict):
                    raise ValueError('request must be an object')
                with lock:
                    if self.path == '/save':
                        result = {'result': kb.save(validate(data.get('conversation')))}
                    elif self.path == '/needs':
                        result = needs(kb, data)
                    else:
                        self.respond(404, {'error': 'unknown endpoint'})
                        return
                self.respond(200, result)
            except (ValueError, TypeError, UnicodeDecodeError) as e:
                self.respond(400, {'error': str(e)})

    return ThreadingHTTPServer(('127.0.0.1', port), Handler)


def needs(kb, data):
    platform, items = data.get('platform'), data.get('items')
    if platform not in PLATFORMS or not isinstance(items, list):
        raise ValueError('invalid platform or items')
    needed = []
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get('chat_id'), str) or not re.fullmatch(r'[A-Za-z0-9_-]+', item['chat_id']):
            raise ValueError('invalid chat_id')
        if not isinstance(item.get('archived'), bool) or (item.get('project') is not None and not isinstance(item['project'], str)):
            raise ValueError('invalid archived or project')
        updated = _utc(item.get('updated'))
        path = kb._find(platform, item['chat_id'])
        old = parse(path.read_text(encoding='utf-8')) if path else None
        if not old or updated > old[0].updated or item['archived'] != old[0].archived or item.get('project') != old[0].project:
            needed.append(item['chat_id'])
    return {'needed': needed}
