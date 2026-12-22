FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS base
WORKDIR /app

FROM base AS build
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json ./
COPY src src
COPY scripts scripts
COPY examples examples
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM base
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/dist dist
COPY package.json ./
COPY examples examples
COPY bin bin
RUN chmod -R a+rX package.json examples bin && mkdir -p /data /home/node/.kundi && chown node:node /data /home/node/.kundi && chmod 700 /data && chmod +x bin/cueloop.js && ln -s /app/bin/cueloop.js /usr/local/bin/cueloop
ENV XDG_CONFIG_HOME=/home/node/.kundi/config XDG_STATE_HOME=/home/node/.kundi/state CUELOOP_HOME=/data CUELOOP_HOST=0.0.0.0
USER node
EXPOSE 4173
CMD ["cueloop", "workspace"]
