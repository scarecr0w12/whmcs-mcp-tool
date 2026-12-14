# Run the WHMCS MCP server in Docker

This server uses MCP over **stdio**. Configure your MCP client to launch one attached container per session. Keep stdin open (`docker run -i`), but **do not allocate a TTY** (`-t` or `-it`): stdout must contain only MCP messages, while diagnostics go to stderr. Don't use `docker compose up -d`, publish a port, or probe the process with an HTTP health check.

## Configure credentials

Copy `.env.example` to `.env`, restrict access to that file, and fill in `WHMCS_API_URL` (the HTTPS installation base URL, not `/includes/api.php`), `WHMCS_API_IDENTIFIER`, and `WHMCS_API_SECRET`. Set `WHMCS_ACCESS_KEY` only if your WHMCS installation requires it. Use a WHMCS API role limited to the read actions you need. Do not commit `.env`, put secrets in Docker build arguments, or embed them in MCP client arguments. Users with access to the Docker daemon can inspect container environment variables.

If you already export the variables in the MCP client's environment, skip `.env` and use Docker `--env WHMCS_API_URL`, `--env WHMCS_API_IDENTIFIER`, and `--env WHMCS_API_SECRET` (and `--env WHMCS_ACCESS_KEY` if needed) in place of `--env-file`. A local Node launch can also load an optional `.env` from its working directory. With Docker, `--env-file` injects variables at runtime; it does not copy the file into the container.

## Run with Docker or Compose

The published release image is `ghcr.io/scarecr0w12/whmcs-mcp-tool:2.0.0`. It targets `linux/amd64` and `linux/arm64`. Pin a version or digest for production. `main` is a development build; `latest` tracks the most recent stable release. GHCR may require package read access.

```sh
docker run --init -i --rm --read-only --env-file .env ghcr.io/scarecr0w12/whmcs-mcp-tool:2.0.0
```

The examples below use a local build:

Build a local image:

```sh
docker build --tag whmcs-mcp-server .
```

Have your MCP client launch the following command. Substitute an absolute `.env` path when the client runs from a different directory.

```sh
docker run --init -i --rm --read-only --env-file .env whmcs-mcp-server
```

For the published image, replace the last argument with `ghcr.io/scarecr0w12/whmcs-mcp-tool:<version>` (for example, `:2.0.0`). Prefer a version tag or digest over `:latest`.

Compose v2 can build and launch the same stdio server from the checkout. Compose reads the required variables from your environment or project `.env`; `--env-file /absolute/path/to/.env` before `run` selects a different file. For clients launched elsewhere, put `--project-directory /absolute/path/to/checkout` before `run`.

```sh
docker compose build
docker compose run --rm -T whmcs-mcp-server
```

Build separately so build output never shares the MCP transport. Configure the client to launch only the `run` command. The attached process waits for an MCP client to send requests; seeing a terminal wait is not a health check. The container is removed when it exits.

## Configure an MCP client

For Claude Desktop, add this to `claude_desktop_config.json` and adjust the environment file path and image name:

```json
{
  "mcpServers": {
    "whmcs": {
      "command": "docker",
      "args": [
        "run", "--init", "-i", "--rm", "--read-only",
        "--env-file", "/absolute/path/to/.env", "whmcs-mcp-server"
      ]
    }
  }
}
```

For VS Code, use this in `.vscode/mcp.json` instead of the local Node command if you want to launch Docker:

```json
{
  "servers": {
    "whmcs-mcp-server": {
      "type": "stdio",
      "command": "docker",
      "args": [
        "run", "--init", "-i", "--rm", "--read-only",
        "--env-file", "${workspaceFolder}/.env", "whmcs-mcp-server"
      ]
    }
  }
}
```

## Read-only mode and approved writes

The server is read-only by default: mutating tools are not advertised. This is independent of Docker's `--read-only`, which only makes the root filesystem read-only. The example Compose service explicitly keeps WHMCS in read-only mode. Leave writes off for normal use; see [Configuration](CONFIGURATION.md) for action allowlists, sensitive reads, and write approval settings.

For a separate deployment that needs an approved write, explicitly configure `WHMCS_READ_ONLY=false`, an exact `WHMCS_WRITE_ACTIONS` allowlist, separate write credentials, and the approval paths. The image runs as the official Node image's non-root `node` user (UID 1000). Mount a private approval directory owned by the container user (mode `0700`) as writable, and mount the operator's Ed25519 public key read-only. `WHMCS_APPROVAL_DIR` and `WHMCS_APPROVAL_PUBLIC_KEY_FILE` must point to absolute **container** paths. Keep `--read-only` for the rest of the container. Keep the signing private key and the `whmcs-approve` signing workflow outside the container.

## Troubleshoot without contacting WHMCS

Check your MCP client's server stderr if startup fails. Verify the IDE can find Docker, the image is available, the env file is readable, and there is no `-t` in the client arguments. Avoid dumping or sharing `docker inspect` output containing credentials. If startup succeeds but a tool fails, verify the HTTPS URL, container egress to your WHMCS installation, and the API role for that action.

In a development checkout with dependencies already installed, you can verify the MCP initialize and tool-list responses for a local image with networking disabled:

```sh
node scripts/check-package.mjs --docker whmcs-mcp-server
```

This does not call any WHMCS tool or validate live WHMCS credentials.
