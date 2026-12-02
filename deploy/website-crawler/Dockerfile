FROM mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f
USER root
RUN install -d -m 0750 -o pwuser -g 1000 /crawler-control
COPY --chmod=0644 worker.cjs /opt/crawler-worker.cjs
USER 1001:1000
ENTRYPOINT ["node", "/opt/crawler-worker.cjs"]
