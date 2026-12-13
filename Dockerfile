FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4173 \
    KEY_CENTER_DATA=/data

WORKDIR /app
RUN mkdir /data && chown node:node /data
COPY --chown=node:node server.mjs store.mjs admin.mjs keys.mjs statistics.mjs shortener.mjs claim-flow.mjs providers.mjs sharemap.mjs sharemap-protocol.mjs web-sessions.mjs ./
COPY --chown=node:node public/ ./public/

USER node
EXPOSE 4173

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:4173/healthz',{signal:AbortSignal.timeout(4000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "server.mjs"]
