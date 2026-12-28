# ord, built from its published source. There is no official ord image, and no Linux build for Apple
# silicon, so this works the same on every computer. The first build takes a while (10 to 30 minutes).
FROM rust:1-bookworm AS build
# compose.yml sets the version.
ARG ORD_VERSION
RUN cargo install ord --version ${ORD_VERSION} --locked --root /out

FROM debian:bookworm-slim
COPY --from=build /out/bin/ord /usr/local/bin/ord
ENV RUST_BACKTRACE=1
ENTRYPOINT ["ord"]
