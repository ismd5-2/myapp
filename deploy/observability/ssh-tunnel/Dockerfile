FROM alpine:3.21
RUN apk add --no-cache openssh-client \
    && addgroup -S -g 10001 telemetry \
    && adduser -S -u 10001 -G telemetry telemetry
COPY --chmod=0555 entrypoint.sh /usr/local/bin/telemetry-tunnel
USER telemetry
ENTRYPOINT ["/usr/local/bin/telemetry-tunnel"]
