FROM node:22-slim AS web-builder
WORKDIR /app
COPY apps/web/package*.json ./apps/web/
RUN npm --prefix apps/web ci
COPY apps/web ./apps/web
RUN npm --prefix apps/web run build

FROM node:22-slim
WORKDIR /app
COPY apps/hub/package*.json ./apps/hub/
RUN npm --prefix apps/hub ci --omit=dev && npm --prefix apps/hub install --no-save tsx@^4.19.2
COPY apps/hub/src ./apps/hub/src
COPY apps/hub/tsconfig.json ./apps/hub/
COPY --from=web-builder /app/apps/web/dist ./apps/web/dist

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATA_DIR=/data

VOLUME ["/data"]
EXPOSE 3000

CMD ["npm", "--prefix", "apps/hub", "run", "start"]
