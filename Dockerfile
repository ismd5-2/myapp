# Image chạy production cho ứng dụng Node.
#
# Nguyên tắc:
#   - `npm ci` (không phải `npm install`) để build tái lập được đúng package-lock.json.
#   - Cài dependency ở layer riêng, trước khi COPY source, để tận dụng cache của Docker.
#   - Chạy bằng user không phải root.
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS base

# BuildKit so sánh nội dung đầu ra của stage này khi phiên bản ứng dụng thay đổi.
FROM base AS install-inputs
WORKDIR /input
COPY package.json package-lock.json scripts/production-install-inputs.js ./
RUN node production-install-inputs.js

FROM base AS facebook-deps
COPY integrations/facebook/requirements.lock /tmp/facebook.lock
RUN apk add --no-cache python3 py3-pip \
    && python3 -m pip install --no-cache-dir --no-compile --require-hashes --only-binary=:all: \
       --target=/opt/quangit-facebook -r /tmp/facebook.lock

COPY integrations/facebook/install_go.py /tmp/install_go.py
RUN apk add --no-cache curl && python3 -I -B /tmp/install_go.py

FROM base AS runtime

ENV NODE_ENV=production

RUN apk add --no-cache chromium git bash nano python3 php84 php84-cli openvpn wireguard-tools-wg iproute2 iptables \
    && ln -sf /usr/bin/php84 /usr/local/bin/php
ENV BANKING_CHROMIUM_PATH=/usr/bin/chromium-browser

WORKDIR /app

COPY --from=install-inputs /input/install/ ./
RUN npm ci --omit=dev && npm cache clean --force

# Both editor receipts must hash the original lockfile for this release.
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node scripts/build-code-editor.js scripts/build-studio-editor.js scripts/studio-ckeditor-entry.js ./scripts/
COPY --chown=node:node services/codeEditorVendor.js services/studioEditorVendor.js ./services/
RUN npm run build:editor && npm run build:studio

# Ship the offline-capable Pusher runtime inside the same release as the app.
COPY ops/soketi/package*.json ops/soketi/*.js ops/soketi/prepare.sh /opt/quangit-soketi/
RUN cd /opt/quangit-soketi && sh prepare.sh && npm cache clean --force
LABEL pro.quangit.pusher="1"
LABEL pro.quangit.vpn="1"

COPY --from=facebook-deps /opt/quangit-facebook /opt/quangit-facebook
COPY --chown=node:node . .
RUN python3 -I -B -c "import sys; sys.path.insert(0,'/app/integrations/facebook'); import managed"

# Thư mục ghi runtime (ảnh đại diện, custom code, backup) phải thuộc về user chạy app.
RUN mkdir -p public/uploads/avatars public/uploads/site public/custom backups \
    addon-data/staging addon-data/packages addon-data/backups \
    && mkdir -p locales/runtime \
    && chown -R node:node public/uploads public/custom backups addon-data locales/runtime

# Set release identity after dependency installation so a new commit can reuse those layers.
ARG RELEASE_SHA=unknown
ARG SOURCE_EDITOR_BASE_SHA
ARG SOURCE_EDITOR_DIGEST
LABEL com.ismd5.private-readiness="1"
ENV RELEASE_SHA=${RELEASE_SHA}
ENV SOURCE_EDITOR_BASE_SHA=${SOURCE_EDITOR_BASE_SHA}
ENV SOURCE_EDITOR_DIGEST=${SOURCE_EDITOR_DIGEST}

RUN mkdir -p /run/realtime && chown node:node /run/realtime
USER node
RUN node -e "if (!require('./services/facebook/bridgeBinary').bridgeBinary()) throw Error('Invalid Messenger bridge')"

EXPOSE 3000

CMD ["npm", "start"]
