"""Read-only account quotas. Provider secrets never cross the renderer boundary."""
from __future__ import annotations

import asyncio
import copy
from email.utils import parsedate_to_datetime
import hashlib
import importlib.util
import inspect
import json
import math
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from hermes_cli import __version__ as _hermes_version
from packaging.version import InvalidVersion, Version

# Old loaders ignore requires_hermes. Refuse backend import before registering
# routes or touching profile/credential APIs that those runtimes do not ship.
try:
    _supported_hermes = Version(_hermes_version) >= Version('0.21.3')
except InvalidVersion:
    _supported_hermes = False
if not _supported_hermes:
    raise RuntimeError(
        f'Provider Limits requires Hermes >=0.21.3; found {_hermes_version}. '
        'Upgrade Hermes before enabling this plugin.'
    )

from fastapi import APIRouter, HTTPException, Query

_history_spec = importlib.util.spec_from_file_location(__name__ + '_history', Path(__file__).with_name('history.py'))
_history = importlib.util.module_from_spec(_history_spec)
sys.modules[_history_spec.name] = _history
_history_spec.loader.exec_module(_history)

_cache_spec = importlib.util.spec_from_file_location(__name__ + '_quota_cache', Path(__file__).with_name('quota_cache.py'))
_quota_cache_module = importlib.util.module_from_spec(_cache_spec)
sys.modules[_cache_spec.name] = _quota_cache_module
_cache_spec.loader.exec_module(_quota_cache_module)
QuotaCache = _quota_cache_module.QuotaCache

_oauth_spec = importlib.util.spec_from_file_location(__name__ + '_oauth_refresh', Path(__file__).with_name('oauth_refresh.py'))
_oauth_refresh = importlib.util.module_from_spec(_oauth_spec)
sys.modules[_oauth_spec.name] = _oauth_refresh
_oauth_spec.loader.exec_module(_oauth_refresh)
request_with_owned_oauth = _oauth_refresh.request_with_owned_oauth

router = APIRouter()
TTL = 60
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36"
ANTIGRAVITY_PROVIDER_ID = "antigravity-subscription-directsdk"
ANTIGRAVITY_ALIASES = frozenset({
    ANTIGRAVITY_PROVIDER_ID, "antigravity", "agy", "antigravity-directsdk",
})
NAMES = {
    'venice': 'Venice', 'copilot': 'GitHub Copilot', 'openrouter': 'OpenRouter',
    "openai-codex": "Codex",
    "anthropic": "Claude",
    ANTIGRAVITY_PROVIDER_ID: "Gemini · Antigravity",
    "google-ai-ultra": "Google AI Ultra",
    "deepseekv4pro": "DeepSeek V4 Pro",
    "minimax": "MiniMax",
    "zai": "GLM · Z.ai",
}
LINKS = {
    'venice':'https://venice.ai', 'copilot':'https://github.com/settings/copilot',
    'openrouter':'https://openrouter.ai/settings/credits',
    "openai-codex": "https://chatgpt.com/codex/settings/usage",
    "anthropic": "https://claude.ai/settings/usage",
    ANTIGRAVITY_PROVIDER_ID: "https://antigravity.google",
    "google-ai-ultra": "https://ai.dev/ultra",
    "deepseekv4pro": "https://deepseekv4pro.com/dashboard",
    "minimax": "https://platform.minimax.io/console/usage",
    "zai": "https://z.ai/manage-apikey/subscription",
}
MINIMAX_USAGE_URL = "https://api.minimax.io/backend/account/token_plan/remains_percent"
_quota_cache = QuotaCache()
PROBLEM_PARAM_KEYS = {"upstream.http": frozenset({"status"})}
_clock = time.time

# Claude polls with one GET per refresh.
# The cedar_ember variant (Claude Code's own) carries the plain reply's
# windows and limits plus the reset grants.
CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage"
CLAUDE_USAGE_QUERY = "cedar_ember=1&skip_spend=1"
CLAUDE_RESET_PROBE_QUERY = "at_wall=1&skip_spend=1"
CLAUDE_RESET_PROBE_SECONDS = 3600.0


class _ResetProbes:
    """When each Claude login last ran the at_wall reset probe, and its answer."""

    def __init__(self, max_entries: int = 64):
        self._lock = threading.Lock()
        self._max_entries = max_entries
        self._seen: dict[tuple, tuple[float, object]] = {}

    def clear(self) -> None:
        with self._lock:
            self._seen.clear()

    def claim(self, key: tuple, now: float, *, allowed: bool) -> tuple[bool, object]:
        """Claim this hour's probe for ``key``, or return the last answer."""
        with self._lock:
            seen = self._seen.get(key)
            if seen is not None and 0 <= now - seen[0] < CLAUDE_RESET_PROBE_SECONDS:
                return False, copy.deepcopy(seen[1])
            if not allowed:
                return False, None
            self._seen[key] = (now, None)
            while len(self._seen) > self._max_entries:
                self._seen.pop(min(self._seen, key=lambda item: self._seen[item][0]))
            return True, None

    def record(self, key: tuple, at: float, answer) -> None:
        with self._lock:
            if key in self._seen and self._seen[key][0] == at:
                self._seen[key] = (at, copy.deepcopy(answer))


_claude_probes = _ResetProbes()


class QuotaError(Exception):
    """Only static, credential-free messages and allowlisted problem metadata are exposed."""

    def __init__(self, message, status=None, *, code="provider.fetchFailed", params=None,
                 retryable=None, retry_after=0.0, hard=False):
        super().__init__(message)
        self.status = status
        self.code = code
        self.params = dict(params or {})
        self.retryable = bool(status == 429) if retryable is None else bool(retryable)
        self.retry_after = retry_after
        self.hard = hard

    def problem(self):
        allowed = PROBLEM_PARAM_KEYS.get(self.code, ())
        params = {key: self.params[key] for key in allowed if key in self.params}
        return {"code": self.code, "params": params, "retryable": self.retryable}


def number(value):
    if value is None or value == "" or isinstance(value, bool):
        return None
    try:
        result = float(value)
        return result if math.isfinite(result) else None
    except (ValueError, TypeError):
        return None


def stamp(value):
    if value in (None, ""):
        return None
    try:
        n = number(value)
        if n is not None:
            if n <= 0:
                return None
            return datetime.fromtimestamp(n / 1000 if n > 1e11 else n, timezone.utc).isoformat()
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return dt.replace(tzinfo=dt.tzinfo or timezone.utc).isoformat()
    except (ValueError, TypeError, OverflowError, OSError):
        return None


def display_message(code, *args):
    value = {"kind": "message", "code": code}
    if args:
        value["args"] = list(args)
    return value


def display_literal(value):
    return {"kind": "literal", "value": str(value)}


def period_display(seconds):
    n = number(seconds)
    if n is None or n <= 0:
        return display_message("window.unspecified")
    for size, unit in ((86400, "day"), (3600, "hour"), (60, "minute")):
        if n % size == 0:
            return {"kind": "period", "value": n / size, "unit": unit}
    return {"kind": "period", "value": n, "unit": "second"}


def duration(seconds):
    n = number(seconds)
    if n is None or n <= 0:
        return "Janela não indicada"
    for size, unit in ((86400, "d"), (3600, "h"), (60, "min")):
        if n % size == 0:
            return f"{n / size:g} {unit}"
    return f"{n:g} s"


def window(key, label, group="Geral", *, used=None, limit=None, remaining=None,
           percent=None, reset=None, period=None, unit="%", details=None, unlimited=False,
           label_display=None, group_display=None, unit_code="percent", period_seconds=None):
    used, limit, remaining, percent = map(number, (used, limit, remaining, percent))
    period_seconds = number(period_seconds)
    if period_seconds is not None and period_seconds <= 0:
        period_seconds = None
    if remaining is None and limit is not None and used is not None:
        remaining = max(0, limit - used)
    if used is None and limit is not None and remaining is not None:
        used = max(0, limit - remaining)
    if percent is None and used is not None and limit is not None and limit > 0:
        percent = used / limit * 100
    # A missing numeric value stays unknown, never zero; overage stays visible.
    if percent is not None and percent < 0:
        percent = None
    return {"id": key, "label": label, "group": group, "used": used, "limit": limit,
            "remaining": remaining, "used_percent": percent,
            "remaining_percent": max(0, 100 - percent) if percent is not None else None,
            "reset_at": stamp(reset), "period": period, "period_seconds": period_seconds, "unit": unit,
            "details": details or [], "unlimited": unlimited,
            "display": {"label": label_display or display_literal(label),
                        "group": group_display or display_literal(group)},
            "unit_code": unit_code}


