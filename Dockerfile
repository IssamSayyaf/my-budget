# syntax=docker/dockerfile:1

FROM node:22-slim AS client-build

WORKDIR /app/client

COPY client/package*.json ./
RUN npm ci

COPY client/ ./
RUN npm run build


FROM node:22-slim AS server-deps

WORKDIR /app/server

COPY server/package*.json ./
RUN npm ci --omit=dev


FROM node:22-slim

WORKDIR /app

COPY server ./server
COPY --from=server-deps /app/server/node_modules ./server/node_modules
COPY --from=client-build /app/client/dist ./client/dist

COPY package.json ./
COPY .env.example ./

RUN mkdir -p /app/server/data

EXPOSE 4000

CMD ["sh","-c","node server/src/seed.js && node server/src/index.js"]