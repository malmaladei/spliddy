FROM python:3.13-slim
RUN pip install --no-cache-dir uv
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src ./src
COPY alembic.ini entrypoint.sh ./
COPY migrations ./migrations
RUN uv sync --frozen --no-dev && chmod +x entrypoint.sh
ENV PATH="/app/.venv/bin:$PATH"
EXPOSE 8000
CMD ["./entrypoint.sh"]