def fact(label, value, *, label_display=None, value_display=None, unit_code=None, url=None):
    result = {"label": label, "value": value,
              "display": {"label": label_display or display_literal(label)}}
    if value_display is not None:
        result["display"]["value"] = value_display
    if unit_code is not None:
        result["unit_code"] = unit_code
    if url is not None:
        # Optional: a provider page that shows what the API does not report.
        result["url"] = url
    return result


def reset_count(value):
    """Counts cross JSON into JavaScript: reject coercion and unsafe integers."""
    return int(value) if type(value) in (int, float) and 0 <= value < 2**53 and int(value) == value else None


def normalize_codex(payload):
    windows, facts = [], []
    groups = [("codex", "Codex", display_literal("Codex"), payload.get("rate_limit")),
              ("review", "Revisão de código", display_message("group.codeReview"), payload.get("code_review_rate_limit"))]
    for i, item in enumerate(payload.get("additional_rate_limits") or []):
        if isinstance(item, dict):
            raw_group = item.get("limit_name") or item.get("metered_feature")
            group = str(raw_group or "Limite adicional")
            group_display = display_literal(raw_group) if raw_group else display_message("group.additionalLimit")
            groups.append((f"additional-{i}", group, group_display, item.get("rate_limit")))
    for prefix, group, group_display, limits in groups:
        if not isinstance(limits, dict):
            continue
        for key, row in limits.items():
            if not isinstance(row, dict) or not key.endswith("window"):
                continue
            seconds = row.get("limit_window_seconds")
            label = duration(seconds)
            windows.append(window(f"{prefix}-{key}", label, group, percent=row.get("used_percent"),
                                  reset=row.get("reset_at"), period=label, period_seconds=seconds,
                                  label_display=period_display(seconds), group_display=group_display))
    credits = payload.get("credits") if isinstance(payload.get("credits"), dict) else {}
    balance = credits.get("balance")
    if credits.get("unlimited") is True:
        facts.append(fact("Créditos adicionais", "Ilimitados",
                          label_display=display_message("fact.additionalCredits"),
                          value_display=display_message("value.unlimited"), unit_code="codex_credit"))
    elif (number(balance) is not None and number(balance) >= 0 and
          (not isinstance(balance, str) or re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", balance.strip()))):
        facts.append(fact("Créditos adicionais", credits["balance"],
                          label_display=display_message("fact.additionalCredits"), unit_code="codex_credit"))
    resets = payload.get("rate_limit_reset_credits")
    count = reset_count(resets.get("available_count")) if isinstance(resets, dict) else None
    if count is not None:
        facts.append(fact("Reposições disponíveis", count,
                          label_display=display_message("fact.availableResets")))
    spend = payload.get("spend_control") or {}
    if number(spend.get("individual_limit")) is not None:
        facts.append(fact("Limite individual de despesa", spend["individual_limit"],
                          label_display=display_message("fact.individualSpendLimit")))
    limits = payload.get("rate_limit")
    return {"windows": windows, "facts": facts, "plan": payload.get("plan_type"),
            "limit_reached": isinstance(limits, dict) and limits.get("limit_reached") is True,
            "source": "chatgpt.com · wham/usage"}


def claude_reset_count(payload):
    """Read evaluated OAuth offers, not scheduled reset times (see README sources)."""
    cedar = payload.get("cedar_ember")
    count = None
    if isinstance(cedar, dict) and cedar.get("eligible") is True and isinstance(cedar.get("grants"), list):
        count, seen = 0, {}
        now = datetime.now(timezone.utc)
        for grant in cedar["grants"]:
            if not isinstance(grant, dict):
                return None
            grant_id = grant.get("id")
            if not isinstance(grant_id, str) or not re.fullmatch(r"[a-z0-9_-]{1,40}", grant_id):
                return None
            remaining = reset_count(grant.get("resets_left"))
            total = reset_count(grant.get("resets_total"))
            if remaining is None or ("resets_total" in grant and (total is None or total < remaining)):
                return None
            dates = []
            for field in ("starts_at", "ends_at"):
                raw = grant.get(field)
                if raw is None:
                    dates.append(None)
                    continue
                if not isinstance(raw, str) or not raw.strip():
                    return None
                try:
                    date = datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
                except ValueError:
                    return None
                dates.append(date.replace(tzinfo=date.tzinfo or timezone.utc))
            start, expiry = dates
            if start is not None and expiry is not None and start >= expiry:
                return None
            if grant_id in seen:
                if seen[grant_id] != grant:
                    return None
                continue
            seen[grant_id] = grant
            # starts_at is the grant's start, not the next automatic quota reset.
            # Count banked inventory, not usable_now (which is wall/cooldown gated).
            if (start is None or start <= now) and (expiry is None or expiry > now):
                count += remaining
        if count > 0:
            return reset_count(count)
    juniper = payload.get("juniper_tide")
    if (isinstance(juniper, dict) and juniper.get("eligible") is True
            and juniper.get("arm") == "reset" and type(juniper.get("available")) is bool):
        if juniper["available"]:
            return 1
        if count == 0:
            return 0
    # A zero needs both inventories evaluated. Null or surface-gated programs
    # leave discovery incomplete even when the other program reports zero.
    return None


def claude_resets_hidden(payload):
    """No grants plus an ineligible_reason: the server hides the reset inventory
    from this login (Claude Code's gets "surface", checked 2026-10-14) while
    claude.ai lists it."""
    cedar = payload.get("cedar_ember")
    if not isinstance(cedar, dict):
        return False
    grants = cedar.get("grants")
    reason = cedar.get("ineligible_reason")
    return not (grants if isinstance(grants, list) else []) and isinstance(reason, str) and bool(reason)


def normalize_claude(payload):
    labels = {"five_hour": ("5 h", {"kind": "period", "value": 5, "unit": "hour"}),
              "seven_day": ("7 d", {"kind": "period", "value": 7, "unit": "day"}),
              "seven_day_opus": ("Opus · 7 d", display_message("window.modelPeriod", "Opus", 7, "day")),
              "seven_day_sonnet": ("Sonnet · 7 d", display_message("window.modelPeriod", "Sonnet", 7, "day")),
              "seven_day_oauth_apps": ("Apps OAuth · 7 d", display_message("window.oauthAppsPeriod", 7, "day"))}
    windows, facts = [], []
    for key, row in payload.items():
        if key in {"extra_usage", "nimbus_quill"} or not isinstance(row, dict) or "utilization" not in row:
            continue
        legacy, label_display = labels.get(key, (key.replace("_", " "), display_literal(key.replace("_", " "))))
        period_seconds = 18000 if key == "five_hour" else (604800 if key.startswith("seven_day") else None)
        # Anthropic utilization is already a percentage: 0.5 means 0.5%, NOT 50%.
        windows.append(window(key, legacy, "Claude", percent=row.get("utilization"), reset=row.get("resets_at"),
                              label_display=label_display, group_display=display_literal("Claude"),
                              period_seconds=period_seconds))
    limits = payload.get("limits")
    for limit in limits if isinstance(limits, list) else []:
        if not isinstance(limit, dict) or limit.get("kind") != "weekly_scoped":
            continue
        scope = limit.get("scope")
        if not isinstance(scope, dict):
            continue
        model = scope.get("model")
        if not isinstance(model, dict):
            continue
        model_name = model.get("display_name")
        percent = number(limit.get("percent"))
        if not isinstance(model_name, str) or not model_name.strip() or percent is None:
            continue
        model_name = model_name.strip()
        model_slug = "_".join(part for part in "".join(
            character.lower() if character.isalnum() else " " for character in model_name
        ).split() if part)
        # Display names are not identities: distinct surfaces/models can share
        # one name or normalize to the same slug. Never merge those buckets.
        base_key = f"weekly_scoped_{model_slug or 'model'}"
        key, suffix = base_key, 2
        used_ids = {item['id'] for item in windows}
        while key in used_ids:
            key = f"{base_key}_{suffix}"
            suffix += 1
        windows.append(window(key, f"{model_name} · 7 d", "Claude",
                              percent=percent, reset=limit.get("resets_at"),
                              label_display=display_message("window.modelPeriod", model_name, 7, "day"),
                              group_display=display_literal("Claude"), period_seconds=604800))
    extra = payload.get("extra_usage") or {}
    if extra.get("is_enabled"):
        currency = extra.get("currency")
        windows.append(window("extra_usage", "Utilização extra mensal", "Claude",
                              used=extra.get("used_credits"), limit=extra.get("monthly_limit"),
                              percent=extra.get("utilization"), reset=extra.get("resets_at"),
                              unit=str(currency or "créditos (API)"),
                              label_display=display_message("window.extraUsageMonthly"),
                              group_display=display_literal("Claude"),
                              unit_code="currency" if currency else "api_credit"))
        if currency:
            windows[-1]["currency_code"] = str(currency).upper()
            places = number(extra.get("decimal_places"))
            if places is not None and places.is_integer() and 0 <= places <= 9:
                windows[-1]["decimal_places"] = int(places)
    elif "is_enabled" in extra:
        facts.append(fact("Utilização extra", "Desativada",
                          label_display=display_message("fact.extraUsage"),
                          value_display=display_message("value.disabled")))
    count = claude_reset_count(payload)
    if count is not None:
        facts.append(fact("Reposições disponíveis", count,
                          label_display=display_message("fact.availableResets")))
    elif claude_resets_hidden(payload):
        # Not a count: the API does not report them here; claude.ai does.
        facts.append(fact("Reposições disponíveis", None,
                          label_display=display_message("fact.availableResets"),
                          value_display=display_message("value.seeClaudeAi"), url=LINKS["anthropic"]))
    return {"windows": windows, "facts": facts, "plan": None, "source": "api.anthropic.com · oauth/usage"}


def normalize_minimax(payload):
    base = payload.get("base_resp") if isinstance(payload, dict) else None
    code = base.get("status_code") if isinstance(base, dict) else None
    if type(code) is not int or code != 0:
        raise QuotaError("MiniMax quota query rejected.", code="provider.queryRejected", hard=True)
    pools = payload.get("model_remains")
    general = [p for p in pools if isinstance(p, dict) and p.get("model_name") == "general"] if isinstance(pools, list) else []
    if len(general) != 1:
        raise QuotaError("No unique MiniMax plan pool.", code="provider.noLimits", hard=True)
    pool = general[0]
    windows = []
    for name, key, seconds, reset_field in (
        ("interval", "five_hour", 18000, "end_time"),
        ("weekly", "seven_day", 604800, "weekly_end_time"),
    ):
        status = pool.get(f"current_{name}_status")
        value = pool.get(f"current_{name}_used_percent")
        # 3 means no limit, not a fresh 0% reading. Some plans are weekly-only.
        if type(status) is not int or status not in (1, 2):
            continue
        if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,3}(?:\.[0-9]+)?%", value):
            continue
        percent = float(value[:-1])
        if percent > 100:
            continue
        reset = pool.get(reset_field)
        lane = window(key, duration(seconds), "MiniMax", period_seconds=seconds,
                      label_display=period_display(seconds), percent=percent,
                      reset=reset if type(reset) is int and reset > 1e11 else None)
        lane["exhausted"] = status == 2
        windows.append(lane)
    if not windows:
        raise QuotaError("No MiniMax quota windows.", code="provider.noLimits", hard=True)
    return {"windows": windows, "source": "MiniMax"}


def normalize_zai(payload):
    data = payload.get("data", payload)
    if not isinstance(data, dict) or not isinstance(data.get("limits"), list):
        raise QuotaError("A API da Z.ai não devolveu os limites esperados.",
                         code="response.unexpectedShape", retryable=False)
    windows = []
    for i, row in enumerate(data["limits"]):
        if not isinstance(row, dict):
            continue
        kind = row.get("type", "Limite")
        unit, count = number(row.get("unit")), number(row.get("number"))
        period_units = {1: ("min", "minute"), 3: ("h", "hour"), 4: ("d", "day"), 5: ("mês", "month"), 6: ("semana", "week")}
        period_multipliers = {1.0: 60, 3.0: 3600, 4.0: 86400, 6.0: 604800}
        legacy_unit, semantic_unit = period_units.get(unit, ("unid. de período", None))
        period = f"{count:g} {legacy_unit}" if count is not None else "Período não indicado"
        label = {"TOKENS_LIMIT": "Tokens", "TIME_LIMIT": "Ferramentas / MCP"}.get(kind, str(kind))
        group_display = ({"TOKENS_LIMIT": display_message("group.tokens"),
                          "CREDIT_LIMIT": display_message("group.credits"),
                          "TIME_LIMIT": display_message("group.toolsMcp")}.get(kind, display_literal(kind)))
        if count is None:
            label_display = display_message("period.unspecified")
        elif semantic_unit:
            label_display = {"kind": "period", "value": count, "unit": semantic_unit}
        else:
            label_display = display_message("period.units", count)
        cap = row.get("total") if "total" in row else row.get("usage")
        unit_code = {"TIME_LIMIT": "call", "CREDIT_LIMIT": "credit",
                     "TOKENS_LIMIT": "token"}.get(kind, "unknown")
        details = [fact(str(d.get("modelCode", "Ferramenta")), d["usage"],
                        label_display=(display_literal(d["modelCode"]) if d.get("modelCode")
                                       else display_message("detail.tool")),
                        unit_code=unit_code)
                   for d in row.get("usageDetails", []) if isinstance(d, dict) and number(d.get("usage")) is not None]
        windows.append(window(f"{kind}-{i}", period, label, used=row.get("currentValue"),
                              limit=cap, remaining=row.get("remaining"), percent=row.get("percentage"),
                              reset=row.get("nextResetTime"), period=period,
                              unit="chamadas" if kind == "TIME_LIMIT" else "tokens", details=details,
                              label_display=label_display, group_display=group_display,
                              unit_code=unit_code,
                              period_seconds=(count * period_multipliers[unit]
                                              if count is not None and unit in period_multipliers else None)))
    return {"windows": windows, "facts": [], "plan": data.get("level"), "source": "api.z.ai · monitor/usage/quota/limit"}


_ANTIGRAVITY_PERIODS = {
    "5h": 18000,
    "5_hour": 18000,
    "five_hour": 18000,
    "weekly": 604800,
    "week": 604800,
    "7d": 604800,
    "seven_day": 604800,
}
_ANTIGRAVITY_FALLBACK_GROUPS = {
    "gemini": "Gemini Models",
    "claude/gpt": "Claude and GPT models",
}
_ANTIGRAVITY_FALLBACK_IDS = {
    ("Gemini Models", 18000): "gemini-5h",
    ("Gemini Models", 604800): "gemini-weekly",
    ("Claude and GPT models", 18000): "3p-5h",
    ("Claude and GPT models", 604800): "3p-weekly",
}


def _find_antigravity_groups(node, depth=0):
    if not isinstance(node, dict) or depth > 15:
        return None
    groups = node.get("groups")
    if isinstance(groups, list) and any(isinstance(g, dict) for g in groups):
        return groups
    for value in node.values():
        found = _find_antigravity_groups(value, depth + 1)
        if found is not None:
            return found
    return None


def _antigravity_period_seconds(window_kind, bucket_id=""):
    key = str(window_kind or "").strip().lower()
    if key in _ANTIGRAVITY_PERIODS:
        return _ANTIGRAVITY_PERIODS[key]
    bid = str(bucket_id or "").strip().lower()
    if bid.endswith("-5h") or bid.endswith("_5h"):
        return 18000
    if bid.endswith("-weekly") or bid.endswith("_weekly"):
        return 604800
    return None


def normalize_antigravity(snapshot):
    windows = []
    seen_ids = set()
    raw = snapshot.get("raw") if isinstance(snapshot, dict) else getattr(snapshot, "raw", None)
    raw_groups = _find_antigravity_groups(raw) if isinstance(raw, dict) else None

    if raw_groups:
        for group_idx, group in enumerate(raw_groups):
            if not isinstance(group, dict):
                continue
            group_name = str(group.get("name") or "").strip() or f"Group {group_idx + 1}"
            group_windows = []
            for bucket_idx, bucket in enumerate(group.get("buckets") or []):
                if not isinstance(bucket, dict):
                    continue
                raw_id = str(bucket.get("id") or bucket.get("bucketId") or bucket.get("bucket_id") or "").strip()
                key = raw_id if raw_id and raw_id not in seen_ids else f"antigravity-{group_idx}-{bucket_idx}"
                seen_ids.add(key)

                reset_raw = bucket["reset_time"] if "reset_time" in bucket else bucket.get("resetTime")
                reset_iso = stamp(reset_raw)
                if "remaining_fraction" in bucket:
                    raw_frac = bucket["remaining_fraction"]
                elif "remainingFraction" in bucket:
                    raw_frac = bucket["remainingFraction"]
                else:
                    raw_frac = None

                frac = number(raw_frac)
                if frac is not None:
                    percent = max(0.0, min(100.0, (1.0 - frac) * 100.0)) if 0.0 <= frac <= 1.0 else None
                elif raw_frac is None and reset_iso is not None:
                    # Exhausted buckets may omit remaining_fraction while still carrying reset_time.
                    percent = 100.0
                else:
                    percent = None

                seconds = _antigravity_period_seconds(bucket.get("window"), raw_id)
                if seconds is not None:
                    label = duration(seconds)
                    label_display = period_display(seconds)
                    period = label
                else:
                    raw_label = str(bucket.get("name") or bucket.get("window") or key).strip()
                    label = raw_label or "Janela não indicada"
                    label_display = display_literal(raw_label) if raw_label else display_message("window.unspecified")
                    period = None

                group_windows.append(window(
                    key, label, group_name,
                    percent=percent, reset=reset_raw, period=period,
                    label_display=label_display, group_display=display_literal(group_name),
                    unit_code="percent", period_seconds=seconds,
                ))
            group_windows.sort(key=lambda item: (item["period_seconds"] is None, item["period_seconds"] or 0))
            windows.extend(group_windows)
    else:
        snap_windows = snapshot.get("windows") if isinstance(snapshot, dict) else getattr(snapshot, "windows", None)
        grouped = {}
        for idx, item in enumerate(snap_windows or ()):
            raw_label = str(item.get("label") if isinstance(item, dict) else getattr(item, "label", "") or "").strip()
            used_raw = item.get("used_percent") if isinstance(item, dict) else getattr(item, "used_percent", None)
            reset_val = item.get("reset_at") if isinstance(item, dict) else getattr(item, "reset_at", None)
            if isinstance(reset_val, datetime):
                reset_val = reset_val.replace(tzinfo=reset_val.tzinfo or timezone.utc).isoformat()
            match = re.match(r"^(.*?)\s*\(([^()]+)\)\s*$", raw_label)
            if match:
                prefix = match.group(1).strip()
                group_name = _ANTIGRAVITY_FALLBACK_GROUPS.get(prefix.lower(), prefix or "Antigravity")
                window_kind = match.group(2).strip()
            else:
                group_name = "Antigravity"
                window_kind = raw_label
            seconds = _antigravity_period_seconds(window_kind)
            candidate_id = _ANTIGRAVITY_FALLBACK_IDS.get((group_name, seconds))
            key = candidate_id if candidate_id and candidate_id not in seen_ids else f"antigravity-{idx}"
            seen_ids.add(key)
            if seconds is not None:
                label = duration(seconds)
                label_display = period_display(seconds)
                period = label
            else:
                label = window_kind or raw_label or "Janela não indicada"
                label_display = display_literal(label) if (window_kind or raw_label) else display_message("window.unspecified")
                period = None
            used_pct = number(used_raw)
            if used_pct is not None:
                used_pct = max(0.0, min(100.0, used_pct)) if 0.0 <= used_pct <= 100.0 else None
            grouped.setdefault(group_name, []).append(window(
                key, label, group_name,
                percent=used_pct, reset=reset_val, period=period,
                label_display=label_display, group_display=display_literal(group_name),
                unit_code="percent", period_seconds=seconds,
            ))
        for group_windows in grouped.values():
            group_windows.sort(key=lambda item: (item["period_seconds"] is None, item["period_seconds"] or 0))
            windows.extend(group_windows)

    plan_raw = snapshot.get("plan") if isinstance(snapshot, dict) else getattr(snapshot, "plan", None)
    plan = str(plan_raw).strip() if isinstance(plan_raw, str) and plan_raw.strip() else None
    return {"windows": windows, "facts": [], "plan": plan, "source": "agy · /usage"}


def _antigravity_plugin_disabled(cfg):
    disabled = (cfg.get("plugins") or {}).get("disabled") or []
    if not isinstance(disabled, (list, tuple, set)):
        return False
    names = {str(item).strip() for item in disabled if isinstance(item, str) and item.strip()}
    return bool(names & {ANTIGRAVITY_PROVIDER_ID, f"model-providers/{ANTIGRAVITY_PROVIDER_ID}"})


def _get_antigravity_profile():
    try:
        from providers import get_provider_profile
        return get_provider_profile(ANTIGRAVITY_PROVIDER_ID)
    except Exception:
        return None


def _antigravity_authenticated(profile):
    """Best-effort metadata-only auth check exposed by directsdk (True/False/None)."""
    module_name = getattr(type(profile), "__module__", "")
    if not module_name:
        return None
    for name in (f"{module_name}.process", f"{module_name.rsplit('.', 1)[0]}.process"):
        mod = sys.modules.get(name)
        checker = getattr(mod, "is_authenticated", None)
        if callable(checker):
            try:
                return bool(checker())
            except Exception:
                return None
    return None


def fetch_antigravity():
    profile = _get_antigravity_profile()
    if profile is None:
        raise QuotaError(
            "O plugin antigravity-subscription-directsdk não está ativo neste perfil Hermes.",
            code="credentials.missing", retryable=False, hard=True,
        )
    fetch_fn = getattr(profile, "fetch_account_usage", None)
    try:
        from providers.base import ProviderProfile
        is_base = type(profile).fetch_account_usage is ProviderProfile.fetch_account_usage
    except Exception:
        is_base = False
    if not callable(fetch_fn) or is_base:
        raise QuotaError(
            "O plugin antigravity-subscription-directsdk instalado não expõe a consulta de quota.",
            code="provider.fetchFailed", retryable=False,
        )
    try:
        params = inspect.signature(fetch_fn).parameters
        accepts_force = "force_refresh" in params or any(
            p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()
        )
    except (TypeError, ValueError):
        accepts_force = False
    try:
        snapshot = fetch_fn(force_refresh=True) if accepts_force else fetch_fn()
    except Exception:
        raise QuotaError(
            "Não foi possível consultar a quota do Antigravity através do CLI agy.",
            code="provider.fetchFailed", retryable=True,
        ) from None
    if snapshot is None:
        if _antigravity_authenticated(profile) is False:
            raise QuotaError(
                "Não existe uma sessão Antigravity (agy) autenticada para este fornecedor.",
                code="credentials.missing", retryable=False, hard=True,
            )
        raise QuotaError(
            "Não foi possível consultar a quota do Antigravity através do CLI agy.",
            code="provider.fetchFailed", retryable=True,
        )
    if getattr(snapshot, "unavailable_reason", None):
        raise QuotaError(
            "Não foi possível consultar a quota do Antigravity através do CLI agy.",
            code="provider.fetchFailed", retryable=True,
        )
    fetched_at = getattr(snapshot, "fetched_at", None)
    if isinstance(fetched_at, datetime):
        ts = fetched_at.replace(tzinfo=fetched_at.tzinfo or timezone.utc).timestamp()
        if _clock() - ts > _quota_cache_module.MAX_STALE_SECONDS:
            raise QuotaError(
                "Os dados de quota do Antigravity expiraram; tente atualizar novamente.",
                code="provider.fetchFailed", retryable=True,
            )
    return normalize_antigravity(snapshot)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # Quota credentials never follow redirects, even within a provider.
        raise QuotaError("O endpoint de utilização mudou de endereço; pedido interrompido por segurança.",
                         code="security.redirectBlocked", retryable=False)


def get_json(url, headers):
    parsed = urllib.parse.urlsplit(url)
    allowed = {"chatgpt.com", "api.anthropic.com", "api.z.ai", "open.bigmodel.cn", "api.deepseekv4pro.com", "deepseekv4pro.com"}
    exact = url in (MINIMAX_USAGE_URL, *BILLING_ENDPOINTS.values(), 'https://openrouter.ai/api/v1/key')
    if not exact and (parsed.scheme != "https" or parsed.hostname not in allowed or parsed.port not in (None, 443)):
        raise QuotaError("Endpoint de utilização não autorizado.",
                         code="security.endpointNotAllowed", retryable=False)
    request = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": UA, **headers})
    try:
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=15) as response:
            raw = response.read(2_000_001)
            if len(raw) > 2_000_000:
                raise QuotaError("Resposta de utilização demasiado grande.",
                                 code="response.tooLarge", retryable=False)
            result = json.loads(raw)
            if not isinstance(result, dict):
                raise QuotaError("Resposta de utilização inválida.",
                                 code="response.unexpectedShape", retryable=False)
            return result
    except urllib.error.HTTPError as exc:
        # Never expose bodies/URLs: some providers echo credentials in them.
        messages = {401: "Autenticação expirada ou recusada. Verifique o fornecedor no Hermes.",
                    403: "O fornecedor recusou acesso aos dados de utilização.",
                    429: "Pedidos de utilização temporariamente limitados pelo fornecedor."}
        codes = {401: "auth.rejected", 403: "auth.forbidden", 429: "upstream.rateLimited"}
        retry_after = 0.0
        if exc.code == 429:
            value = exc.headers.get("Retry-After", 0)
            try:
                retry_after = float(value)
            except (TypeError, ValueError):
                try:
                    retry_at = parsedate_to_datetime(str(value))
                    if retry_at.tzinfo is None:
                        retry_at = retry_at.replace(tzinfo=timezone.utc)
                    retry_after = (retry_at - datetime.now(timezone.utc)).total_seconds()
                except (TypeError, ValueError, OverflowError):
                    retry_after = 0.0
            if not math.isfinite(retry_after):
                retry_after = 0.0
        raise QuotaError(messages.get(exc.code, f"A API de utilização respondeu HTTP {exc.code}."),
                         status=exc.code, code=codes.get(exc.code, "upstream.http"),
                         params={"status": exc.code}, retryable=exc.code == 429 or exc.code >= 500,
                         retry_after=max(0.0, retry_after)) from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise QuotaError("Não foi possível contactar a API de utilização. Tente novamente dentro de um minuto.",
                         code="network.unreachable", retryable=True) from None
    except (ValueError, UnicodeError):
        raise QuotaError("O fornecedor não devolveu JSON de utilização válido.",
                         code="response.invalidJson", retryable=False) from None


