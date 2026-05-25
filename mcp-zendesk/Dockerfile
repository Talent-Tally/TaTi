FROM python:3.12-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends git nodejs ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir "git+https://github.com/reminia/zendesk-mcp-server.git"

COPY server.mjs ./

EXPOSE 8025
CMD ["node", "server.mjs"]
