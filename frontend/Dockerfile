FROM oven/bun:1.3
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY *.ts *.html *.css ./
USER bun
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ["bun", "index.ts"]