def _read_auth(home):
    try:
        return json.loads((home / "auth.json").read_text())
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        raise QuotaError("Não foi possível ler as credenciais do perfil Hermes.",
                         code="credentials.unreadable", retryable=False) from None


def _google_accounts_identity(home):
    """Non-secret account identity from google_accounts.json (sorted sub keys only)."""
    path = home / "credentials" / "google_accounts.json"
    try:
        raw = path.read_bytes()
    except FileNotFoundError:
        return None
    except OSError:
        return {"unparsed": True}
    try:
        data = json.loads(raw)
    except (ValueError, UnicodeError):
        return {"unparsed": True}
    if not isinstance(data, dict):
        return {"unparsed": True}
    accounts = data.get("accounts")
    if not isinstance(accounts, dict):
        return []
    return sorted(str(sub) for sub in accounts if isinstance(sub, str) and sub.strip())


def _has_google_accounts(home):
    ident = _google_accounts_identity(home)
    return isinstance(ident, list) and bool(ident)


def _has_google_ultra_credentials(home):
    auth = _read_auth(home)
    pools = auth.get("credential_pool") or {}
    auths = auth.get("providers") or {}
    return bool(pools.get("google-ai-ultra") or auths.get("google-ai-ultra") or _has_google_accounts(home))


def enabled_custom_routes(cfg):
    from hermes_cli.config_providers import is_provider_enabled, _normalize_custom_provider_entry

    def identity(entry):
        url = urllib.parse.urlsplit(entry["base_url"])
        return url._replace(scheme=url.scheme.lower(), netloc=url.netloc.lower(), path=url.path.rstrip("/"), fragment="").geturl()

    # Canonical route declarations supersede legacy duplicates, but disabling one
    # named entry must not veto a separate enabled entry sharing the same host.
    declared_routes, active = set(), []
    for key, raw in (cfg.get("providers") or {}).items():
        if not isinstance(raw, dict):
            continue
        entry = _normalize_custom_provider_entry({k: v for k, v in raw.items() if k != "enabled"}, provider_key=key)
        if entry:
            declared_routes.add(identity(entry))
            if is_provider_enabled(raw):
                active.append(entry)
    for raw in cfg.get("custom_providers") or []:
        if not isinstance(raw, dict) or not is_provider_enabled(raw):
            continue
        entry = _normalize_custom_provider_entry({k: v for k, v in raw.items() if k != "enabled"})
        if entry and identity(entry) not in declared_routes:
            active.append(entry)
    return active


