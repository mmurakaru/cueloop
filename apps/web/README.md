# Cueloop web

Run `pnpm run dev` from the repository root. The [toolkit](../../toolkit/README.md) builds and serves the web client with the workspace host. Edit the source here, then rebuild with `npm --prefix toolkit run build`. Files under `toolkit/dist/web` are generated for distribution.

The [iOS app](../ios/) connects to the same host. Docker Compose includes this folder as a separate build context.
