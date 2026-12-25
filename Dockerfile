FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts
COPY web ./web
COPY vite.config.js ./
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --chown=node:node src ./src
COPY --chown=node:node data/restaurants.json data/dishes.json ./data/
ENV NODE_ENV=production HOST=0.0.0.0 PORT=7860
EXPOSE 7860
USER node
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/live').then(r=>process.exit(r.ok?0:1))"
CMD ["node","src/server.js"]
