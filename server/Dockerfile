FROM rust:1-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY server server
COPY agent agent
RUN cargo build --release -p server

FROM debian:bookworm-slim
COPY --from=build /src/target/release/server /usr/local/bin/server
CMD ["server"]
