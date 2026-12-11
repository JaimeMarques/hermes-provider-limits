"""Antigravity DirectSDK (agy) discovery, normalization, fail-closed fetch, and history attribution."""
from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
import json
import sys
from types import SimpleNamespace
import pytest
import yaml

from test_quota import api
from test_discovery import discover_config

hist = api._history
PROVIDER_ID = 'antigravity-subscription-directsdk'

SAMPLE_AGY_RAW = {
    'conversation_id': '',
    'status': 'SUCCESS',
    'response': '',
    'duration_seconds': 0,
    'num_turns': 0,
    'usage': {'input_tokens': 0, 'output_tokens': 0, 'total_tokens': 0},
    'command': {
        'name': 'usage',
        'data': {
            'description': 'Within each group, models share a weekly limit and a 5-hour limit.',
            'groups': [
                {
                    'name': 'Gemini Models',
                    'description': 'Models within this group: Gemini 4 Neon, Gemini 4 Carbon',
                    'buckets': [
                        {
                            'id': 'gemini-weekly',
                            'name': 'Weekly Limit Remaining',
                            'window': 'weekly',
                            'remaining_fraction': 0.98,
                            'reset_time': '2026-12-17T23:19:14Z',
                        },
                        {
                            'id': 'gemini-5h',
                            'name': 'Five Hour Limit Remaining',
                            'window': '5h',
                            'remaining_fraction': 0.92,
                            'reset_time': '2026-12-11T04:19:14Z',
                        },
                    ],
                },
                {
                    'name': 'Claude and GPT models',
                    'description': 'Models within this group: Claude Opus 5.5, Claude Sonnet 5.5',
                    'buckets': [
                        {
                            'id': '3p-weekly',
                            'name': 'Weekly Limit Remaining',
                            'window': 'weekly',
                            'remaining_fraction': 1,
                        },
                        {
                            'id': '3p-5h',
                            'name': 'Five Hour Limit Remaining',
                            'window': '5h',
                            'remaining_fraction': 1,
                        },
                    ],
                },
            ],
        },
    },
}


class _FakeProfile:
    def __init__(self, snapshot=None, *, accept_force=True, error=None):
        self.calls = []
        self._snapshot = snapshot
        self._error = error
        if not accept_force:
            self.fetch_account_usage = self._fetch_no_force

    def fetch_account_usage(self, *, base_url=None, api_key=None, force_refresh=False):
        self.calls.append({'force_refresh': force_refresh})
        if self._error is not None:
            raise self._error
        return self._snapshot

    def _fetch_no_force(self, *, base_url=None, api_key=None):
        self.calls.append({'force_refresh': None})
        if self._error is not None:
            raise self._error
        return self._snapshot


def test_discover_antigravity_from_registered_plugin_and_config_aliases(tmp_path, monkeypatch):
    from hermes_cli.web_server_profiles import _hermes_home_scope
    from agent.secret_scope import set_secret_scope, reset_secret_scope

    # 1. Absent plugin and empty config -> not discovered.
    monkeypatch.setattr(api, '_get_antigravity_profile', lambda: None)
    empty = tmp_path / 'empty'
    empty.mkdir()
    assert discover_config(empty, {}) == []

    # 2. Installed & registered plugin profile discovers provider even with empty config.
    monkeypatch.setattr(api, '_get_antigravity_profile', lambda: _FakeProfile())
    assert discover_config(empty, {}) == [{'id': PROVIDER_ID, 'route': PROVIDER_ID}]

    # 3. plugins.disabled suppresses discovery even if a profile object is present.
    for disabled_name in (PROVIDER_ID, f'model-providers/{PROVIDER_ID}'):
        assert discover_config(empty, {'plugins': {'disabled': [disabled_name]}}) == []

    # 4. model.provider canonical name or alias discovers provider even without plugin loaded yet.
    monkeypatch.setattr(api, '_get_antigravity_profile', lambda: None)
    for alias in (PROVIDER_ID, 'antigravity', 'agy', 'antigravity-directsdk'):
        sub = tmp_path / f'alias-{alias}'
        sub.mkdir()
        assert discover_config(sub, {'model': {'provider': alias}}) == [
            {'id': PROVIDER_ID, 'route': PROVIDER_ID}
        ]

    # 5. providers.<name>.enabled: false suppresses discovery.
    monkeypatch.setattr(api, '_get_antigravity_profile', lambda: _FakeProfile())
    token = set_secret_scope({})
    try:
        with _hermes_home_scope(empty):
            (empty / 'config.yaml').write_text(yaml.safe_dump({
                'providers': {PROVIDER_ID: {'enabled': False}}
            }))
            assert api.discover() == []
            (empty / 'config.yaml').write_text(yaml.safe_dump({
                'providers': {'antigravity': {'enabled': 'off'}}
            }))
            assert api.discover() == []
    finally:
        reset_secret_scope(token)