BILLING_ENDPOINTS = {
    'venice': 'https://api.venice.ai/api/v1/api_keys/rate_limits',
    'openrouter': 'https://openrouter.ai/api/v1/credits',
    'copilot': 'https://api.github.com/copilot_internal/user',
}
BILLING_ENV = {'venice': 'VENICE_API_KEY', 'openrouter': 'OPENROUTER_API_KEY',
               'copilot': 'COPILOT_GITHUB_TOKEN'}


def billing_token(kind):
    # Only explicit provider credentials, never unrelated ambient GitHub CLI auth.
    from agent.secret_scope import get_secret
    from agent.credential_pool import read_credential_pool
    raw = get_secret(BILLING_ENV[kind])
    if raw:
        return raw
    keys = set()
    for row in read_credential_pool(kind) or ():
        if not isinstance(row, dict) or row.get('last_status') == 'dead':
            continue
        value = row.get('access_token')
        if not isinstance(value, str) or not value or str(row.get('source')).startswith('env:'):
            continue
        if kind == 'copilot' and not value.startswith(('gho_', 'ghu_', 'ghp_', 'github_pat_')):
            continue  # Do not submit an exchanged inference token as a GitHub token.
        keys.add(value)
    return next(iter(keys)) if len(keys) == 1 else None


