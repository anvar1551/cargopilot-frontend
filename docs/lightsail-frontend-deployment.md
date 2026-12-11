# Lightsail Frontend Deployment

This frontend is intended to run on the same Lightsail server as the backend.

## Dashboard session release gate

Forward the dashboard origin's entire `/api/` namespace to Next.js, including
authentication, business reads and writes, and event streams. A direct proxy to
Fastify bypasses the cookie gateway. Keep the upstream bearer API private from
the dashboard ingress. Any existing native or webhook ingress requires its own
reviewed route and is outside this dashboard change.

Terminate TLS on the dashboard origin, preserve Host and the original HTTPS
scheme, disable proxy caching and buffering for authentication and SSE, and
keep session and CSRF headers out of logs. Configure `WEB_SESSION_ORIGIN` to
the exact browser HTTPS origin, `WEB_BACKEND_URL` to the private API, and
`WEB_SESSION_REDIS_URL` to the private session store. Keep all three out of
public build arguments. When Next.js and Fastify share the host networking
boundary, the private API can be a loopback URL. With separate container
networks the existing gateway requires HTTPS for a non-loopback backend host.

Before exposing a pilot, pin the frontend and backend commits and image digests
and verify the deployed proxy and runtime configuration against them. Recheck
login, rotation, CSRF, logout, membership revocation and stream closure through
the actual ingress. A local validation does not establish what is running in AWS.

## Dashboard HTTPS proxy

Use these locations inside the TLS virtual host for the approved dashboard
origin. Adapt the loopback frontend listener to the reviewed deployment.
Redirect cleartext traffic to HTTPS at the edge.

```nginx
location ^~ /api/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_buffering off;
    proxy_cache off;
    gzip off;
    access_log off;
}

location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Proto https;
}
```

The `/api/` proxy preserves the request URI, browser Origin, cookies and CSRF
header. The verification used the equivalent routing through a local HTTPS
proxy. Review and test the actual Nginx configuration before rollout.

## CI

The repo includes `.github/workflows/frontend-ci.yml`.

It validates every push and pull request by running:

- `npm ci`
- `npm run lint`
- `npm run build`
