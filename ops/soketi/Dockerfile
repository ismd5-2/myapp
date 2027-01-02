FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /engine
COPY package*.json ./
RUN npm ci --ignore-scripts --no-fund --no-audit --omit=dev
# Keep the upstream channel implementation. Do not install unused transports, database drivers or the CLI.
RUN npm pack --ignore-scripts --silent @soketi/soketi@1.6.1 && \
    echo "dbee79a6eb62f6034f9c621e945390b3b678fef518119f75760f15cb30d29a54  soketi-soketi-1.6.1.tgz" | sha256sum -c - && \
    mkdir upstream && tar -xzf soketi-soketi-1.6.1.tgz --strip-components=1 -C upstream package/LICENSE package/dist
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
WORKDIR /engine
COPY --from=build /engine/node_modules ./node_modules
COPY --from=build /engine/upstream ./upstream
COPY *.js ./
USER node
CMD ["node","server.js"]