def test_normalize_antigravity_raw_groups_and_argon_bucket():
    raw = json.loads(json.dumps(SAMPLE_AGY_RAW))
    raw['command']['data']['groups'].append({
        'name': 'Gemini 4 Argon',
        'buckets': [{
            'id': 'gemini-argon-wtu-weekly',
            'name': 'Gemini 4 Argon Weekly Limit',
            'window': 'weekly',
            'remaining_fraction': 0.75,
            'reset_time': '2026-12-20T00:00:00Z',
        }],
    })
    snap = SimpleNamespace(
        provider=PROVIDER_ID,
        source='agy_cli',
        fetched_at=datetime.now(timezone.utc),
        plan='Google AI Ultra',
        windows=(),
        raw=raw,
        unavailable_reason=None,
    )
    result = api.normalize_antigravity(snap)
    assert result['source'] == 'agy · /usage'
    assert result['plan'] == 'Google AI Ultra'
    assert result['facts'] == []
    windows = result['windows']
    # 5h is sorted before weekly within each group; group order is preserved.
    assert [(w['id'], w['group'], w['period_seconds']) for w in windows] == [
        ('gemini-5h', 'Gemini Models', 18000.0),
        ('gemini-weekly', 'Gemini Models', 604800.0),
        ('3p-5h', 'Claude and GPT models', 18000.0),
        ('3p-weekly', 'Claude and GPT models', 604800.0),
        ('gemini-argon-wtu-weekly', 'Gemini 4 Argon', 604800.0),
    ]
    assert windows[0]['used_percent'] == pytest.approx(8.0)
    assert windows[0]['remaining_percent'] == pytest.approx(92.0)
    assert windows[0]['reset_at'] == '2026-12-11T04:19:14+00:00'
    assert windows[0]['display'] == {
        'label': {'kind': 'period', 'value': 5, 'unit': 'hour'},
        'group': {'kind': 'literal', 'value': 'Gemini Models'},
    }
    assert windows[1]['used_percent'] == pytest.approx(2.0)
    assert windows[2]['used_percent'] == pytest.approx(0.0)
    assert windows[2]['reset_at'] is None
    assert windows[4]['used_percent'] == pytest.approx(25.0)


def test_normalize_antigravity_exhausted_and_invalid_fractions():
    raw = {'groups': [{
        'name': 'Gemini Models',
        'buckets': [
            {'id': 'gemini-5h', 'window': '5h', 'reset_time': '2026-12-11T04:00:00Z'},
            {'id': 'gemini-weekly', 'window': 'weekly', 'remaining_fraction': 1.5},
            {'id': 'bad-bool', 'window': '5h', 'remaining_fraction': True},
        ],
    }]}
    windows = api.normalize_antigravity({'raw': raw})['windows']
    by_id = {w['id']: w for w in windows}
    # Omitted remaining_fraction with reset_time means exhausted (100% used).
    assert by_id['gemini-5h']['used_percent'] == 100.0
    assert by_id['gemini-5h']['remaining_percent'] == 0.0
    # Out-of-range or boolean fractions stay unknown, never fabricated.
    assert by_id['gemini-weekly']['used_percent'] is None
    assert by_id['bad-bool']['used_percent'] is None


