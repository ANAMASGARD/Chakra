import base64
import hmac
import os
from functools import lru_cache
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, Request


def worker_authorized(request: Request) -> bool:
    secret = os.getenv("CHAKRA_WORKER_SECRET")
    return bool(secret) and hmac.compare_digest(
        request.headers.get("authorization", "").encode(), f"Bearer {secret}".encode()
    )


@lru_cache
def clerk():
    key = os.environ["NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY"].split("_")[-1]
    issuer = "https://" + base64.b64decode(key + "===").decode().rstrip("$")
    return issuer, jwt.PyJWKClient(issuer + "/.well-known/jwks.json", timeout=5)


def recruiter(request: Request) -> str:
    token = request.headers.get("authorization", "").removeprefix("Bearer ")
    if not token:
        raise HTTPException(401, "Sign in to access interviews.")
    issuer, keys = clerk()
    try:
        key = keys.get_signing_key_from_jwt(token).key
        payload = jwt.decode(
            token,
            key,
            algorithms=["RS256"],
            issuer=issuer,
            options={"require": ["sub", "sid", "azp", "exp", "nbf", "iss"]},
        )
        if (
            payload["azp"] in os.environ["WEB_ORIGIN"].split(",")
            and payload.get("sts") != "pending"
        ):
            return payload["sub"]
    except jwt.PyJWTError:
        pass
    raise HTTPException(401, "Your session expired. Please sign in again.")


Owner = Annotated[str, Depends(recruiter)]
