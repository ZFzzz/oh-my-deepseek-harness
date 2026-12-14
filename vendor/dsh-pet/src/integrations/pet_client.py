"""Call the pet HTTP API from any Python agent; requires only the standard library."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any, Mapping
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit, urlunsplit
from urllib.request import Request, urlopen


class PetAPIError(RuntimeError):
    """A transport, HTTP or business failure; reason is stable when sent by the server."""

    def __init__(self, reason: str, message: str, status: int | None = None):
        super().__init__(message)
        self.reason = reason
        self.status = status


class PetClient:
    """Connect to a running pet host without configuring an LLM or agent framework.

    base_url includes /dsh-pet-7340. token is required for standalone writes and
    omitted for plugin mode. Mutations are never automatically retried.
    """

    def __init__(self, base_url: str, token: str | None = None, timeout: float = 12):
        parsed = urlsplit(base_url)
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            raise ValueError("base_url must be an absolute HTTP(S) pet API address")
        if parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise ValueError("base_url must not contain credentials, query or fragment")
        if timeout <= 0:
            raise ValueError("timeout must be positive")
        self.base_url = urlunsplit(parsed).rstrip("/")
        self._token = token
        self.timeout = timeout

    @classmethod
    def from_standalone(cls, runtime_file: str | Path | None = None) -> PetClient:
        """Discover the loopback port and token; reread after restart.

        An explicit file takes precedence, followed by DSH_HOME. Without either,
        search the source home and macOS installer home; ambiguous homes require
        an explicit file to avoid connecting to the wrong running instance.
        """
        if runtime_file is None:
            configured_home = os.environ.get("DSH_HOME")
            if configured_home:
                runtime_file = Path(configured_home) / "dsh-pet/standalone-runtime.json"
            else:
                candidates = [Path.home() / ".dsh/dsh-pet/standalone-runtime.json"]
                if sys.platform == "darwin":
                    candidates.append(Path.home() / "Library/Application Support/NousQuest Pets/runtime/dsh-pet/standalone-runtime.json")
                existing = [candidate for candidate in candidates if candidate.is_file()]
                if len(existing) > 1:
                    raise ValueError("Multiple standalone runtime files found; pass runtime_file or set DSH_HOME")
                runtime_file = existing[0] if existing else candidates[0]
        details = json.loads(Path(runtime_file).read_text(encoding="utf-8"))
        port = details.get("port")
        token = details.get("token")
        if isinstance(port, bool) or not isinstance(port, int) or not 0 < port <= 65535:
            raise ValueError("standalone runtime has no valid listening port")
        if not isinstance(token, str) or not token:
            raise ValueError("standalone runtime has no token")
        return cls(f"http://127.0.0.1:{port}/dsh-pet-7340", token)

    def call(
        self,
        method: str,
        path: str,
        data: Mapping[str, Any] | None = None,
        **query: str | int | float | None,
    ) -> Any:
        """Call any documented endpoint; raise on HTTP errors and on ok:false, even for HTTP 200.

        data=None sends no body, and a 204 response returns None. Query parameters
        with value None are omitted. A transport failure leaves mutation outcome
        unknown; callers inspect state before deciding whether to submit again.
        """
        if not path.startswith("/") or path.startswith("//") or "?" in path or "#" in path:
            raise ValueError("path must be an API-relative endpoint; pass query parameters separately")
        params = urlencode({key: value for key, value in query.items() if value is not None})
        url = self.base_url + path + ("?" + params if params else "")
        headers = {"Accept": "application/json"}
        body = None
        if data is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        if self._token is not None:
            headers["X-DSH-Pet-Token"] = self._token
        request = Request(url, data=body, headers=headers, method=method)
        try:
            with urlopen(request, timeout=self.timeout) as response:
                status = response.status
                raw = response.read()
        except HTTPError as error:
            status = error.code
            raw = error.read()
        except (URLError, TimeoutError, OSError) as error:
            raise PetAPIError("transport-error", "Pet host did not respond; check its address and current state") from error
        if status == 204:
            return None
        try:
            result = json.loads(raw)
        except (ValueError, UnicodeDecodeError) as error:
            raise PetAPIError("invalid-response", f"Pet host returned non-JSON (HTTP {status})", status) from error
        if status >= 400 or (isinstance(result, dict) and result.get("ok") is False):
            fields = result if isinstance(result, dict) else {}
            reason = str(fields.get("reason", f"http-{status}"))
            message = str(fields.get("message", fields.get("error", f"Pet request failed (HTTP {status})")))
            raise PetAPIError(reason, message, status)
        return result

    def actions(self, pet: str | None = None) -> dict[str, Any]:
        """Discover instance IDs, animation names and installed pair scenes."""
        return self.call("GET", "/actions", pet=pet)

    def play(self, pet: str, name: str, surface: str, lock_id: str | None = None) -> dict[str, Any]:
        """Request one animation; the returned playbackId is acceptance, not completion."""
        return self.call("POST", "/anim", {"name": name}, pet=pet, surface=surface, lock=lock_id)

    def work(self, state: str, task: str | None = None) -> dict[str, Any]:
        """Update the shared external work slot; task=None clears its task text."""
        return self.call("POST", "/work-status", {"state": state, "task": task})

    def clear_work(self) -> None:
        """Release the shared external work slot, usually from the caller's finally block."""
        self.call("DELETE", "/work-status")

    def pair(self, lulu: str, lumei: str, scene: str, surface: str) -> dict[str, Any]:
        """Request one installed pair scene on exactly one rendering surface."""
        return self.call("POST", "/pair-scene", {"partnerId": lumei, "sceneId": scene}, pet=lulu, surface=surface)
