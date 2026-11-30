# Official Python 3.13 slim-bookworm image, pinned to the downloaded digest.
ARG PYTHON_IMAGE=python:3.13-slim-bookworm@sha256:f0fa218d5b06f9b9235024fa061cde2cb141f726de52134471053d2d9b5324a3

FROM ${PYTHON_IMAGE} AS dependencies
ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_DEFAULT_TIMEOUT=60
RUN python -m venv /opt/venv
COPY requirements.lock /tmp/requirements.lock
RUN --mount=type=cache,id=aistool-backend-pip,target=/root/.cache/pip \
    /opt/venv/bin/python -m pip install --require-hashes -r /tmp/requirements.lock \
    && /opt/venv/bin/python -m pip check

FROM ${PYTHON_IMAGE} AS development
ENV VIRTUAL_ENV=/opt/venv \
    PATH="/opt/venv/bin:${PATH}" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
COPY --from=dependencies /opt/venv /opt/venv
RUN groupadd --gid 1000 app \
    && useradd --uid 1000 --gid app --create-home app \
    && install -d -o app -g app /var/lib/trace
WORKDIR /workspace
COPY --chown=app:app pyproject.toml uv.lock requirements.lock ./
COPY --chown=app:app scripts/ scripts/
COPY --chown=app:app evaluation/ evaluation/
COPY --chown=app:app tests/ tests/
COPY --chown=app:app app/ app/
COPY --chown=app:app alembic.ini ./
COPY --chown=app:app migrations/ migrations/
USER app
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]

