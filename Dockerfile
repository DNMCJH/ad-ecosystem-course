FROM node:24.14.1-bookworm-slim AS dependencies
ARG SITE
WORKDIR /opt/ecosystem
COPY package.json package-lock.json ./
COPY apps/shop/package.json apps/shop/package.json
COPY apps/adplatform/package.json apps/adplatform/package.json
COPY apps/news/package.json apps/news/package.json
COPY apps/social/package.json apps/social/package.json
RUN npm ci --omit=dev --ignore-scripts --workspace=apps/$SITE && npm cache clean --force
RUN mkdir -p /isolated/node_modules && cp -R node_modules/. /isolated/node_modules/ && rm -rf /isolated/node_modules/@ad-eco
FROM node:24.14.1-bookworm-slim
ARG SITE
COPY --from=dependencies /isolated/node_modules/ /opt/ecosystem/node_modules/
WORKDIR /opt/ecosystem/apps/${SITE}
COPY shared/ /opt/ecosystem/shared/
COPY apps/${SITE}/ ./
COPY scripts/container-entry.js ./
RUN mkdir -p data && touch data/.volume && chown -R node:node data
ENV NODE_ENV=production
USER node
CMD ["node","container-entry.js"]
