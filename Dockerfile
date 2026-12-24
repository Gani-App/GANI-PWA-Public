FROM node:24-bookworm-slim
WORKDIR /app
RUN mkdir -p /data && chown node:node /data
COPY --chown=node:node . .
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8790 GANI_DATA_DIR=/data GANI_HTTPS=1
USER node
EXPOSE 8790
CMD ["node","messenger-server.mjs"]