def fetch_billing(kind, token):
    if not token:
        raise QuotaError('Missing provider credential', code='credentials.missing', retryable=False)
    headers = {'Authorization': ('token ' if kind == 'copilot' else 'Bearer ') + token}
    endpoint = BILLING_ENDPOINTS[kind]
    try:
        payload = get_json(endpoint, headers)
    except QuotaError as exc:
        if kind != 'openrouter' or exc.status != 403:
            raise
        endpoint = 'https://openrouter.ai/api/v1/key'
        payload = get_json(endpoint, headers)
    data = payload.get('data') if isinstance(payload.get('data'), dict) else {}
    facts, windows = [], []

    def balance(label, value, unit):
        if number(value) is not None:
            facts.append({**fact(label, number(value)), 'unit': unit, 'headline': not facts})

    if kind == 'venice':
        amounts = data.get('balances')
        if isinstance(amounts, dict):
            for unit in ('USD', 'DIEM', 'BUNDLED_CREDITS'):
                balance(unit, amounts.get(unit), 'credits' if unit == 'BUNDLED_CREDITS' else unit)
    elif kind == 'openrouter':
        if endpoint.endswith('/key'):
            balance('Key limit remaining', data.get('limit_remaining'), 'USD')
            if facts:
                facts[0]['scope'] = 'key'
        else:
            total, usage = number(data.get('total_credits')), number(data.get('total_usage'))
            if None not in (total, usage):
                balance('Account balance', total - usage, 'USD')
    else:
        snapshots = payload.get('quota_snapshots')
        for key, label in [('premium_interactions', 'Premium requests'), ('chat', 'Chat'),
                           ('completions', 'Completions')]:
            row = snapshots.get(key) if isinstance(snapshots, dict) else None
            if not isinstance(row, dict) or row.get('unlimited'):
                continue
            cap, remaining = number(row.get('entitlement')), number(row.get('remaining'))
            pct = number(row.get('percent_remaining'))
            if cap is not None and cap <= 0:
                continue
            if pct is None and (cap is None or remaining is None):
                continue
            windows.append(window(key, label, 'Copilot', limit=cap, remaining=remaining,
                                  percent=100-min(100, max(0, pct)) if pct is not None else None,
                                  reset=row.get('reset_date_utc') or row.get('reset_date')
                                  or payload.get('quota_reset_date_utc') or payload.get('quota_reset_date'),
                                  unit='requests', unit_code='request'))
    if not windows and not facts:
        raise QuotaError('No measurable limits', code='provider.noLimits', retryable=False)
    return {'facts': facts, 'windows': windows, 'source': endpoint}


def minimax_key():
    # The requested profile only; never borrow an ambient key, OAuth or CN login.
    from agent.secret_scope import build_profile_secret_scope
    from hermes_constants import get_hermes_home
    try:
        return build_profile_secret_scope(get_hermes_home()).get("MINIMAX_API_KEY", "").strip()
    except Exception:
        return ""


