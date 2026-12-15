export interface NginxConfigOptions {
  domain: string;
  upstreamHost: string;
  upstreamPort: number;
  sslEnabled: boolean;
  sslCertPath: string;
  sslKeyPath: string;
  clientMaxBodySizeMb: number;
  proxyTimeoutSec: number;
  enableGzip: boolean;
  ipAllowList: string;
}

export function generateNginxConfig(opts: NginxConfigOptions): string {
  const domain = opts.domain.trim() || '_';
  const upstreamHost = opts.upstreamHost.trim() || '127.0.0.1';
  const upstreamPort = Number.isFinite(opts.upstreamPort) && opts.upstreamPort > 0 ? opts.upstreamPort : 3000;
  const maxBody = Math.max(1, Number(opts.clientMaxBodySizeMb) || 10);
  const timeout = Math.max(15, Number(opts.proxyTimeoutSec) || 60);
  const certPath = opts.sslCertPath.trim() || `/etc/letsencrypt/live/${domain === '_' ? 'mikromon.local' : domain}/fullchain.pem`;
  const keyPath = opts.sslKeyPath.trim() || `/etc/letsencrypt/live/${domain === '_' ? 'mikromon.local' : domain}/privkey.pem`;

  const allowLines = opts.ipAllowList
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((cidr) => `    allow ${cidr};`);

  const accessBlock =
    allowLines.length > 0
      ? `\n    # Restrict management UI to trusted ISP subnets\n${allowLines.join('\n')}\n    deny all;\n`
      : '';

  const gzipBlock = opts.enableGzip
    ? `
    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/plain text/css application/json application/javascript text/xml application/xml text/javascript image/svg+xml;
`
    : '';

  const proxyLocation = `    location / {
        proxy_pass http://mikromon_backend;
        proxy_http_version 1.1;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";

        proxy_connect_timeout 15s;
        proxy_send_timeout ${timeout}s;
        proxy_read_timeout ${timeout}s;
        proxy_buffering off;${accessBlock}    }`;

  const securityHeaders = `    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;`;

  const upstream = `upstream mikromon_backend {
    server ${upstreamHost}:${upstreamPort};
    keepalive 32;
}`;

  if (opts.sslEnabled) {
    return `# MikroMon Reverse Proxy Configuration (HTTPS + HTTP Redirect)
# Save as: /etc/nginx/sites-available/mikromon.conf

${upstream}

server {
    listen 80;
    listen [::]:80;
    server_name ${domain};

    # ACME Let's Encrypt challenge path
    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location / {
        return 301 https://$host$request_uri;
    }
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name ${domain};

    ssl_certificate     ${certPath};
    ssl_certificate_key ${keyPath};
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_ciphers         HIGH:!aNULL:!MD5;
    ssl_session_cache   shared:SSL:10m;
    ssl_session_timeout 10m;

    client_max_body_size ${maxBody}M;
${securityHeaders}
${gzipBlock}
${proxyLocation}
}
`;
  }

  return `# MikroMon Reverse Proxy Configuration (HTTP)
# Save as: /etc/nginx/sites-available/mikromon.conf

${upstream}

server {
    listen 80;
    listen [::]:80;
    server_name ${domain};

    client_max_body_size ${maxBody}M;
${securityHeaders}
${gzipBlock}
${proxyLocation}
}
`;
}
