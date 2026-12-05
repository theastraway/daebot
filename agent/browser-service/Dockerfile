# daebot-browser: headless Chromium (Playwright's chromium-headless-shell) behind an egress proxy.
# Render builds this with rootDir agent/browser-service. Runs as the unprivileged node user.
FROM node:24-bookworm-slim
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright NODE_ENV=production
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund \
 && npx playwright-core install --with-deps --only-shell chromium \
 && rm -rf /var/lib/apt/lists/* /root/.npm \
 && chmod -R a+rX /ms-playwright
COPY src ./src
USER node
ENV PORT=10000
EXPOSE 10000
CMD ["node", "src/server.ts"]