def discover():
    """Current profile's configured/enabled providers only; never scan other homes."""
    from hermes_constants import get_hermes_home
    from hermes_cli.config_effective import load_user_config_effective
    from agent.secret_scope import get_secret
    from hermes_cli.config_providers import is_provider_enabled
    cfg = load_user_config_effective()
    home = get_hermes_home()
    auth = _read_auth(home)
    configs, auths, pools = cfg.get("providers") or {}, auth.get("providers") or {}, auth.get("credential_pool") or {}
    model = cfg.get("model") or {}
    main = model.get("provider") if isinstance(model, dict) else None
    envs = {"anthropic": ("ANTHROPIC_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"), "zai": ("GLM_API_KEY", "ZAI_API_KEY", "Z_AI_API_KEY")}
    envs.update({kind: (key,) for kind, key in BILLING_ENV.items()})
    result = []
    for provider in ("openai-codex", "anthropic", ANTIGRAVITY_PROVIDER_ID, "google-ai-ultra", "zai", "minimax", *BILLING_ENV):
        pc, ac = configs.get(provider) or {}, auths.get(provider) or {}
        if not is_provider_enabled(pc) or not is_provider_enabled(ac):
            continue
        if provider == ANTIGRAVITY_PROVIDER_ID:
            if _antigravity_plugin_disabled(cfg):
                continue
            if any(
                not is_provider_enabled(configs.get(alias) or {})
                or not is_provider_enabled(auths.get(alias) or {})
                for alias in ANTIGRAVITY_ALIASES if alias != provider
            ):
                continue
            main_matches = isinstance(main, str) and main.strip().lower() in ANTIGRAVITY_ALIASES
            enabled = bool(pc or ac or pools.get(provider) or _get_antigravity_profile() is not None or main_matches)
        else:
            has_store = _has_google_accounts(home) if provider == "google-ai-ultra" else False
            enabled = bool(pc or ac or pools.get(provider) or has_store or main == provider
                           or (provider == "minimax" and minimax_key())
                           or any(get_secret(k, "") for k in envs.get(provider, ())))
        if enabled:
            result.append({"id": provider, "route": provider})
    # Endpoint identity, not model name or a substring, identifies reseller credentials.
    hosts = {"api.deepseekv4pro.com": "deepseekv4pro", "deepseekv4pro.com": "deepseekv4pro", "api.z.ai": "zai", "open.bigmodel.cn": "zai"}
    seen = {row["id"] for row in result}
    for p in enabled_custom_routes(cfg):
        host = urllib.parse.urlsplit(p.get("base_url", "")).hostname
        kind = hosts.get(host)
        if kind is None or kind in seen:
            continue
        seen.add(kind)
        result.append({"id": kind, "route": p.get("provider_key") or p["name"], "base_url": p["base_url"]})
    return result


def fetch_provider(provider):
    kind = provider["id"]

    if kind == "minimax":
        token = provider["_minimax"] if "_minimax" in provider else minimax_key()
        if not token:
            raise QuotaError("Missing MiniMax credential.", code="credentials.missing", hard=True)
        return normalize_minimax(get_json(MINIMAX_USAGE_URL, {"Authorization": f"Bearer {token}"}))
    if kind in BILLING_ENDPOINTS:
        token = provider['_billing'] if '_billing' in provider else billing_token(kind)
        return fetch_billing(kind, token)

    def owned(request):
        if "_grant_error" in provider:
            raise provider["_grant_error"]
        if "_grant" in provider:
            return _oauth_refresh.request_for_account(*provider["_grant"], request)
        return request_with_owned_oauth(kind, request)

    if kind == "openai-codex":
        def fetch_codex(credential):
            headers = {"Authorization": f"Bearer {credential.token}", "User-Agent": "codex-cli"}
            if credential.account_identity:
                headers["ChatGPT-Account-Id"] = credential.account_identity
            return normalize_codex(get_json("https://chatgpt.com/backend-api/wham/usage", headers))

        if '_singleton' in provider:
            # This login belongs to the runtime, not a refreshable pool row.
            return fetch_codex(provider['_singleton'])
        return owned(fetch_codex)
    if kind == "anthropic":
        def fetch_claude(credential):
            headers = {"Authorization": f"Bearer {credential.token}", "anthropic-beta": "oauth-2025-04-20",
                       "User-Agent": "claude-code/2.1.0"}
            payload = get_json(f"{CLAUDE_USAGE_URL}?{CLAUDE_USAGE_QUERY}", headers)
            retry_after = None
            # Never infer zero from an unevaluated juniper_tide block. The
            # at_wall probe (the 5-hour reset offer) runs at most hourly per
            # login, never during a provider 429 gate; its answer is reused.
            if claude_reset_count(payload) is None:
                probe_key = (provider.get("_account_key"), getattr(credential, "credential_id", None), getattr(credential, "source", None))
                probed_at = _clock()
                claimed, juniper = _claude_probes.claim(
                    probe_key, probed_at, allowed=_quota_cache.provider_gate("anthropic") is None)
                if claimed:
                    try:
                        probe = get_json(f"{CLAUDE_USAGE_URL}?{CLAUDE_RESET_PROBE_QUERY}", headers)
                        juniper = probe.get("juniper_tide")
                        _claude_probes.record(probe_key, probed_at, juniper)
                    except QuotaError as exc:
                        if exc.status in (401, 403) or exc.hard:
                            raise
                        # Optional discovery failure must not hide ordinary quotas.
                        juniper = None
                        if exc.status == 429:
                            retry_after = exc.retry_after
                if juniper is not None:
                    payload["juniper_tide"] = juniper
            result = normalize_claude(payload)
            if retry_after is not None:
                # Internal cache metadata, removed before serialization.
                result["_rate_limit_retry_after"] = retry_after
            return result

        return owned(fetch_claude)
    if kind == ANTIGRAVITY_PROVIDER_ID:
        return fetch_antigravity()
    if kind == "google-ai-ultra":
        from hermes_constants import get_hermes_home
        if not _has_google_ultra_credentials(get_hermes_home()):
            raise QuotaError("Não existe uma credencial utilizável para este fornecedor no perfil Hermes.",
                             code="credentials.missing", retryable=False)
        # Google AI Ultra uses the narrow per-user-quota Interactions scope and
        # exposes no read-only quota endpoint. Fail closed without guessing.
        raise QuotaError(
            "A Google AI Ultra não disponibiliza uma API de consulta de quota. "
            "O histórico local do Hermes continua disponível abaixo; nenhuma quota foi estimada.",
            code="provider.noQuotaApi", retryable=False,
        )
    from hermes_cli.runtime_provider import resolve_runtime_provider
    runtime = resolve_runtime_provider(requested=provider["route"])
    token = runtime.get("api_key")
    if not isinstance(token, str) or not token:
        raise QuotaError("Não existe uma chave utilizável para este fornecedor no perfil Hermes.",
                         code="credentials.missing", retryable=False)
    host = urllib.parse.urlsplit(runtime.get("base_url") or provider.get("base_url") or "").hostname
    if kind == "zai":
        if host not in ("api.z.ai", "open.bigmodel.cn"):
            raise QuotaError("O endereço GLM configurado não corresponde à Z.ai/Zhipu.",
                             code="provider.endpointMismatch", retryable=False)
        data = get_json(f"https://{host}/api/monitor/usage/quota/limit", {"Authorization": token})
        if data.get("success") is False:
            # Code 500 is shared with other application failures. Only this
            # explicit no-plan result revokes a previously cached allowance.
            message = str(data.get("msg") or data.get("message") or "")
            if (str(data.get("code")) == "500" and
                    re.fullmatch(r"当前用户不存在\s*coding\s*plan[。.]?", message.strip(), re.I)):
                raise QuotaError("No Coding Plan reported by Z.ai.", code="provider.noCodingPlan",
                                 retryable=False, hard=True)
            raise QuotaError("A Z.ai não aceitou a consulta da quota do Coding Plan.",
                             code="provider.queryRejected", retryable=False)
        return normalize_zai(data)
    if host not in ("api.deepseekv4pro.com", "deepseekv4pro.com"):
        raise QuotaError("A credencial não pertence ao endpoint deepseekv4pro.com configurado.",
                         code="provider.endpointMismatch", retryable=False)
    return fetch_deepseek(token)


