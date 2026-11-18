import logging

from fastapi import HTTPException

logger = logging.getLogger(__name__)

INTERNAL_ERROR_DETAIL: str = (
    "An internal server error occurred. Contact support with the trace ID."
)
EMAIL_UNAVAILABLE_DETAIL: str = (
    "Email delivery is temporarily unavailable. Contact support with the trace ID."
)


def internal_error(action: str, exc: Exception) -> HTTPException:
    """Log the real exception with traceback and return a generic 500."""
    logger.exception("Internal error while %s", action, exc_info=exc)
    return HTTPException(status_code=500, detail=INTERNAL_ERROR_DETAIL)
