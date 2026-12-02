# Writ Community in one image: web app on WEB_PORT (8543), API + collaboration server on SERVER_PORT (8544); see .env.template.
# LaTeX and PDF export come from the rocs service (ROCS_URL); compose.yaml runs both. Without compose:
#   podman build -t writ .                     (docker build -f Containerfile -t writ .)
#   podman run -d --name writ -p 8543:8543 -p 8544:8544 -v writ-data:/data --env-file .env writ
# Open http://localhost:8543 and sign in as admin with the password the first start prints (podman logs writ).
# Other ports or a domain: set them in .env (PUBLIC_API_URL, PUBLIC_COLLAB_URL, WEB_ORIGIN); the same image serves any host.
FROM docker.io/library/node:24-alpine AS build
RUN corepack enable && corepack prepare pnpm@12.23.0 --activate
WORKDIR /writ
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY apps/server/package.json apps/server/
COPY apps/vscode/package.json apps/vscode/
COPY packages/rash/package.json packages/rash/
RUN pnpm install --frozen-lockfile
COPY . .
RUN NEXT_TELEMETRY_DISABLED=1 pnpm --filter @writeditor/web build \
 && cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static \
 && cp -r apps/web/public apps/web/.next/standalone/apps/web/public  # RASH's viewer (public/rash), framed by the Export dialog

# shortcut: the image keeps the whole build stage (dev deps included, TypeScript is run directly by Node); slim it with `pnpm deploy --prod` when size matters.
FROM build AS app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 DB_PATH=/data/writ.sqlite
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8543 8544
CMD ["node", "scripts/container-start.mjs"]
