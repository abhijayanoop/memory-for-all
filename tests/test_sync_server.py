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


def test_unknown_project_preserves_existing_mark(server, tmp_path):
    from memoryforall.kb import parse
    chat = {'platform': 'claude', 'chat_id': 'one', 'title': 'First', 'created': '2025-01-01T00:00:00Z',
            'updated': '2025-01-02T00:00:00Z', 'messages': [], 'project': 'Work', 'archived': False}
    assert request(server, '/save', {'conversation': chat})[0] == 200
    item = {key: chat[key] for key in ('chat_id', 'updated', 'project', 'archived')} | {'project': None, 'project_known': False}
    assert request(server, '/needs', {'platform': 'claude', 'items': [item]})[2]['needed'] == []
    newer = chat | {'updated': '2025-01-03T00:00:00Z', 'project': None}
    assert request(server, '/save', {'conversation': newer, 'project_known': False})[0] == 200
    path = next((tmp_path / 'claude').rglob('*.md'))
    saved = parse(path.read_text(encoding='utf-8'))[0]
    assert saved.project == 'Work' and saved.updated == newer['updated']
    assert request(server, '/save', {'conversation': newer})[0] == 200
    assert parse(path.read_text(encoding='utf-8'))[0].project is None


def test_older_snapshot_keeps_newer_content_when_marks_change(server, tmp_path):
    chat = {'platform': 'chatgpt', 'chat_id': 'one', 'title': 'New', 'created': '2025-01-01T00:00:00Z',
            'updated': '2025-01-03T00:00:00Z', 'messages': [{'sender': 'user', 'text': 'new text'}]}
    request(server, '/save', {'conversation': chat})
    old = chat | {'title': 'Old', 'updated': '2025-01-02T00:00:00Z', 'archived': True,
                  'messages': [{'sender': 'user', 'text': 'old text'}]}
    assert request(server, '/save', {'conversation': old})[2]['result'] == 'updated'
    from memoryforall.kb import parse
    saved = parse(next((tmp_path / 'chatgpt').rglob('*.md')).read_text(encoding='utf-8'))[0]
    assert saved.title == 'New' and saved.updated == chat['updated'] and saved.messages[0].text == 'new text' and saved.archived


def test_finish_counts_skipped_unchanged(server):
    state = request(server, '/finish', {'platform': 'chatgpt', 'outcome': 'ok', 'unchanged': 3})[2]
    assert state['last_counts']['unchanged'] == 3
    assert request(server, '/finish', {'platform': 'chatgpt', 'outcome': 'ok', 'unchanged': -1})[0] == 400


def test_claude_organization_sync_only_marks_chats_in_that_organization(server, tmp_path):
    chat = {'platform': 'claude', 'title': 'Chat', 'created': '2025-01-01T00:00:00Z',
            'updated': '2025-01-02T00:00:00Z', 'messages': []}
    for chat_id in ('one', 'two'):
        assert request(server, '/save', {'conversation': chat | {'chat_id': chat_id}})[0] == 200
    def finish(org, ids):
        return request(server, '/finish', {'platform': 'claude', 'outcome': 'ok', 'organization': org, 'full_list': ids})
    assert finish('org-one', ['one'])[0] == 200
    assert finish('org-two', ['two'])[0] == 200
    paths = {p.stem.rsplit('-', 1)[-1]: p for p in (tmp_path / 'claude').rglob('*.md')}
    assert 'no longer on the Platform' not in paths['one'].read_text(encoding='utf-8')
    assert finish('org-one', [])[0] == 200
    assert 'no longer on the Platform' in paths['one'].read_text(encoding='utf-8')
    assert 'no longer on the Platform' not in paths['two'].read_text(encoding='utf-8')
    assert finish('org-one', ['one'])[0] == 200
    assert 'status: on platform' in paths['one'].read_text(encoding='utf-8')


def test_failed_sync_cannot_reconcile_a_partial_list(server, tmp_path):
    chat = {'platform': 'claude', 'chat_id': 'one', 'title': 'Chat', 'created': '2025-01-01T00:00:00Z',
            'updated': '2025-01-02T00:00:00Z', 'messages': []}
    assert request(server, '/save', {'conversation': chat})[0] == 200
    status, _, _ = request(server, '/finish', {'platform': 'claude', 'outcome': 'degraded', 'reason': 'partial', 'full_list': []})
    assert status == 400
    assert 'no longer on the Platform' not in next((tmp_path / 'claude').rglob('*.md')).read_text(encoding='utf-8')


