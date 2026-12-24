# check:  type check and tests       docker build --target check .
# bundle: only the built file        docker build --target bundle --output dist .
# local:  the bot without AWS         docker compose up --build
# (last): the agent as AWS runs it   docker build -t lottery-agent .
FROM node:24-slim AS source
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .

FROM source AS check
RUN npm run check && npm test

FROM source AS build
RUN npm run build

FROM scratch AS bundle
COPY --from=build /app/dist/index.mjs /

# No packages are needed: Node runs the TypeScript directly.
FROM node:24-slim AS local
WORKDIR /app
COPY package.json ./
COPY agent ./agent
COPY lib ./lib
RUN mkdir data && chown node:node data
USER node
CMD ["node", "agent/local.ts"]

FROM public.ecr.aws/lambda/nodejs:24
COPY --from=build /app/dist/index.mjs ${LAMBDA_TASK_ROOT}/
CMD ["index.handler"]
