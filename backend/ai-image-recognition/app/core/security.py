from fastapi import Depends, HTTPException, Header, status
from pydantic import BaseModel
from typing import Optional
import os
from secrets import compare_digest



class CallerContext(BaseModel):
    """Identity passed by Spring Boot in request headers."""
    system_id: str
    role: str
    user_id: Optional[int] = None


def verify_internal_key(x_internal_key: Optional[str] = Header(None)) -> None:
    """
    Reject any request that did not come from Spring Boot.
    Spring Boot must send: X-Internal-Key: <AI_INTERNAL_KEY>
    """
    key = os.getenv("AI_INTERNAL_KEY", "")
    if not key.strip() or key == "carenexus-internal-ai-key-change-in-production":
        raise HTTPException(status_code=503, detail="Internal service authentication is not configured")
    if not x_internal_key or not compare_digest(x_internal_key.encode(), key.encode()):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid internal service key",
        )


def get_caller(
    x_caller_system_id: Optional[str] = Header(None),
    x_caller_role: Optional[str] = Header(None),
    x_caller_user_id: Optional[str] = Header(None),
    _key: None = Depends(verify_internal_key),
) -> CallerContext:
    """
    Unpack caller identity forwarded by Spring Boot.

    Spring Boot must send:
      X-Internal-Key:      <AI_INTERNAL_KEY>
      X-Caller-System-Id:  DOC-00001
      X-Caller-Role:       DOCTOR
      X-Caller-User-Id:    42          (optional)
    """
    if not x_caller_system_id or not x_caller_role:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Missing caller identity headers (X-Caller-System-Id, X-Caller-Role)",
        )
    return CallerContext(
        system_id=x_caller_system_id,
        role=x_caller_role,
        user_id=int(x_caller_user_id) if x_caller_user_id else None,
    )


def require_doctor_or_admin(caller: CallerContext = Depends(get_caller)) -> CallerContext:
    """Allow only DOCTOR or ADMIN callers through."""
    if caller.role not in ("DOCTOR", "ADMIN"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access restricted to doctors and admins",
        )
    return caller
