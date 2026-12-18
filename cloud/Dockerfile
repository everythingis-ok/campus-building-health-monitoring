FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json *.mjs ./
COPY public ./public
ENV BM_HOST=0.0.0.0 BM_PORT=8787 BM_DATA_DIR=/app/data
RUN mkdir /app/data && chown node:node /app/data
USER node
EXPOSE 8787
CMD ["node", "server.mjs"]
