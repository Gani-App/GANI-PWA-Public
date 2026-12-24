# GANI Messenger candidate

This is an additional local Node.js service for the public v40 source tree. It does not connect to MT5 or modify trading settings.

## Local start

Requires Node.js 24 or later with built-in SQLite.

```sh
node messenger-server.mjs
```

Open http://127.0.0.1:8790/messenger.html or the Messenger link on the home page. Register two separate users in separate browser profiles to test private and group messages. Data is stored in `.gani-data/messenger.sqlite` by default. Set `GANI_DATA_DIR` to use another directory. Never commit the database.

```sh
node --test messenger.test.mjs
```

## Deployment

GitHub Pages serves static files only. This feature requires a persistent Node service with a writable private database directory. Deploy behind an HTTPS reverse proxy with the same origin for web and API. Set `GANI_HTTPS=1`, `HOST` and `PORT` for the deployment. Configure backups, monitoring, account recovery, abuse controls and a security review before public launch.

Voice/video uses WebRTC and requests device permissions only when the user starts or accepts a call. Set `GANI_ICE_SERVERS` to a JSON array of your authorized STUN/TURN server configurations for cross-network calls. No external ICE service is configured by default. Use short-lived TURN credentials in a production deployment. Test with two actual devices over HTTPS.

The app's existing demo market data and other v40 modules remain unchanged. This candidate does not include a public deployment or production acceptance.

## HTTPS hosting with Docker Compose

On a server you control, point a domain's DNS to the server and allow inbound TCP 80 and 443. Install Docker with Compose. Set `GANI_DOMAIN` to that domain in the server's environment or a private `.env` file, then run:

```sh
docker compose up -d --build
```

Caddy obtains and renews the HTTPS certificate. The SQLite database is kept in the private `messenger-data` volume. Back up that volume consistently and test restoration before accepting real users. The proxy is the only public service. Configure `GANI_ICE_SERVERS` privately if required. A domain and an existing server are needed; this configuration does not purchase hosting.