def test_present_list_restores_seen_chats_without_marking_others_gone(server, tmp_path):
    chat = {'platform': 'chatgpt', 'title': 'Chat', 'created': '2025-01-01T00:00:00Z',
            'updated': '2025-01-02T00:00:00Z', 'messages': []}
    for chat_id in ('one', 'two'):
        assert request(server, '/save', {'conversation': chat | {'chat_id': chat_id}})[0] == 200
    assert request(server, '/finish', {'platform': 'chatgpt', 'outcome': 'ok', 'full_list': ['two']})[0] == 200
    assert request(server, '/finish', {'platform': 'chatgpt', 'outcome': 'ok', 'present_list': ['one']})[0] == 200
    for path in (tmp_path / 'chatgpt').rglob('*.md'):
        assert 'no longer on the Platform' not in path.read_text(encoding='utf-8')


def test_damaged_organization_state_does_not_block_sync(server, tmp_path):
    folder = tmp_path / '.sync'
    folder.mkdir(exist_ok=True)
    (folder / 'state.json').write_text(json.dumps({'claude': {'organizations': 'damaged'}}), encoding='utf-8')
    status, _, _ = request(server, '/finish', {'platform': 'claude', 'outcome': 'ok', 'organization': 'org', 'full_list': []})
    assert status == 200


def test_background_refresh_failure_is_visible_and_clears_after_retry(tmp_path, fake):
    kb = KnowledgeBase(tmp_path, fake)
    done = threading.Event()
    def fail():
        done.set()
        raise RuntimeError('index failed')
    kb.refresh_index = fail
    httpd = make_server(kb, 0)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        assert request(httpd, '/finish', {'platform':'chatgpt','outcome':'ok'})[0] == 200
        assert done.wait(5)
        for _ in range(100):
            state = request(httpd, '/state', {})[2]
            if state['chatgpt'].get('index_error'):
                break
            threading.Event().wait(.02)
        assert state['chatgpt']['index_error']
        kb.refresh_index = lambda: None
        assert request(httpd, '/finish', {'platform':'chatgpt','outcome':'ok'})[0] == 200
        for _ in range(100):
            state = request(httpd, '/state', {})[2]
            if not state['chatgpt'].get('index_error'):
                break
            threading.Event().wait(.02)
        assert state['chatgpt']['index_error'] is None
    finally:
        httpd.shutdown()
        thread.join()
        httpd.server_close()


def test_index_state_write_failure_does_not_block_later_refresh(tmp_path, fake):
    kb = KnowledgeBase(tmp_path, fake)
    failed, refreshed = threading.Event(), threading.Event()
    write = kb._write
    calls = 0
    def fail_once(path, content):
        if 'refresh' in threading.current_thread().name and not failed.is_set():
            failed.set()
            raise OSError('temporary write failure')
        return write(path, content)
    def refresh():
        nonlocal calls
        calls += 1
        if calls == 2:
            refreshed.set()
    kb._write, kb.refresh_index = fail_once, refresh
    httpd = make_server(kb, 0)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        assert request(httpd, '/finish', {'platform':'chatgpt','outcome':'ok'})[0] == 200
        assert failed.wait(5)
        assert request(httpd, '/finish', {'platform':'chatgpt','outcome':'ok'})[0] == 200
        assert refreshed.wait(2)
    finally:
        httpd.shutdown()
        thread.join()
        httpd.server_close()


def test_export_preserves_newer_chat_and_claude_project(server, tmp_path):
    chat = {'platform': 'claude', 'chat_id': 'one', 'title': 'First', 'created': '2025-01-01T00:00:00Z',
            'updated': '2025-01-02T00:00:00Z', 'messages': [], 'project': 'Work', 'archived': True}
    assert request(server, '/save', {'conversation': chat})[2]['result'] == 'created'
    older = chat | {'updated': '2025-01-01T00:00:00Z', 'project': None, 'archived': False}
    item = {key: older[key] for key in ('chat_id', 'updated', 'project', 'archived')}
    assert request(server, '/needs', {'platform': 'claude', 'items': [item], 'export': True})[2]['needed'] == []
    assert request(server, '/save', {'conversation': older, 'export': True})[2]['result'] == 'unchanged'
    newer = older | {'updated': '2025-01-03T00:00:00Z'}
    assert request(server, '/save', {'conversation': newer, 'export': True})[2]['result'] == 'updated'
    from memoryforall.kb import parse
    saved = parse(next((tmp_path / 'claude').rglob('*.md')).read_text(encoding='utf-8'))[0]
    assert saved.project == 'Work'
    assert saved.updated == '2025-01-03T00:00:00Z'


def test_invalid_request_body(server):
    status, _, body = request(server, '/needs', [])
    assert status == 400 and 'object' in body['error']


def test_unresolved_projects_are_recorded(server):
    status, _, state = request(server, '/finish', {'platform': 'claude', 'outcome': 'ok', 'unresolved_projects': 2})
    assert status == 200 and state['last_counts']['unresolved_projects'] == 2
    assert request(server, '/finish', {'platform': 'claude', 'outcome': 'ok', 'unresolved_projects': -1})[0] == 400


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