def test_normalize_antigravity_fallback_from_snapshot_windows():
    reset = datetime(2026, 12, 17, 23, 19, 14, tzinfo=timezone.utc)
    snap = SimpleNamespace(
        raw=None,
        plan=None,
        windows=(
            SimpleNamespace(label='Gemini (Weekly)', used_percent=12.5, reset_at=reset),
            SimpleNamespace(label='Gemini (5h)', used_percent=30.0, reset_at=reset),
            SimpleNamespace(label='Claude/GPT (Weekly)', used_percent=0.0, reset_at=None),
            SimpleNamespace(label='Gemini 4 Argon (Weekly)', used_percent=5.0, reset_at=reset),
        ),
    )
    windows = api.normalize_antigravity(snap)['windows']
    assert [(w['id'], w['group'], w['period_seconds'], w['used_percent']) for w in windows] == [
        ('gemini-5h', 'Gemini Models', 18000.0, 30.0),
        ('gemini-weekly', 'Gemini Models', 604800.0, 12.5),
        ('3p-weekly', 'Claude and GPT models', 604800.0, 0.0),
        ('antigravity-3', 'Gemini 4 Argon', 604800.0, 5.0),
    ]


def test_fetch_antigravity_uses_directsdk_hook_and_fails_closed(monkeypatch):
    monkeypatch.setattr(api, 'get_json', lambda *a, **kw: (_ for _ in ()).throw(AssertionError('no outbound HTTP')))
    now = 1_800_000_000.0
    monkeypatch.setattr(api, '_clock', lambda: now)
    monkeypatch.setattr(api._quota_cache, '_clock', lambda: now)

    # 1. Missing profile -> hard credentials.missing.
    monkeypatch.setattr(api, '_get_antigravity_profile', lambda: None)
    missing = api.cached_provider({'id': PROVIDER_ID, 'route': PROVIDER_ID}, ('p', 's1'))
    assert missing['status'] == 'unavailable'
    assert missing['problem'] == {'code': 'credentials.missing', 'params': {}, 'retryable': False}
    assert missing['name'] == 'Gemini · Antigravity'
    assert missing['url'] == 'https://antigravity.google'

    # 2. Healthy DirectSDK snapshot -> ok with force_refresh=True and 120s cache floor.
    snap = SimpleNamespace(
        fetched_at=datetime.fromtimestamp(now, timezone.utc),
        plan=None, windows=(), raw=SAMPLE_AGY_RAW, unavailable_reason=None,
    )
    profile = _FakeProfile(snap)
    monkeypatch.setattr(api, '_get_antigravity_profile', lambda: profile)
    ok = api.cached_provider({'id': PROVIDER_ID, 'route': PROVIDER_ID}, ('p', 's2'))
    assert ok['status'] == 'ok'
    assert len(ok['windows']) == 4
    assert profile.calls == [{'force_refresh': True}]

    # Cached within 120s floor: zero extra hook calls.
    now += 60.0
    cached = api.cached_provider({'id': PROVIDER_ID, 'route': PROVIDER_ID}, ('p', 's2'))
    assert cached['status'] == 'ok'
    assert len(profile.calls) == 1

    # 3. Transient failure (still authenticated) -> stale bounded retention.
    now += 120.0
    profile._snapshot = None
    monkeypatch.setattr(api, '_antigravity_authenticated', lambda _p: True)
    stale = api.cached_provider({'id': PROVIDER_ID, 'route': PROVIDER_ID}, ('p', 's2'))
    assert stale['status'] == 'stale'
    assert stale['problem']['code'] == 'provider.fetchFailed'
    assert len(stale['windows']) == 4

    # 4. Logged out (is_authenticated == False) -> hard credentials.missing revokes stale data.
    now += 180.0
    monkeypatch.setattr(api, '_antigravity_authenticated', lambda _p: False)
    revoked = api.cached_provider({'id': PROVIDER_ID, 'route': PROVIDER_ID}, ('p', 's2'))
    assert revoked['status'] == 'unavailable'
    assert revoked['problem']['code'] == 'credentials.missing'
    assert revoked['windows'] == []

    # 5. Snapshot with unavailable_reason or fetched_at > 900s fails closed without leaking text.
    stale_snap = SimpleNamespace(
        fetched_at=datetime.fromtimestamp(now - 950.0, timezone.utc),
        plan=None, windows=(), raw=SAMPLE_AGY_RAW, unavailable_reason=None,
    )
    profile_old = _FakeProfile(stale_snap, accept_force=False)
    monkeypatch.setattr(api, '_get_antigravity_profile', lambda: profile_old)
    expired = api.cached_provider({'id': PROVIDER_ID, 'route': PROVIDER_ID}, ('p', 's3'))
    assert expired['status'] == 'unavailable'
    assert expired['problem']['code'] == 'provider.fetchFailed'
    assert profile_old.calls == [{'force_refresh': None}]

    reason_snap = SimpleNamespace(
        fetched_at=datetime.fromtimestamp(now, timezone.utc),
        plan=None, windows=(), raw=SAMPLE_AGY_RAW, unavailable_reason='secret-token-leak',
    )
    monkeypatch.setattr(api, '_get_antigravity_profile', lambda: _FakeProfile(reason_snap))
    errored = api.cached_provider({'id': PROVIDER_ID, 'route': PROVIDER_ID}, ('p', 's4'))
    assert errored['status'] == 'unavailable'
    assert 'secret-token-leak' not in (errored['error'] or '')


