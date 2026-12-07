"""Server-only client for Picciuli's identity service, Zitadel.

Nothing in this module is exposed to the browser: calls are authenticated
with the service PAT from `login_token_file`, and failures are sanitized so
upstream response bodies and secrets never reach a response.
"""

from __future__ import annotations

import json
import logging
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request as URLRequest
from urllib.request import urlopen

from fastapi import HTTPException

from picciuli_api.config import Settings

_LOG = logging.getLogger(__name__)
UNAVAILABLE = "Sign-in is temporarily unavailable."


class UpstreamError(HTTPException):
    """A rejected Zitadel request, without its potentially sensitive body."""

    def __init__(self, status: int) -> None:
        super().__init__(
            400, "The details or code were not accepted. Check them and try again."
        )
        self.status = status


class Zitadel:
    """Small server-only client for the documented v2 JSON APIs."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def call(
        self, method: str, path: str, body: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        """Call Zitadel with a bounded timeout and sanitized errors."""
        token_file = self.settings.login_token_file
        if token_file is None:
            _LOG.error("Native login has no identity service token configured")
            raise HTTPException(503, UNAVAILABLE)
        try:
            token = token_file.read_text().strip()
            request = URLRequest(
                self.settings.oidc_issuer.rstrip("/") + path,
                data=json.dumps(body).encode() if body is not None else None,
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                },
                method=method,
            )
            with urlopen(request, timeout=15) as response:
                result: dict[str, Any] = json.load(response)
            if not isinstance(result, dict):
                raise ValueError("invalid identity response")
            return result
        except HTTPError as exc:
            if exc.code >= 500 or exc.code in {401, 403}:
                _LOG.error("Identity service rejected a server request: %s", exc.code)
                raise HTTPException(503, UNAVAILABLE) from exc
            raise UpstreamError(exc.code) from exc
        except (OSError, URLError, ValueError) as exc:
            _LOG.error("Identity service unavailable (%s)", type(exc).__name__)
            raise HTTPException(503, UNAVAILABLE) from exc

    def _org_query(self) -> str:
        return urlencode({"ctx.orgId": self.settings.login_org_id})

    def lockout_ok(self) -> bool:
        """Whether the organization has a lockout policy at all.

        Zitadel counts password and OTP guessing only when the organization
        limits both (`require_lockout` in the login flow fails closed on this).
        """
        policy = self.call("GET", f"/v2/settings/lockout?{self._org_query()}")
        settings = policy.get("settings", {})
        return (
            int(settings.get("maxPasswordAttempts", 0)) > 0
            and int(settings.get("maxOtpAttempts", 0)) > 0
        )

    def policy(self) -> dict[str, Any]:
        """Use organization settings, not just instance defaults."""
        result: dict[str, Any] = self.call(
            "GET", f"/v2/settings/login?{self._org_query()}"
        )["settings"]
        return result

    def password_policy(self) -> dict[str, Any]:
        """Complexity rules shown while setting or changing a password."""
        result: dict[str, Any] = self.call(
            "GET", f"/v2/settings/password/complexity?{self._org_query()}"
        )["settings"]
        return result

    def auth_request(self, auth_request: str) -> dict[str, Any]:
        """Inspect a pending OIDC authorization request.

        Raises `UpstreamError` for an unknown or expired request.
        """
        result: dict[str, Any] = self.call(
            "GET", f"/v2/oidc/auth_requests/{quote(auth_request, safe='')}"
        )
        auth_request_result: dict[str, Any] = result["authRequest"]
        return auth_request_result

    def create_session(
        self, username: str, password: str, lifetime: str
    ) -> dict[str, Any]:
        """Start a password-checked session and return its identifiers.

        Raises `UpstreamError` when the credentials are rejected.
        """
        return self.call(
            "POST",
            "/v2/sessions",
            {
                "checks": {
                    "user": {"loginName": username},
                    "password": {"password": password},
                },
                "lifetime": lifetime,
            },
        )

    def get_session(self, session_id: str, session_token: str) -> dict[str, Any]:
        """Read the verified factors from Zitadel, never from browser input."""
        query = urlencode({"sessionToken": session_token})
        result: dict[str, Any] = self.call(
            "GET", f"/v2/sessions/{quote(session_id, safe='')}?{query}"
        )
        session: dict[str, Any] = result["session"]
        return session

    def update_session(
        self, session_id: str, session_token: str, checks: dict[str, Any]
    ) -> dict[str, Any]:
        """Verify further factors and return the latest session token.

        Raises `UpstreamError` when a check fails.
        """
        result: dict[str, Any] = self.call(
            "PATCH",
            f"/v2/sessions/{quote(session_id, safe='')}",
            {"sessionToken": session_token, "checks": checks},
        )
        return result

    def delete_session(self, session_id: str, session_token: str) -> None:
        """End a session at sign-out.

        Raises `UpstreamError`, with 404 for an already-finished session.
        """
        self.call(
            "DELETE",
            f"/v2/sessions/{quote(session_id, safe='')}",
            {"sessionToken": session_token},
        )

    def attach_session(
        self, auth_request: str, session_id: str, session_token: str
    ) -> str:
        """Attach a verified session to the authorization request.

        Raises `UpstreamError` when Zitadel refuses the session.
        """
        result: dict[str, Any] = self.call(
            "POST",
            f"/v2/oidc/auth_requests/{quote(auth_request, safe='')}",
            {
                "session": {
                    "sessionId": session_id,
                    "sessionToken": session_token,
                }
            },
        )
        callback: str = result["callbackUrl"]
        return callback

    def user(self, user_id: str) -> dict[str, Any]:
        """Only human users of the configured organization may use this client.

        Unknown and foreign users fail alike, so user IDs cannot be probed.
        """
        user: dict[str, Any] = self.call("GET", f"/v2/users/{quote(user_id, safe='')}")[
            "user"
        ]
        if (
            user["details"]["resourceOwner"] != self.settings.login_org_id
            or "human" not in user
            or user.get("state") not in {"USER_STATE_ACTIVE", "USER_STATE_INITIAL"}
        ):
            raise UpstreamError(404)
        return user

    def authentication_methods(self, user_id: str) -> list[str]:
        """List the users enrolled authentication method types."""
        methods: list[str] = self.call(
            "GET",
            f"/v2/users/{quote(user_id, safe='')}/authentication_methods",
        ).get("authMethodTypes", [])
        return methods

    def create_user(
        self,
        *,
        username: str,
        password: str,
        given_name: str,
        family_name: str,
        send_code: dict[str, str],
    ) -> str:
        """Register an unverified human user; never signs anyone in."""
        result: dict[str, Any] = self.call(
            "POST",
            "/v2/users/human",
            {
                "organization": {"orgId": self.settings.login_org_id},
                "username": username,
                "profile": {
                    "givenName": given_name,
                    "familyName": family_name,
                },
                "email": {
                    "email": username,
                    "sendCode": send_code,
                },
                "password": {"password": password, "changeRequired": False},
            },
        )
        user_id: str = result["userId"]
        return user_id

    def verify_email(self, user_id: str, code: str) -> None:
        """Confirm an email address with the emailed verification code.

        Raises `UpstreamError` for a wrong or expired code.
        """
        self.call(
            "POST",
            f"/v2/users/{quote(user_id, safe='')}/email/verify",
            {"verificationCode": code},
        )

    def resend_verification_email(
        self, user_id: str, send_code: dict[str, str]
    ) -> None:
        """Send another email verification code.

        Raises `UpstreamError` when Zitadel refuses the user or template.
        """
        self.call(
            "POST",
            f"/v2/users/{quote(user_id, safe='')}/email/resend",
            {"sendCode": send_code},
        )

    def create_totp(self, user_id: str) -> str:
        """Enroll an authenticator app and return the shared secret."""
        result: dict[str, Any] = self.call(
            "POST", f"/v2/users/{quote(user_id, safe='')}/totp", {}
        )
        secret: str = result["secret"]
        return secret

    def verify_totp(self, user_id: str, code: str) -> None:
        """Consume a TOTP code during enrollment.

        Raises `UpstreamError` for a wrong or already-used code.
        """
        self.call(
            "POST",
            f"/v2/users/{quote(user_id, safe='')}/totp/verify",
            {"code": code},
        )

    def reset_password(self, user_id: str, password: str, code: str) -> None:
        """Set a new password from an emailed recovery code.

        Raises `UpstreamError` for a wrong or expired code.
        """
        self.call(
            "POST",
            f"/v2/users/{quote(user_id, safe='')}/password",
            {
                "newPassword": {"password": password, "changeRequired": False},
                "verificationCode": code,
            },
        )

    def change_password(
        self, user_id: str, password: str, current_password: str
    ) -> None:
        """Set a new password with the current one, on server-side records.

        Raises `UpstreamError` when the current password is wrong.
        """
        self.call(
            "POST",
            f"/v2/users/{quote(user_id, safe='')}/password",
            {
                "newPassword": {"password": password, "changeRequired": False},
                "currentPassword": current_password,
            },
        )

    def find_users_by_email(self, email: str) -> list[dict[str, Any]]:
        """Match organization users by email, at most two of them."""
        result: dict[str, Any] = self.call(
            "POST",
            "/v2/users",
            {
                "query": {"limit": 2},
                "queries": [
                    {
                        "organizationIdQuery": {
                            "organizationId": self.settings.login_org_id
                        }
                    },
                    {
                        "emailQuery": {
                            "emailAddress": email,
                            "method": "TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE",
                        }
                    },
                ],
            },
        )
        users: list[dict[str, Any]] = result.get("result", [])
        return users

    def request_password_reset(self, user_id: str, send_link: dict[str, str]) -> None:
        """Email a password recovery link.

        Raises `UpstreamError` when Zitadel refuses the user or template.
        """
        self.call(
            "POST",
            f"/v2/users/{quote(user_id, safe='')}/password_reset",
            {"sendLink": send_link},
        )
