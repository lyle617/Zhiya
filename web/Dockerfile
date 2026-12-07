FROM mcr.microsoft.com/playwright:v1.62.1-noble
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3004 WEB_DATA_DIR=/data
COPY web/package.json web/package-lock.json ./web/
RUN npm --prefix web ci --omit=dev --ignore-scripts
COPY web ./web
RUN mkdir -p /data && chown -R pwuser:pwuser /data /app
USER pwuser
EXPOSE 3004
CMD ["node", "web/server.cjs"]
