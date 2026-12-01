"""Local HTTP handshake for browser extensions."""
import json
import logging
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock, Thread
from datetime import datetime, timezone
from .kb import PLATFORMS, _utc, parse, validate

DEFAULT_PORT = 8765


def make_server(kb, port=DEFAULT_PORT):
    lock = Lock()
    counts = {p: {} for p in PLATFORMS}
    refresh_lock = Lock()
    running = False
    pending = False

    def refresh():
        nonlocal running, pending
        while True:
            error = None
            try:
                kb.refresh_index()
            except Exception:
                logging.exception('Background index refresh failed')
                error = 'Search index refresh failed; run another sync to retry.'
            try:
                with lock:
                    state = read_state(kb)
                    for platform in PLATFORMS:
                        state[platform]['index_error'] = error
                    kb._write(kb.folder / '.sync' / 'state.json', json.dumps(state))
            except OSError:
                logging.exception('Could not save index refresh status')
            with refresh_lock:
                if not pending:
                    running = False
                    return
                pending = False

    def schedule_refresh():
        nonlocal running, pending
        with refresh_lock:
            if running:
                pending = True
            else:
                running = True
                Thread(target=refresh, daemon=True).start()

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
                self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
                self.send_header('Access-Control-Allow-Headers', 'Content-Type')
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self):
            self.respond(204 if self.origin() else 403)

        def do_GET(self):
            if not self.origin():
                self.respond(403, {'error': 'extension origin required'})
            elif self.path == '/state':
                with lock:
                    self.respond(200, read_state(kb))
            else:
                self.respond(404, {'error': 'unknown endpoint'})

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
                    if self.path == '/state':
                        result = read_state(kb)
                    elif self.path == '/save':
                        conversation = validate(data.get('conversation'))
                        if 'project_known' in data and not isinstance(data['project_known'], bool):
                            raise ValueError('invalid project_known')
                        path = kb._find(conversation.platform, conversation.chat_id) if data.get('export') is True or data.get('project_known') is False else None
                        old = parse(path.read_text(encoding='utf-8'))[0] if path else None
                        if old and data.get('project_known') is False:
                            conversation.project = old.project
                        if old and data.get('export') is True and conversation.updated <= old.updated:
                            saved = 'unchanged'
                        else:
                            if old and conversation.platform == 'claude':
                                conversation.project = old.project
                            saved = kb.save(conversation)
                        key = saved.split('+')[-1]
                        platform_counts = counts[conversation.platform]
                        platform_counts[key] = platform_counts.get(key, 0) + 1
                        result = {'result': saved}
                    elif self.path == '/finish':
                        result = finish(kb, data, counts)
                        schedule_refresh()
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
        if 'project_known' in item and not isinstance(item['project_known'], bool):
            raise ValueError('invalid project_known')
        updated = _utc(item.get('updated'))
        path = kb._find(platform, item['chat_id'])
        old = parse(path.read_text(encoding='utf-8')) if path else None
        if not old or updated > old[0].updated or (data.get('export') is not True and (item['archived'] != old[0].archived or (item.get('project_known') is not False and item.get('project') != old[0].project))):
            needed.append(item['chat_id'])
    return {'needed': needed}


def empty_state():
    return {'last_good_sync': None, 'watermark': None, 'last_counts': {},
            'degraded_reason': None, 'degraded_since': None, 'logged_out': False, 'index_error': None}


def read_state(kb):
    try:
        data = json.loads((kb.folder / '.sync' / 'state.json').read_text(encoding='utf-8'))
        if not isinstance(data, dict):
            raise ValueError('invalid state')
        result = {}
        for platform in PLATFORMS:
            state = data.get(platform, {})
            if not isinstance(state, dict):
                raise ValueError('invalid state')
            result[platform] = empty_state() | state
            if any(result[platform][k] is not None and not isinstance(result[platform][k], str)
                   for k in ('last_good_sync', 'watermark', 'degraded_reason', 'degraded_since', 'index_error')):
                raise ValueError('invalid state')
            if not isinstance(result[platform]['logged_out'], bool):
                raise ValueError('invalid state')
            if not isinstance(result[platform]['last_counts'], dict):
                raise ValueError('invalid state')
        return result
    except (OSError, ValueError, UnicodeError):
        return {p: empty_state() for p in PLATFORMS}


