# check:  type check and tests       docker build --target check .
# bundle: only the built file        docker build --target bundle --output dist .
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

FROM public.ecr.aws/lambda/nodejs:26
COPY --from=build /app/dist/index.mjs ${LAMBDA_TASK_ROOT}/
CMD ["index.handler"]