def normalize_deepseek(payload):
    if not isinstance(payload.get("plans"), list):
        raise QuotaError("O dashboard DeepSeek não devolveu a lista de planos esperada.",
                         code="response.unexpectedShape", retryable=False)
    windows, facts, names, plan_displays = [], [], [], []
    for i, plan in enumerate(payload["plans"]):
        if not isinstance(plan, dict):
            continue
        name_raw = plan.get("planName") or plan.get("planSlug")
        name = str(name_raw or f"Plano {i + 1}")
        name_display = display_literal(name_raw) if name_raw else display_message("plan.unnamed", i + 1)
        names.append(name)
        plan_displays.append(name_display)
        quota = plan.get("quota")
        if plan.get("quotaStatus") == "unavailable" or not isinstance(quota, dict):
            facts.append(fact(name, "Quota indisponível no fornecedor", label_display=name_display,
                              value_display=display_message("value.providerQuotaUnavailable")))
            continue
        for key, row in quota.items():
            if not isinstance(row, dict) or not any(k in row for k in ("limitCredits", "usedCredits", "remainingCredits")):
                continue
            label = {"fiveHour": "5 h", "sevenDay": "7 d"}.get(key, key)
            label_display = ({"fiveHour": {"kind": "period", "value": 5, "unit": "hour"},
                              "sevenDay": {"kind": "period", "value": 7, "unit": "day"}}
                             .get(key, display_literal(key)))
            details = [] if row.get("resetAt") else [fact("Início da janela", "No primeiro pedido",
                        label_display=display_message("fact.windowStart"),
                        value_display=display_message("value.firstRequest"))]
            windows.append(window(f"plan-{i}-{key}", label, name, used=row.get("usedCredits"),
                                  limit=row.get("limitCredits"), remaining=row.get("remainingCredits"),
                                  reset=row.get("resetAt"), unit="créditos", details=details,
                                  label_display=label_display, group_display=name_display,
                                  unit_code="flash_credit",
                                  period_seconds={"fiveHour": 18000, "sevenDay": 604800}.get(key)))
        for model, usage in (quota.get("usageByModel") or {}).items():
            if isinstance(usage, dict) and number(usage.get("chargedCredits")) is not None:
                label_display = (display_message("fact.modelChargedCredits", name, model)
                                 if name_raw else
                                 display_message("fact.unnamedPlanModelChargedCredits", i + 1, model))
                facts.append(fact(f"{name} · {model} · créditos debitados", usage["chargedCredits"],
                                  label_display=label_display,
                                  unit_code="flash_credit"))
        if plan.get("currentPeriodEnd"):
            value = stamp(plan["currentPeriodEnd"])
            label_display = (display_message("fact.periodEnd", name)
                             if name_raw else display_message("fact.unnamedPlanPeriodEnd", i + 1))
            facts.append(fact(f"{name} · fim do período", value or "Não indicado",
                              label_display=label_display,
                              value_display=({"kind": "timestamp", "value": value}
                                             if value else display_message("value.notIndicated"))))
    if windows:
        facts.append(fact("Unidade do plano", "Créditos Flash-equivalentes; não USD",
                          label_display=display_message("fact.planUnit"),
                          value_display=display_message("value.flashEquivalentCredits")))
    return {"windows": windows, "facts": facts, "plan": " / ".join(names) or None,
            "plan_display": {"kind": "list", "items": plan_displays} if plan_displays else None,
            "source": "deepseekv4pro.com · api/quota/me"}


def fetch_deepseek(token):
    try:
        payload = get_json("https://deepseekv4pro.com/api/quota/me", {"Authorization": f"Bearer {token}"})
    except QuotaError as exc:
        if exc.status in (401, 403):
            raise QuotaError("A quota requer sessão iniciada no site deepseekv4pro.com; a API key do Hermes não dá acesso a estes dados. Consulte «Abrir no fornecedor». Nenhuma quota foi estimada.",
                             status=exc.status, code="provider.siteSessionRequired", retryable=False) from None
        raise
    return normalize_deepseek(payload)


_POOL_ROW_IDENTITY = ("id", "source", "auth_type", "base_url")
_SINGLETON_IDENTITY = ("auth_mode", "account_id", "detected_endpoint")


def _digest(value) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def _pool_strategy(provider):
    try:
        from agent.credential_pool import get_pool_strategy
        return get_pool_strategy(provider)
    except Exception:
        return "fill_first"


def _auth_identity(path):
    """Who is logged in, per auth store: row ids, sources and selection order.

    Pool bookkeeping (request_count, last_status, errors, updated_at) and token
    rotation of the same row are deliberately absent: Hermes persists them on
    every request, and keying on them dropped the cache and its 429 backoff.
    """
    try:
        raw = path.read_bytes()
    except FileNotFoundError:
        return None
    try:
        data = json.loads(raw)
    except (ValueError, UnicodeError):
        data = None
    if not isinstance(data, dict):
        # Unreadable shape: any change may be a different login.
        return {"unparsed": hashlib.sha256(raw).hexdigest()}
    pools = {}
    raw_pools = data.get("credential_pool")
    for provider, rows in sorted(raw_pools.items() if isinstance(raw_pools, dict) else []):
        if not isinstance(rows, list):
            pools[provider] = {"unparsed": _digest(rows)}
            continue
        ordered = []
        for index, row in enumerate(rows):
            if isinstance(row, dict) and isinstance(row.get("id"), str) and row["id"]:
                identity = [row.get(field) for field in _POOL_ROW_IDENTITY]
                priority = row.get("priority")
                rank = priority if type(priority) in (int, float) and math.isfinite(priority) else math.inf
            else:
                # No stable row id: a changed row cannot be told from a new login.
                identity, rank = ["unidentified", _digest(row)], math.inf
            ordered.append((rank, index, identity))
        if _pool_strategy(provider) == "fill_first":
            # fill_first selects the first available row: the order is identity.
            pools[provider] = [identity for _rank, _index, identity in sorted(ordered)]
        else:
            # Rotating strategies reorder rows on use; only the set is identity.
            pools[provider] = sorted((identity for _rank, _index, identity in ordered), key=_digest)
    singletons = {}
    raw_singletons = data.get("providers")
    for provider, state in sorted(raw_singletons.items() if isinstance(raw_singletons, dict) else []):
        if not isinstance(state, dict):
            singletons[provider] = {"unparsed": _digest(state)}
            continue
        tokens = state.get("tokens") if isinstance(state.get("tokens"), dict) else {}
        singletons[provider] = {
            "keys": sorted(state), "token_keys": sorted(tokens),
            **{field: state.get(field, tokens.get(field)) for field in _SINGLETON_IDENTITY},
        }
    return {"pools": pools, "providers": singletons,
            "active_provider": data.get("active_provider"),
            "suppressed_sources": data.get("suppressed_sources")}


def _signature(home):
    # Hash stays server-side, isolates cache on credential/config change.
    digest = hashlib.sha256()
    from hermes_constants import get_default_hermes_root
    homes = [home]
    root = get_default_hermes_root()
    if root.resolve() != home.resolve():
        # Hermes can borrow the default profile's OAuth pool/auth singleton.
        # A root login/logout must invalidate a named profile's cached quota
        # even when nothing in that named profile's directory has changed.
        homes.append(root)
    for index, base in enumerate(homes):
        if index == 0:
            for name in ("config.yaml", ".env"):
                path = base / name
                if path.is_file():
                    digest.update(str(path).encode())
                    digest.update(path.read_bytes())
        path = base / "auth.json"
        digest.update(str(path).encode())
        digest.update(json.dumps(_auth_identity(path), sort_keys=True, default=str).encode())
        # The Claude PKCE singleton rotates its tokens on refresh; a login or
        # logout also adds or removes a pool row. Only its presence is identity.
        path = base / ".anthropic_oauth.json"
        digest.update(str(path).encode())
        digest.update(b"present" if path.is_file() else b"absent")
        path = base / "credentials" / "google_accounts.json"
        digest.update(str(path).encode())
        digest.update(json.dumps(_google_accounts_identity(base), sort_keys=True, default=str).encode())
        for plugin_path in (
            base / "plugins" / ANTIGRAVITY_PROVIDER_ID / "__init__.py",
            base / "plugins" / "model-providers" / ANTIGRAVITY_PROVIDER_ID / "__init__.py",
        ):
            digest.update(str(plugin_path).encode())
            digest.update(b"present" if plugin_path.is_file() else b"absent")
    from agent.secret_scope import current_secret_scope
    digest.update(json.dumps(dict(current_secret_scope() or {}), sort_keys=True).encode())
    return digest.hexdigest()


_PROBLEM_COPY = {
    "provider.noCodingPlan": "Z.ai reports no Coding Plan for this account.",
    "account.changed": "A conta selecionada mudou durante a atualização; os dados anteriores foram revogados.",
    "auth.accountIdentityUnavailable": "Não foi possível verificar a identidade da conta OAuth selecionada.",
    "auth.invalidGrant": "A sessão OAuth expirou e requer nova autenticação no Hermes.",
    "auth.ownedOAuthRequired": "Os limites requerem uma sessão OAuth pertencente a este perfil Hermes.",
    "auth.ownedOAuthUnavailable": "A sessão OAuth selecionada não pode ser atualizada com segurança.",
    "auth.refreshFailed": "Não foi possível atualizar temporariamente a sessão OAuth.",
    "auth.rejected": "Autenticação expirada ou recusada. Verifique o fornecedor no Hermes.",
    "auth.forbidden": "O fornecedor recusou acesso aos dados de utilização.",
    "credentials.missing": "Não existe uma credencial utilizável para este fornecedor no perfil Hermes.",
    "credentials.unreadable": "Não foi possível ler as credenciais do perfil Hermes.",
    "network.unreachable": "Não foi possível contactar a API de utilização. Tente novamente dentro de um minuto.",
    "provider.noLimits": "O fornecedor não devolveu limites ou saldos para esta conta.",
    "provider.noQuotaApi": "A Google AI Ultra não disponibiliza uma API de consulta de quota. O histórico local do Hermes continua disponível abaixo; nenhuma quota foi estimada.",
    "upstream.rateLimited": "Pedidos de utilização temporariamente limitados pelo fornecedor.",
}


