"""Google AI Ultra discovery, fail-closed no-quota-API state, and local history attribution."""
from contextlib import nullcontext
import json
import pytest
import yaml

from test_quota import api
from test_discovery import discover_config

hist = api._history


def test_discover_google_ai_ultra_from_pool_config_and_account_store(tmp_path):
    from hermes_cli.web_server_profiles import _hermes_home_scope
    from agent.secret_scope import set_secret_scope, reset_secret_scope

    # 1. Credential pool entry discovers google-ai-ultra.
    pool_home = tmp_path / 'pool'
    pool_home.mkdir()
    (pool_home / 'config.yaml').write_text('{}\n')
    (pool_home / 'auth.json').write_text(json.dumps({
        'credential_pool': {'google-ai-ultra': [{'id': 'g1', 'auth_type': 'oauth'}]}
    }))
    token = set_secret_scope({})
    try:
        with _hermes_home_scope(pool_home):
            assert api.discover() == [{'id': 'google-ai-ultra', 'route': 'google-ai-ultra'}]
    finally:
        reset_secret_scope(token)

    # 2. model.provider discovers google-ai-ultra.
    cfg_home = tmp_path / 'cfg'
    cfg_home.mkdir()
    assert discover_config(cfg_home, {'model': {'provider': 'google-ai-ultra'}}) == [
        {'id': 'google-ai-ultra', 'route': 'google-ai-ultra'}
    ]

    # 3. credentials/google_accounts.json discovers google-ai-ultra only when non-empty.
    store_home = tmp_path / 'store'
    (store_home / 'credentials').mkdir(parents=True)
    (store_home / 'config.yaml').write_text('{}\n')
    (store_home / 'credentials' / 'google_accounts.json').write_text(json.dumps({'accounts': {}}))
    token = set_secret_scope({})
    try:
        with _hermes_home_scope(store_home):
            assert api.discover() == []
            (store_home / 'credentials' / 'google_accounts.json').write_text(
                json.dumps({'accounts': {'sub-123': {'sub': 'sub-123'}}})
            )
            assert api.discover() == [{'id': 'google-ai-ultra', 'route': 'google-ai-ultra'}]
    finally:
        reset_secret_scope(token)


@pytest.mark.parametrize('disabled', ['false', 'off', 'no', '0', False])
def test_discover_google_ai_ultra_honors_disabled_flag(tmp_path, disabled):
    from hermes_cli.web_server_profiles import _hermes_home_scope
    from agent.secret_scope import set_secret_scope, reset_secret_scope

    (tmp_path / 'config.yaml').write_text(yaml.safe_dump({
        'providers': {'google-ai-ultra': {'enabled': disabled}},
    }))
    (tmp_path / 'auth.json').write_text(json.dumps({
        'credential_pool': {'google-ai-ultra': [{'id': 'g1', 'auth_type': 'oauth'}]}
    }))
    token = set_secret_scope({})
    try:
        with _hermes_home_scope(tmp_path):
            assert api.discover() == []
    finally:
        reset_secret_scope(token)


def test_fetch_google_ai_ultra_fails_closed_without_network(tmp_path, monkeypatch):
    from hermes_cli.web_server_profiles import _hermes_home_scope

    monkeypatch.setattr(api, 'get_json', lambda *a, **kw: (_ for _ in ()).throw(AssertionError('no outbound HTTP')))
    (tmp_path / 'config.yaml').write_text('model:\n  provider: google-ai-ultra\n')

    with _hermes_home_scope(tmp_path):
        # Without any Google AI Ultra credentials, report credentials.missing.
        missing = api.cached_provider({'id': 'google-ai-ultra', 'route': 'google-ai-ultra'}, (str(tmp_path), 'sig1'))
        assert missing['status'] == 'unavailable'
        assert missing['problem'] == {'code': 'credentials.missing', 'params': {}, 'retryable': False}
        assert missing['windows'] == []
        assert missing['name'] == 'Google AI Ultra'
        assert missing['url'] == 'https://ai.dev/ultra'

        # With credentials, report explicit provider.noQuotaApi (never fabricated windows).
        (tmp_path / 'auth.json').write_text(json.dumps({
            'credential_pool': {'google-ai-ultra': [{'id': 'g1', 'auth_type': 'oauth'}]}
        }))
        no_api = api.cached_provider({'id': 'google-ai-ultra', 'route': 'google-ai-ultra'}, (str(tmp_path), 'sig2'))
        assert no_api['status'] == 'unavailable'
        assert no_api['problem'] == {'code': 'provider.noQuotaApi', 'params': {}, 'retryable': False}
        assert no_api['windows'] == []
        assert no_api['facts'] == []


def test_signature_changes_on_google_accounts_login_and_logout(tmp_path, monkeypatch):
    monkeypatch.setenv('HERMES_HOME', str(tmp_path))
    (tmp_path / 'config.yaml').write_text('{}\n')
    before = api._signature(tmp_path)

    creds = tmp_path / 'credentials'
    creds.mkdir()
    store = creds / 'google_accounts.json'
    store.write_text(json.dumps({'accounts': {'sub-1': {'access_token': 'tok-a'}}}))
    signed_in = api._signature(tmp_path)
    assert signed_in != before

    # Same sub rotating its token must keep the signature stable.
    store.write_text(json.dumps({'accounts': {'sub-1': {'access_token': 'tok-b'}}}))
    assert api._signature(tmp_path) == signed_in

    # Signing out changes the signature.
    store.write_text(json.dumps({'accounts': {}}))
    assert api._signature(tmp_path) != signed_in


def test_history_classifies_google_ai_ultra_without_stealing_gemini_api_key():
    ultra_with_url = {
        'billing_provider': 'google-ai-ultra',
        'billing_base_url': 'https://generativelanguage.googleapis.com/v1beta',
    }
    ultra_no_url = {
        'billing_provider': 'google-ai-ultra',
        'billing_base_url': '',
    }
    gemini_api_key = {
        'billing_provider': 'gemini',
        'billing_base_url': 'https://generativelanguage.googleapis.com/v1beta',
    }
    google_api_key = {
        'billing_provider': 'google',
        'billing_base_url': 'https://generativelanguage.googleapis.com/v1beta',
    }
    third_party = {
        'billing_provider': 'google-ai-ultra',
        'billing_base_url': 'https://proxy.example/v1beta',
    }

    assert hist.classify(ultra_with_url) == 'google-ai-ultra'
    assert hist.classify(ultra_no_url) == 'google-ai-ultra'
    assert hist.classify(gemini_api_key) is None
    assert hist.classify(google_api_key) is None
    assert hist.classify(third_party) is None


def test_history_route_accepts_google_ai_ultra(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    import hermes_cli.web_server_profiles as profiles

    monkeypatch.setattr(profiles, '_config_profile_scope', lambda p: nullcontext())
    active = []
    monkeypatch.setattr(api, 'discover', lambda: active)
    app = FastAPI()
    app.include_router(api.router)
    client = TestClient(app)

    assert client.get('/history?provider=google-ai-ultra').status_code == 404
    active.append({'id': 'google-ai-ultra', 'route': 'google-ai-ultra'})
    res = client.get('/history?provider=google-ai-ultra')
    assert res.status_code == 200
    assert res.json()['provider'] == 'google-ai-ultra'
