import json
import threading
from http.client import HTTPConnection
from pathlib import Path

import pytest

from memoryforall.kb import KnowledgeBase
from memoryforall.sync import make_server


@pytest.fixture
def server(tmp_path, fake):
    httpd = make_server(KnowledgeBase(tmp_path, fake), 0)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield httpd
    httpd.shutdown()
    thread.join()
    httpd.server_close()


def request(server, path, body=None, origin='chrome-extension://test', method='POST'):
    conn = HTTPConnection('127.0.0.1', server.server_port)
    headers = {'Content-Type': 'application/json'}
    if origin is not None:
        headers['Origin'] = origin
    conn.request(method, path, json.dumps(body) if body is not None else None, headers)
    response = conn.getresponse()
    raw = response.read()
    result = response.status, dict(response.getheaders()), json.loads(raw) if raw else None
    conn.close()
    return result


def test_shared_handshake(server):
    fixtures = json.loads((Path(__file__).parents[1] / 'fixtures' / 'handshake.json').read_text())
    for example in fixtures:
        status, _, body = request(server, example['path'], example['request'])
        assert status == example['status']
        assert body == example['response']


def test_needs_and_save_rules(server):
    conversation = {'platform': 'chatgpt', 'chat_id': 'one', 'title': 'First',
                    'created': '2025-01-01T00:00:00Z', 'updated': '2025-01-02T00:00:00Z', 'messages': []}
    def save(**changes):
        return request(server, '/save', {'conversation': conversation | changes})[2]
    def needs(**changes):
        item = {'chat_id': 'one', 'updated': conversation['updated'], 'archived': False, 'project': None} | changes
        return request(server, '/needs', {'platform': 'chatgpt', 'items': [item]})[2]['needed']
    assert needs() == ['one']
    assert save() == {'result': 'created'}
    assert needs() == []
    assert needs(updated='2025-01-01T00:00:00Z') == []
    assert needs(updated='2025-01-03T00:00:00Z') == ['one']
    assert needs(archived=True) == ['one']
    assert needs(project='Project') == ['one']
    assert save() == {'result': 'unchanged'}
    assert save(updated='2025-01-03T00:00:00Z') == {'result': 'updated'}
    assert save(updated='2025-01-04T00:00:00Z', title='Renamed') == {'result': 'renamed+updated'}
    status, _, body = request(server, '/save', {'conversation': conversation | {'chat_id': '../bad'}})
    assert status == 400 and 'chat_id' in body['error']


def test_origin_and_preflight(server):
    for origin in (None, 'https://example.com', 'chrome-extension://', 'chrome-extension://ok.evil/path'):
        assert request(server, '/needs', {}, origin=origin)[0] == 403
    status, headers, _ = request(server, '/needs', origin='chrome-extension://abc', method='OPTIONS')
    assert status == 204
    assert headers['Access-Control-Allow-Origin'] == 'chrome-extension://abc'
    assert 'POST' in headers['Access-Control-Allow-Methods']


def test_invalid_request_body(server):
    status, _, body = request(server, '/needs', [])
    assert status == 400 and 'object' in body['error']


def test_serve_cli_port(tmp_path, fake, monkeypatch):
    from memoryforall import cli, sync
    monkeypatch.setenv('MEMORYFORALL_CONFIG_DIR', str(tmp_path))
    (tmp_path / 'settings.json').write_text(json.dumps({'serve_port': 8766}))
    ports = []
    class Server:
        def serve_forever(self): pass
        def server_close(self): pass
    monkeypatch.setattr(sync, 'make_server', lambda kb, port: ports.append(port) or Server())
    assert cli.main(['serve', '--kb', str(tmp_path)], embedder=fake) == 0
    assert cli.main(['serve', '--kb', str(tmp_path), '--port', '9876'], embedder=fake) == 0
    assert ports == [8766, 9876]