def test_signature_changes_when_antigravity_plugin_installed_or_disabled(tmp_path, monkeypatch):
    monkeypatch.setenv('HERMES_HOME', str(tmp_path))
    (tmp_path / 'config.yaml').write_text('{}\n')
    before = api._signature(tmp_path)

    plugin_init = tmp_path / 'plugins' / PROVIDER_ID / '__init__.py'
    plugin_init.parent.mkdir(parents=True)
    plugin_init.write_text('# plugin\n')
    installed = api._signature(tmp_path)
    assert installed != before

    (tmp_path / 'config.yaml').write_text(yaml.safe_dump({'plugins': {'disabled': [PROVIDER_ID]}}))
    disabled = api._signature(tmp_path)
    assert disabled != installed


def test_history_classifies_antigravity_strictly():
    assert hist.classify({'billing_provider': PROVIDER_ID, 'billing_base_url': 'agy://local'}) == PROVIDER_ID
    assert hist.classify({'billing_provider': 'agy', 'billing_base_url': 'agy://local'}) == PROVIDER_ID
    assert hist.classify({'billing_provider': PROVIDER_ID, 'billing_base_url': ''}) == PROVIDER_ID
    assert hist.classify({'billing_provider': 'antigravity', 'billing_base_url': ''}) == PROVIDER_ID
    assert hist.classify({'billing_provider': 'antigravity-directsdk', 'billing_base_url': ''}) == PROVIDER_ID
    # Never steal http://local, third-party URLs, Google AI Ultra, or plain Gemini API keys.
    assert hist.classify({'billing_provider': 'custom', 'billing_base_url': 'http://local/v1'}) is None
    assert hist.classify({'billing_provider': PROVIDER_ID, 'billing_base_url': 'https://proxy.example/v1'}) is None
    assert hist.classify({'billing_provider': 'google-ai-ultra', 'billing_base_url': 'https://generativelanguage.googleapis.com/v1beta'}) == 'google-ai-ultra'
    assert hist.classify({'billing_provider': 'gemini', 'billing_base_url': 'https://generativelanguage.googleapis.com/v1beta'}) is None


def test_history_route_accepts_antigravity(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    import hermes_cli.web_server_profiles as profiles

    monkeypatch.setattr(profiles, '_config_profile_scope', lambda p: nullcontext())
    active = []
    monkeypatch.setattr(api, 'discover', lambda: active)
    app = FastAPI()
    app.include_router(api.router)
    client = TestClient(app)

    assert client.get(f'/history?provider={PROVIDER_ID}').status_code == 404
    active.append({'id': PROVIDER_ID, 'route': PROVIDER_ID})
    res = client.get(f'/history?provider={PROVIDER_ID}')
    assert res.status_code == 200
    assert res.json()['provider'] == PROVIDER_ID
