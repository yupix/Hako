FROM rust:1-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY server server
COPY agent agent
RUN cargo build --release -p agent

FROM debian:bookworm-slim
# ss: コンテナ外で動くプロセス(services)の検出に使う
RUN apt-get update && apt-get install -y --no-install-recommends iproute2 && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/target/release/agent /usr/local/bin/agent
CMD ["agent"]
