FROM node:22-alpine
WORKDIR /srv
COPY app/package.json app/package-lock.json ./app/
RUN cd app && npm ci --omit=dev
COPY app/ ./app/
COPY data/ ./data/
ENV NODE_ENV=production
EXPOSE 8080
WORKDIR /srv/app
CMD ["node", "server.js"]
