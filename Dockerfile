FROM node:24-bookworm-slim AS build
WORKDIR /app

COPY package*.json ./
COPY client/package.json ./client/
COPY server/package.json ./server/
RUN npm install --include=dev --no-audit --no-fund

COPY client/ ./client/
COPY server/ ./server/
COPY shared/ ./shared/
COPY src/ ./src/
RUN npm run build

FROM node:24-bookworm-slim AS server-deps
WORKDIR /app/server
COPY server/package.json ./
RUN npm install --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000

COPY package.json ./
COPY client/package.json ./client/
COPY server/package.json ./server/
COPY --from=server-deps /app/server/node_modules/ ./server/node_modules/
COPY --from=build /app/client/dist/ ./client/dist/
COPY --from=build /app/server/dist/server/src/ ./server/dist/server/src/
COPY --from=build /app/server/dist/server/services/ ./server/dist/server/services/
COPY --from=build /app/server/dist/shared/ ./server/dist/shared/
COPY --from=build /app/server/dist/src/ ./server/dist/src/

USER node
EXPOSE 3000
CMD ["npm", "start"]
