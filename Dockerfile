# Image chạy production cho ứng dụng Node.
#
# Nguyên tắc:
#   - `npm ci` (không phải `npm install`) để build tái lập được đúng package-lock.json.
#   - Cài dependency ở layer riêng, trước khi COPY source, để tận dụng cache của Docker.
#   - Chạy bằng user không phải root.
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a

ENV NODE_ENV=production

RUN apk add --no-cache chromium git bash nano python3 php84 php84-cli \
    && ln -sf /usr/bin/php84 /usr/local/bin/php
ENV BANKING_CHROMIUM_PATH=/usr/bin/chromium-browser

WORKDIR /app

# Chỉ copy manifest trước -> layer cài đặt chỉ rebuild khi dependency thay đổi.
COPY package.json package-lock.json ./

RUN npm ci --omit=dev && npm cache clean --force

COPY --chown=node:node . .

# Compile the editor with the patched sanitizer, never serve upstream prebuilt vendor bundles.
RUN npm run build:editor && npm run build:studio

# Thư mục ghi runtime (ảnh đại diện, custom code, backup) phải thuộc về user chạy app.
RUN mkdir -p public/uploads/avatars public/uploads/site public/custom backups \
    addon-data/staging addon-data/packages addon-data/backups \
    && mkdir -p locales/runtime \
    && chown -R node:node public/uploads public/custom backups addon-data locales/runtime

# Set release identity after dependency installation so a new commit can reuse those layers.
ARG RELEASE_SHA=unknown
ARG SOURCE_EDITOR_BASE_SHA
ARG SOURCE_EDITOR_DIGEST
LABEL com.quangit.private-readiness="1"
ENV RELEASE_SHA=${RELEASE_SHA}
ENV SOURCE_EDITOR_BASE_SHA=${SOURCE_EDITOR_BASE_SHA}
ENV SOURCE_EDITOR_DIGEST=${SOURCE_EDITOR_DIGEST}

USER node

EXPOSE 3000

CMD ["npm", "start"]
