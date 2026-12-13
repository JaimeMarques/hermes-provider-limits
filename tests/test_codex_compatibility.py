"""Codex ownership-aware refresh preserves the upstream 401/403 safety contract."""
import pytest

from test_quota import api
from test_oauth_refresh import FakePool, credential, synthetic_jwt


@pytest.mark.parametrize('status', [401, 403])
def test_owned_codex_refreshes_only_after_unauthorized(monkeypatch, tmp_path, status):
    monkeypatch.setenv('HOME', str(tmp_path))
    monkeypatch.setenv('HERMES_HOME', str(tmp_path / 'profile'))
    current = credential('openai-codex', source='device_code',
                         token=synthetic_jwt('account', exp=9_999_999_999))
    fresh = credential('openai-codex', source='device_code',
                       token=synthetic_jwt('account', exp=9_999_999_998))
    pool = FakePool(current, fresh)
    requests = []
    rejected = api.QuotaError('synthetic rejection', status=status)

    def get_json(url, headers):
        assert url == 'https://chatgpt.com/backend-api/wham/usage'
        assert headers['ChatGPT-Account-Id'] == 'account'
        requests.append(headers['Authorization'])
        if len(requests) == 1:
            raise rejected
        return {'rate_limit': {'primary_window': {'used_percent': 12, 'limit_window_seconds': 18000}}}

    monkeypatch.setattr(api._oauth_refresh, 'load_pool', lambda _provider: pool)
    monkeypatch.setattr(api, 'get_json', get_json)
    if status == 401:
        result = api.fetch_provider({'id': 'openai-codex'})
        assert result['windows'][0]['used_percent'] == 12
        assert pool.refresh_calls == [(current.access_token, current.id)]
        assert requests == [f'Bearer {current.access_token}', f'Bearer {fresh.access_token}']
    else:
        with pytest.raises(api.QuotaError) as error:
            api.fetch_provider({'id': 'openai-codex'})
        assert error.value is rejected
        assert pool.refresh_calls == []
        assert requests == [f'Bearer {current.access_token}']


@pytest.fixture
def singleton(monkeypatch):
    from hermes_cli import auth_codex
    from types import SimpleNamespace
    import json
    api._quota_cache.clear()
    rows = []
    monkeypatch.setattr(api._oauth_refresh, 'load_pool', lambda _: SimpleNamespace(entries=lambda: rows))
    login = dict(provider='openai-codex', auth_mode='chatgpt', source='hermes-auth-store',
                 base_url='https://chatgpt.com/backend-api/codex', api_key=synthetic_jwt('private-A', exp=9999999999))
    def resolve(*, read_only, refresh_if_expiring):
        assert read_only and not refresh_if_expiring
        return login.copy()
    monkeypatch.setattr(auth_codex, 'resolve_codex_runtime_credentials', resolve)
    monkeypatch.setattr(api._oauth_refresh, 'codex_singleton_tokens', lambda: {'access_token': login.get('api_key')})
    monkeypatch.setattr(api._oauth_refresh, '_refresh_owned', lambda *args: pytest.fail('must not rotate'))
    calls = []
    def get(url, headers):
        assert url == 'https://chatgpt.com/backend-api/wham/usage'
        assert headers['Authorization'] == 'Bearer ' + login['api_key']
        calls.append(headers['ChatGPT-Account-Id'])
        return {'credits': {'balance': '42368.7921'}, 'rate_limit': {'limit_reached': True}}
    monkeypatch.setattr(api, 'get_json', get)
    def snapshot():
        row = api.provider_snapshot({'id':'openai-codex'}, ('default','stable'))
        assert 'private-' not in json.dumps(row)
        assert not login.get('api_key') or login['api_key'] not in json.dumps(row)
        return row
    yield snapshot, login, rows, calls
    api._quota_cache.clear()


def test_singleton_read_only_credits_cache_and_logout(singleton):
    snapshot, login, rows, calls = singleton
    result = snapshot()
    assert result['status'] == 'ok' and result['limit_reached']
    assert result['facts'][0]['value'] == '42368.7921'
    assert snapshot()['account_key'] == result['account_key']
    assert calls == ['private-A']
    login['api_key'] = synthetic_jwt('private-B', exp=9999999999)
    assert snapshot()['account_key'] != result['account_key']
    assert calls == ['private-A', 'private-B']
    login.clear()
    assert snapshot()['facts'] == []


@pytest.mark.parametrize('case', ['proxy','pool','unverified','expired','foreign','dead','mismatch','broken'])
def test_singleton_never_bypasses_untrusted_or_failed_pool(singleton, monkeypatch, case):
    snapshot, login, rows, calls = singleton
    if case == 'proxy':
        login['base_url'] = 'https://example.invalid/backend-api/codex'
    elif case == 'pool':
        login['source'] = 'credential_pool'
    elif case == 'unverified':
        login['api_key'] = 'opaque'
    elif case == 'expired':
        login['api_key'] = synthetic_jwt('private-A', exp=1)
    elif case == 'mismatch':
        monkeypatch.setattr(api._oauth_refresh, 'codex_singleton_tokens', lambda: {})
    elif case == 'broken':
        monkeypatch.setattr(api._oauth_refresh, 'load_pool', lambda _: 1/0)
    else:
        rows.append(credential('openai-codex', source='external' if case == 'foreign' else 'device_code',
                               token=login['api_key'], last_status='dead' if case == 'dead' else None))
    assert not snapshot()['facts'] and calls == []


def test_singleton_unauthorized_does_not_retry(singleton, monkeypatch):
    snapshot, login, rows, calls = singleton
    def reject(*args):
        calls.append(401)
        raise api.QuotaError('untrusted', status=401, code='auth.rejected')
    monkeypatch.setattr(api, 'get_json', reject)
    assert snapshot()['problem']['code'] == 'auth.rejected'
    assert calls == [401]


def test_singleton_inflight_account_change_discards_result(singleton, monkeypatch):
    snapshot, login, rows, calls = singleton
    def replace_login(*args):
        login['api_key'] = synthetic_jwt('private-B', exp=9999999999)
        return {'credits': {'balance': '123.45'}}
    monkeypatch.setattr(api, 'get_json', replace_login)
    result = snapshot()
    assert not result['facts'] and result['problem']['code'] == 'account.changed'