def test_finish_and_state(server, tmp_path, capsys, fake, monkeypatch):
    from memoryforall import cli
    conversation = {'platform': 'claude', 'chat_id': 'one', 'title': 'First',
                    'created': '2025-01-01T00:00:00Z', 'updated': '2025-01-02T00:00:00Z', 'messages': []}
    assert request(server, '/save', {'conversation': conversation})[0] == 200
    path = next((tmp_path / 'claude').rglob('*.md'))
    path.write_text(path.read_text(encoding='utf-8') + 'my notes', encoding='utf-8')
    def finish(**kwargs):
        return request(server, '/finish', {'platform': 'claude'} | kwargs)
    status, _, state = finish(outcome='ok', watermark='2025-01-02T00:00:00Z', full_list=[])
    assert status == 200 and state['watermark'] == '2025-01-02T00:00:00Z'
    assert state['last_counts']['created'] == 1
    assert 'no longer on the Platform' in path.read_text(encoding='utf-8')
    status, _, state = finish(outcome='degraded', reason='missing field', watermark='2025-02-01T00:00:00Z')
    assert status == 200 and state['watermark'] == '2025-01-02T00:00:00Z'
    assert state['degraded_reason'] == 'missing field' and state['degraded_since']
    monkeypatch.setenv('MEMORYFORALL_CONFIG_DIR', str(tmp_path / 'config'))
    assert cli.main(['status', '--kb', str(tmp_path)], embedder=fake) == 0
    assert 'sync degraded since' in capsys.readouterr().out
    status, _, state = finish(outcome='logged_out')
    assert status == 200 and state['logged_out'] and state['degraded_reason'] is None
    assert cli.main(['status', '--kb', str(tmp_path)], embedder=fake) == 0
    assert 'please log in to claude.ai' in capsys.readouterr().out
    status, _, state = finish(outcome='ok', full_list=['one'])
    assert not state['logged_out']
    assert status == 200 and state['degraded_reason'] is None
    assert 'status: on platform' in path.read_text(encoding='utf-8')
    assert 'my notes' in path.read_text(encoding='utf-8')
    assert request(server, '/state', method='GET')[2]['claude'] == state
    (tmp_path / '.sync' / 'state.json').write_text('broken', encoding='utf-8')
    assert request(server, '/state', method='GET')[2]['claude']['watermark'] is None
    assert finish(outcome='interrupted')[0] == 200


def test_finish_refreshes_search_in_background(tmp_path, fake):
    kb = KnowledgeBase(tmp_path, fake)
    httpd = make_server(kb, 0)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    started, release, done = threading.Event(), threading.Event(), threading.Event()
    refresh = kb.refresh_index
    def blocked_refresh():
        started.set()
        release.wait(5)
        try:
            refresh()
        finally:
            done.set()
    kb.refresh_index = blocked_refresh
    try:
        conversation = {'platform': 'claude', 'chat_id': 'new', 'title': 'New',
                        'created': '2025-01-01T00:00:00Z', 'updated': '2025-01-02T00:00:00Z',
                        'messages': [{'sender': 'user', 'text': 'unique pineapple'}]}
        assert request(httpd, '/save', {'conversation': conversation})[0] == 200
        assert request(httpd, '/finish', {'platform': 'claude', 'outcome': 'ok'})[0] == 200
        assert started.wait(2)
        assert not done.is_set()
        release.set()
        assert done.wait(5)
        assert any(hit.chunk.chat_id == 'new' for hit in kb.search('pineapple'))
    finally:
        release.set()
        httpd.shutdown()
        thread.join()
        httpd.server_close()


def test_finish_coalesces_refreshes_and_recovers_from_failure(tmp_path, fake, caplog):
    kb = KnowledgeBase(tmp_path, fake)
    kb.refresh_index()
    httpd = make_server(kb, 0)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    started, release, second, complete = (threading.Event() for _ in range(4))
    calls = []
    def refresh():
        calls.append(1)
        if len(calls) == 1:
            started.set()
            release.wait(5)
            raise RuntimeError('refresh failed')
        second.set()
        complete.wait(5)
    kb.refresh_index = refresh
    try:
        finish = {'platform': 'claude', 'outcome': 'ok'}
        assert request(httpd, '/finish', finish)[0] == 200
        assert started.wait(2)
        for _ in range(4):
            assert request(httpd, '/finish', finish)[0] == 200
        assert len(calls) == 1
        release.set()
        assert second.wait(2)
        assert len(calls) == 2
        assert 'Background index refresh failed' in caplog.text
        assert kb.search('anything') == []
        assert request(httpd, '/state', method='GET')[0] == 200
    finally:
        release.set()
        complete.set()
        httpd.shutdown()
        thread.join()
        httpd.server_close()


def test_extension_can_read_state_with_post(server):
    status, _, state = request(server, '/state', {})
    assert status == 200
    assert 'claude' in state and 'chatgpt' in state
    assert request(server, '/state', {}, origin=None)[0] == 403
    assert request(server, '/state', {}, origin='https://example.com')[0] == 403
