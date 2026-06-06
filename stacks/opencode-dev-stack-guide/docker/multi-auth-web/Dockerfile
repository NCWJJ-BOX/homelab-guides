FROM node:22-alpine

RUN apk add --no-cache git

ARG MULTI_AUTH_REPO=https://github.com/guard22/opencode-multi-auth-codex.git
ARG MULTI_AUTH_REF=main

RUN git clone --depth 1 --branch "$MULTI_AUTH_REF" "$MULTI_AUTH_REPO" /opt/opencode-multi-auth-codex

WORKDIR /opt/opencode-multi-auth-codex

# Windows browsers may resolve `localhost` to IPv6 (::1), while Docker Desktop
# port publishing is often IPv4-only. Force OAuth redirect/callback host to IPv4.
#
# Also accept root callbacks ("/?code=...") in case the IdP redirects without
# the expected `/auth/callback` path.
RUN sed -i 's|http://localhost:|http://127.0.0.1:|g' src/auth.ts src/index.ts \
 && node -e "const fs=require('fs'); const p='src/auth.ts'; let s=fs.readFileSync(p,'utf8'); const from=\"if (!req.url?.startsWith('/auth/callback')) {\"; const to=\"if (!req.url || (!req.url.startsWith('/auth/callback') && !req.url.startsWith('/?') && req.url !== '/')) {\"; if(!s.includes(from)) { throw new Error('patch target not found: '+from); } fs.writeFileSync(p, s.replace(from,to));"

RUN npm install
RUN npm run build
RUN npm prune --omit=dev

ENV NODE_ENV=production

EXPOSE 3435

ENTRYPOINT ["node", "/opt/opencode-multi-auth-codex/dist/cli.js"]
CMD ["web", "--host", "127.0.0.1", "--port", "3435"]