def finish(kb, data, counts):
    platform, outcome = data.get('platform'), data.get('outcome')
    if platform not in PLATFORMS or outcome not in ('ok', 'degraded', 'interrupted', 'logged_out'):
        raise ValueError('invalid platform or outcome')
    reason, watermark, full_list = data.get('reason'), data.get('watermark'), data.get('full_list')
    present_list = data.get('present_list')
    organization = data.get('organization')
    if organization is not None and (platform != 'claude' or not isinstance(organization, str) or not re.fullmatch(r'[A-Za-z0-9_-]+', organization)):
        raise ValueError('invalid organization')
    if reason is not None and not isinstance(reason, str):
        raise ValueError('invalid reason')
    if outcome == 'degraded' and not reason:
        raise ValueError('degraded requires a reason')
    if watermark is not None:
        watermark = _utc(watermark)
    if full_list is not None and (not isinstance(full_list, list) or any(
            not isinstance(i, str) or not re.fullmatch(r'[A-Za-z0-9_-]+', i) for i in full_list)):
        raise ValueError('invalid full_list')
    if full_list is not None and outcome != 'ok':
        raise ValueError('full_list requires a successful sync')
    if present_list is not None and (outcome != 'ok' or full_list is not None or not isinstance(present_list, list) or any(
            not isinstance(i, str) or not re.fullmatch(r'[A-Za-z0-9_-]+', i) for i in present_list)):
        raise ValueError('invalid present_list')
    unresolved_projects = data.get('unresolved_projects', 0)
    if type(unresolved_projects) is not int or unresolved_projects < 0:
        raise ValueError('invalid unresolved_projects')
    unchanged = data.get('unchanged', 0)
    if type(unchanged) is not int or unchanged < 0:
        raise ValueError('invalid unchanged')
    state = read_state(kb)
    current = state[platform]
    now = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    if full_list is not None:
        present = set(full_list)
        scope = None
        if organization is not None:
            organizations = current.get('organizations', {})
            if not isinstance(organizations, dict) or any(not isinstance(ids, list) or any(not isinstance(i, str) for i in ids) for ids in organizations.values()):
                organizations = {}
            scope = set(organizations.get(organization, [])) | present
            for org, ids in organizations.items():
                if org != organization:
                    organizations[org] = [i for i in ids if i not in present]
            organizations[organization] = sorted(scope)
            current['organizations'] = organizations
        for c in kb.conversations():
            if c.platform != platform or (scope is not None and c.chat_id not in scope):
                continue
            path = kb._find(platform, c.chat_id)
            front = path.read_text(encoding='utf-8').split('\n---\n', 1)[0]
            gone = '\nstatus: no longer on the Platform' in front
            if c.chat_id in present and gone:
                kb.mark_present(platform, c.chat_id)
            elif c.chat_id not in present and not gone:
                kb.mark_gone(platform, c.chat_id, now)
    elif present_list is not None:
        for chat_id in present_list:
            path = kb._find(platform, chat_id)
            if path and '\nstatus: no longer on the Platform' in path.read_text(encoding='utf-8').split('\n---\n', 1)[0]:
                kb.mark_present(platform, chat_id)
    current['last_counts'] = counts[platform].copy()
    if unchanged:
        current['last_counts']['unchanged'] = current['last_counts'].get('unchanged', 0) + unchanged
    if unresolved_projects:
        current['last_counts']['unresolved_projects'] = unresolved_projects
    if outcome in ('ok', 'degraded', 'logged_out'):
        current['logged_out'] = outcome == 'logged_out'
    if outcome == 'ok':
        current['last_good_sync'] = now
        if watermark is not None and (current['watermark'] is None or watermark > current['watermark']):
            current['watermark'] = watermark
        current['degraded_reason'] = current['degraded_since'] = None
    elif outcome == 'logged_out':
        current['degraded_reason'] = current['degraded_since'] = None
    elif outcome == 'degraded':
        if current['degraded_since'] is None:
            current['degraded_since'] = now
        current['degraded_reason'] = reason
    kb._write(kb.folder / '.sync' / 'state.json', json.dumps(state))
    counts[platform].clear()
    return current
