# syntax=docker/dockerfile:1

# Stage 1: Build Ember Frontend
# Bookworm, not bullseye: Debian 11 LTS ended 2026-08-31, so
# deb.debian.org/debian-security/dists/bullseye-security/InRelease is no
# longer refreshed and `apt-get update` fails with "Release file ... is
# expired". node:22-bookworm is the current official Debian variant.
FROM node:22-bookworm AS frontend-builder
WORKDIR /app/frontend
# Install build dependencies for native modules (like sqlite3)
RUN apt-get update -qq && apt-get install -y \
    python3 \
    make \
    g++ \
    && ln -s /usr/bin/python3 /usr/bin/python

COPY app/frontend/package*.json ./
# We need to copy any local plugins/addons if they exist
COPY app/frontend/ ./
RUN npm install
RUN npx ember build --environment production

# Stage 2: Final Rails Image
FROM ruby:3.4.13-slim-bookworm
WORKDIR /app

# Install system dependencies
# imagemagick (convert/identify/montage) and ghostscript (gs, which the obf gem runs directly to merge PDFs) are
# required by ButtonImage upload processing (app/models/concerns/uploadable.rb `identify`)
# and lib/sentence_pic.rb (`convert`) -- LL-5954bcbbe6: missing here caused
# "No such file or directory - identify" Resque failures in the Cloud Run image.
RUN apt-get update -qq && apt-get install -y \
    build-essential \
    libpq-dev \
    curl \
    git \
    libvips \
    imagemagick \
    ghostscript \
    pkg-config \
    libyaml-dev \
    && rm -rf /var/lib/apt/lists/*

# Install Node.js (needed for Rails asset pipeline)
# npm is pinned to the v10 major because newer npm releases can require a
# Node major beyond 22, which would break this build without warning.
RUN curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && \
    apt-get install -y nodejs && \
    npm install -g npm@10

# Set environment
ENV RAILS_ENV="production" \
    BUNDLE_WITHOUT="development test" \
    BUNDLE_DEPLOYMENT="1"

# Extra ImageMagick rules on top of Debian's policy; see the file for why.
ENV MAGICK_CONFIGURE_PATH=/app/config/imagemagick

# Install gems
COPY Gemfile Gemfile.lock ./
RUN bundle install

# Copy application code
COPY . .

# Fails the build unless ImageMagick lists our policy file, reads through its last coder rule, and enforces it.
RUN convert -list policy > /tmp/policy.txt && \
    grep -q 'Path: /app/config/imagemagick/policy.xml' /tmp/policy.txt && \
    grep -qi 'pattern: PCL' /tmp/policy.txt && \
    convert text:/etc/passwd null: 2>&1 | grep -q "security policy .TEXT" && \
    rm /tmp/policy.txt

# Copy built Ember assets from the frontend-builder stage
COPY --from=frontend-builder /app/frontend/dist ./app/frontend/dist

# Client-public config baked into globals.js.erb AT asset-precompile (build time), not read at
# runtime: window.maps_key (Google Maps embed) and window.default_host. These are emitted to the
# browser, so they are NOT secrets. They must be present during precompile or the compiled
# /assets/globals.js bakes dummy values (default_host=localhost, maps_key omitted). On Render this
# worked implicitly because the build env carried the real values; the GCP build must be told via
# --build-arg (see .github/workflows/deploy-cloudrun.yml "Build and push image"). Defaults keep the
# old dummy behavior so a bare `docker build` (local/dev) still succeeds.
ARG MAPS_KEY=""
ARG APP_DEFAULT_HOST="localhost"

# Precompile assets. Server secrets stay dummy (the asset pipeline never reads them); the two
# client-public build args above carry their real values into globals.js.erb.
RUN export SECRET_KEY_BASE=dummy_key_at_least_30_characters_long_for_build && \
    export COOKIE_KEY=dummy_key_at_least_30_characters_long_for_build && \
    export SECURE_ENCRYPTION_KEY=dummy_key_at_least_30_characters_long_for_build && \
    export SECURE_NONCE_KEY=dummy_key_at_least_30_characters_long_for_build && \
    export DATABASE_URL=postgres://postgres@localhost/dummy && \
    export REDIS_URL=redis://localhost:6379/0 && \
    export DEFAULT_HOST="$APP_DEFAULT_HOST" && \
    export MAPS_KEY="$MAPS_KEY" && \
    bundle exec rake extras:assert_js && \
    bundle exec rake extras:copy_terms && \
    bundle exec rake assets:precompile && \
    bundle exec rake assets:clean

# Entrypoint script
COPY bin/docker-entrypoint /usr/bin/
RUN chmod +x /usr/bin/docker-entrypoint

# Ensure the Resque worker entrypoint (copied in via the COPY . . above) is executable,
# regardless of how the host filesystem reported its mode bits. The web and worker
# processes share this image; the worker is launched via this script.
RUN chmod +x bin/docker-worker-entrypoint

# Non-root runtime user (least privilege)
RUN groupadd --gid 1000 app && \
    useradd --uid 1000 --gid app --home-dir /app --no-create-home --shell /usr/sbin/nologin app && \
    chown -R app:app /app
USER app

ENTRYPOINT ["docker-entrypoint"]

# EXPOSE documents the local docker-compose port. Cloud Run ignores it and injects PORT
# (8080) at runtime; config/puma.rb already binds ENV['PORT'], so no change is needed there.
# No HTTP startup probe is configured on the Cloud Run services; the deploy workflow itself probes
# GET /api/v1/health on the new revision before shifting traffic (.github/workflows/deploy-cloudrun.yml).
EXPOSE 3000
CMD ["bundle", "exec", "puma", "-C", "config/puma.rb"]
