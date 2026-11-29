"""One JSON error format: {"error": {"code": ..., "message": ..., "details": ...}}."""

from flask import Flask, jsonify
from pydantic import ValidationError
from werkzeug.exceptions import HTTPException


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def not_found(what: str) -> ApiError:
    return ApiError(404, "not_found", f"{what} not found")


def register(app: Flask) -> None:
    @app.errorhandler(ApiError)
    def _api(e: ApiError):
        return jsonify(error={"code": e.code, "message": e.message}), e.status

    @app.errorhandler(ValidationError)
    def _invalid(e: ValidationError):
        details = [{"field": ".".join(str(p) for p in err["loc"]), "message": err["msg"]} for err in e.errors()]
        return jsonify(error={"code": "invalid", "message": "Check the highlighted fields", "details": details}), 422

    @app.errorhandler(HTTPException)
    def _http(e: HTTPException):
        return jsonify(error={"code": (e.name or "error").lower().replace(" ", "_"), "message": e.description}), e.code
