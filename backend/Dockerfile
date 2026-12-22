# The backend's image (spec 217 AC-21). Build with the repository root as the context:
#   docker build -f backend/Dockerfile .
# Base images are pinned by digest; the build image's Rust is the release rust-toolchain.toml pins.

FROM rust:1.98.0-slim-trixie@sha256:17d1ba895198f9934c6314ec5346a0d5115372f3243390c3d731e242f35c2f27 AS build
COPY rust-toolchain.toml /tmp/rust-toolchain.toml
RUN want="$(sed -n 's/^channel = "\(.*\)"$/\1/p' /tmp/rust-toolchain.toml)" \
 && rustc --version | grep -q "^rustc $want " \
 || { echo "the build image's Rust ($(rustc --version)) is not rust-toolchain.toml's ($want)" >&2; exit 1; }
WORKDIR /src
COPY backend/ backend/
COPY widgets/ widgets/
ENV SQLX_OFFLINE=true
RUN cd backend \
 && cargo build --release --locked -p panelator-backend \
 && mkdir -p /out \
 && cp target/release/panelator-backend /out/
# Every widgets/*/manifest.json as <widget>/manifest.json; the directory may be empty.
RUN mkdir -p /out/manifests \
 && for f in widgets/*/manifest.json; do \
      [ -f "$f" ] || continue; \
      w="$(basename "$(dirname "$f")")"; mkdir -p "/out/manifests/$w"; cp "$f" "/out/manifests/$w/"; \
    done

FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0
# The binary trusts the system's roots for the SMTP server and for Google's and GitHub's HTTPS calls
# (spec 231), and this image ships none.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --no-create-home --shell /usr/sbin/nologin panelator
COPY --from=build /out/panelator-backend /usr/local/bin/panelator-backend
COPY --from=build /out/manifests /usr/share/panelator/manifests
ENV PANELATOR_MANIFESTS=/usr/share/panelator/manifests \
    PANELATOR_LISTEN=0.0.0.0:8080
# The asset files (spec 349); the compose file mounts a volume here. A named volume copies this
# directory's owner, so the backend's user can write to it.
RUN mkdir -p /var/lib/panelator/assets && chown 10001 /var/lib/panelator/assets
USER 10001
EXPOSE 8080
ENTRYPOINT ["panelator-backend"]
CMD ["serve"]