def _problem_from_code(code):
    retryable = code in {
        "auth.refreshFailed", "network.unreachable", "upstream.rateLimited", "provider.fetchFailed",
    } or code == "upstream.http"
    return {"code": code, "params": {}, "retryable": retryable}


def cached_provider(provider, scope):
    base = {"id": provider["id"], "route": provider.get("route") or provider["id"],
            "name": NAMES[provider["id"]], "url": LINKS[provider["id"]],
            "status": "ok", "windows": [], "facts": [], "plan": None, "plan_display": None, "source": None,
            "fetched_at": None, "age_seconds": None, "next_refresh_at": None,
            "error": None, "problem": None}

    def fetch_nonempty():
        data = fetch_provider(provider)
        if not data.get("windows") and not data.get("facts"):
            raise QuotaError("O fornecedor não devolveu limites ou saldos para esta conta.",
                             code="provider.noLimits", retryable=False)
        return data

    identity_key = "\0".join(str(part) for part in scope)
    view = _quota_cache.get(provider["id"], identity_key, fetch_nonempty)
    if view.good is not None:
        base.update(view.good)
    base["status"] = "ok" if view.status in {"fresh", "cached"} else view.status
    base["fetched_at"] = (datetime.fromtimestamp(view.fetched_at, timezone.utc).isoformat()
                          if view.fetched_at is not None else None)
    base["age_seconds"] = view.age_seconds
    base["next_refresh_at"] = datetime.fromtimestamp(view.next_refresh_at, timezone.utc).isoformat()
    if view.problem_code:
        base["error"] = _PROBLEM_COPY.get(
            view.problem_code,
            "Não foi possível obter a utilização com as credenciais deste perfil. Verifique o fornecedor no Hermes.",
        )
        base["problem"] = _problem_from_code(view.problem_code)
    return base


def provider_snapshot(provider, scope):
    """Return per-grant readings. Pool order is not evidence of a chat's active login."""
    kind = provider['id']
    if kind == "minimax":
        token = minimax_key()
        return cached_provider({**provider, "_minimax": token}, (*scope, _digest(token)))
    if kind in BILLING_ENDPOINTS:
        try:
            token = billing_token(kind)
        except Exception:
            token = None
        return cached_provider({**provider, '_billing': token}, (*scope, _digest(token)))
    if kind not in _oauth_refresh.OWNED_SOURCES:
        return cached_provider(provider, scope)
    try:
        pool = _oauth_refresh.load_pool(kind)
        all_entries = list(pool.entries())
        entries = [entry for entry in all_entries
                   if entry.source in _oauth_refresh.OWNED_SOURCES[kind]
                   and entry.auth_type == 'oauth' and entry.id]
    except Exception:
        failure = _oauth_refresh.OAuthFailure('credentials.unreadable', hard=True)
        return cached_provider({**provider, '_grant_error': failure}, (*scope, 'unreadable'))
    if kind == 'openai-codex' and not all_entries:
        try:
            grant = _oauth_refresh.read_codex_singleton()
            key = _digest([scope[0], kind, grant.source, grant.account_identity])
            row = cached_provider({**provider, '_singleton': grant}, (*scope, key, _digest(grant.token)))
            # Also fence an in-flight request against sign-out or replacement.
            if _oauth_refresh.read_codex_singleton().token != grant.token:
                raise _oauth_refresh.OAuthFailure('account.changed', hard=True)
            return {**row, 'account_key': key}
        except _oauth_refresh.OAuthFailure as failure:
            return cached_provider({**provider, '_grant_error': failure}, (*scope, 'singleton', failure.code))
    if not entries:
        failure = _oauth_refresh.OAuthFailure('credentials.missing', hard=True)
        return cached_provider({**provider, '_grant_error': failure}, (*scope, 'no-grant'))

    accounts = []
    # Serial per provider: respect the shared 429 gate, even within a single poll.
    for entry in entries:
        identity = _oauth_refresh._account_identity(kind, str(entry.access_token or ''))
        key = _digest([scope[0], kind, entry.source, entry.id, identity])
        pinned = {**provider, '_account_key': key}
        try:
            grant = _oauth_refresh._snapshot(entry, kind, time.time())
            pinned['_grant'] = (pool, grant)
        except _oauth_refresh.OAuthFailure as exc:
            pinned['_grant_error'] = exc
        # Row id survives rotation. Never reuse an opaque Claude token's cached
        # data after replacement, or a live row's result after revocation.
        generation = _digest([entry.access_token if not identity else identity,
                              getattr(pinned.get('_grant_error'), 'code', None)])
        row = cached_provider(pinned, (*scope, key, generation))
        accounts.append({**row, 'account_key': key})
    # Keep the v3 single-provider shape for older desktops. Prefer the host's
    # eligible selection, but a cooling Codex row still has readable credits.
    selected = _oauth_refresh.select_without_refresh(kind, entries) if len(entries) > 1 else None
    index = next((i for i, entry in enumerate(entries) if selected and entry.id == selected.id), 0)
    return {**accounts[index], 'accounts': accounts}


def _profile_name(profile, home):
    """Reported profile name. The gateway forwards a secondary profile's plugin-host
    request without its ``?profile=`` query parameter, so when it is absent name the
    active home instead of returning the literal ``current`` (which the plugin UI
    rejects as a profile mismatch)."""
    if profile:
        return profile
    home = Path(home)
    return home.name if home.parent.name == 'profiles' else 'default'


@router.get("/quota")
async def quota(profile: str | None = Query(default=None, max_length=100)):
    from hermes_cli.web_server_profiles import _config_profile_scope
    from hermes_constants import get_hermes_home
    with _config_profile_scope(profile):
        home = get_hermes_home()
        profile_name = _profile_name(profile, home)
        profile_identity = {
            "name": profile_name,
            "id": hashlib.sha256(str(home.resolve()).encode()).hexdigest(),
        }
        try:
            providers = await asyncio.to_thread(discover)
            scope = (profile_identity["id"], await asyncio.to_thread(_signature, home))
            rows = await asyncio.gather(*(asyncio.to_thread(provider_snapshot, p, scope) for p in providers))
        except QuotaError as exc:
            return {"schema_version": 3, "providers": [], "error": str(exc), "problem": exc.problem(),
                    "profile": profile_name, "profile_identity": profile_identity,
                    "refresh_seconds": TTL, "checked_at": datetime.now(timezone.utc).isoformat()}
        return {"schema_version": 3, "providers": rows, "profile": profile_name,
                "profile_identity": profile_identity, "refresh_seconds": TTL,
                "checked_at": datetime.now(timezone.utc).isoformat(), "error": None, "problem": None}


@router.get('/history')
async def history(
    provider: Literal['openai-codex', 'anthropic', 'antigravity-subscription-directsdk', 'google-ai-ultra', 'deepseekv4pro', 'zai', 'minimax', 'venice', 'openrouter', 'copilot'],
    profile: str | None = Query(default=None, max_length=100),
    q: str = Query(default='', max_length=200),
    model: str = Query(default='', max_length=200),
    model_missing: bool | None = Query(default=None),
    sort: Literal['tokens', 'recent'] = 'tokens',
    offset: int = Query(default=0, ge=0, le=1_000_000),
    limit: int = Query(default=25, ge=1, le=100),
):
    from hermes_cli.web_server_profiles import _config_profile_scope
    from hermes_constants import get_hermes_home
    with _config_profile_scope(profile):
        if provider not in {p['id'] for p in await asyncio.to_thread(discover)}:
            raise HTTPException(
                status_code=404,
                detail='Fornecedor não ativo neste perfil.',
                headers={'X-Problem-Code': 'history.providerInactive'},
            )
        result = await asyncio.to_thread(_history.load_history, get_hermes_home() / 'state.db', provider,
                                         query=q, model=model, model_missing=model_missing,
                                         sort=sort, offset=offset, limit=limit)
        return {**result, 'profile': _profile_name(profile, get_hermes_home()), 'checked_at': datetime.now(timezone.utc).isoformat()}
