# Production image for FRUIT ERP: Express API + built React PWA.
FROM node:22-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

# Prisma needs OpenSSL at runtime.
RUN apt-get update -y \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Install dependencies first so Docker can cache this layer.
COPY package.json package-lock.json ./
COPY server/package.json server/package.json
COPY web/package.json web/package.json
RUN npm ci --include=dev

# Copy the source and build the API and web app.
COPY server server
COPY web web
RUN npm run db:generate && npm run build

# Render sets PORT at runtime. The app listens on APP_HOST:PORT.
ENV APP_HOST=0.0.0.0
EXPOSE 10000

# Runs database migrations, creates the first Owner from env vars, then starts the server.
CMD ["npm", "run", "deploy:start"]
