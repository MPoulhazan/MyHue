# HyperHDR : paquet officiel, version et empreinte figées. Réglages gardés dans /data (sauvegardes HA).
FROM debian:trixie-slim

ARG HYPERHDR_VERSION=22.0.0
ARG HYPERHDR_SHA256=973ae9a3737e1b53c933bd98a452800e9abb8e4c222ff271b25d077fd7a9b753

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && curl -fsSL -o /tmp/hyperhdr.deb "https://github.com/awawa-dev/HyperHDR/releases/download/v${HYPERHDR_VERSION}.0/HyperHDR-${HYPERHDR_VERSION}.trixie-x86_64.deb" \
    && echo "${HYPERHDR_SHA256}  /tmp/hyperhdr.deb" | sha256sum -c - \
    && apt-get install -y --no-install-recommends /tmp/hyperhdr.deb \
    && rm -rf /tmp/hyperhdr.deb /var/lib/apt/lists/* \
    && /usr/bin/hyperhdr --version

CMD ["/usr/bin/hyperhdr", "--service", "--userdata", "/data"]
