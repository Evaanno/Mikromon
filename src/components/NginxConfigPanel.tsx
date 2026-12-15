import { useMemo, useState } from 'react';
import { Check, Copy, Download, ServerCog } from 'lucide-react';
import { generateNginxConfig, type NginxConfigOptions } from '../lib/nginx';

interface NginxConfigPanelProps {
  compact?: boolean;
}

export function NginxConfigPanel({ compact = false }: NginxConfigPanelProps) {
  const defaultDomain =
    typeof window !== 'undefined' && window.location.hostname
      ? window.location.hostname
      : 'mikromon.yourdomain.com';

  const [opts, setOpts] = useState<NginxConfigOptions>({
    domain: defaultDomain === 'localhost' ? 'mikromon.yourdomain.com' : defaultDomain,
    upstreamHost: '127.0.0.1',
    upstreamPort: 3000,
    sslEnabled: true,
    sslCertPath: '',
    sslKeyPath: '',
    clientMaxBodySizeMb: 10,
    proxyTimeoutSec: 60,
    enableGzip: true,
    ipAllowList: '',
  });
  const [copied, setCopied] = useState(false);

  const configText = useMemo(() => generateNginxConfig(opts), [opts]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(configText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownload = () => {
    const blob = new Blob([configText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mikromon-nginx.conf';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="px-4 sm:px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-300 shrink-0">
            <ServerCog className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Nginx Reverse Proxy Configuration
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Express trust-proxy is active (`X-Forwarded-*`). Generate your Nginx server block below.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[34px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy Config'}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[34px] px-3.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Download .conf
          </button>
        </div>
      </div>

      <div className={`p-4 sm:p-5 grid grid-cols-1 ${compact ? '' : 'lg:grid-cols-12'} gap-5`}>
        <div className={`${compact ? '' : 'lg:col-span-5'} space-y-3 text-xs`}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Domain / Server Name (`server_name`)
              </label>
              <input
                type="text"
                value={opts.domain}
                onChange={(e) => setOpts({ ...opts, domain: e.target.value })}
                placeholder="mikromon.isp.net or _"
                className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Upstream Host
              </label>
              <input
                type="text"
                value={opts.upstreamHost}
                onChange={(e) => setOpts({ ...opts, upstreamHost: e.target.value })}
                className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Upstream Port
              </label>
              <input
                type="number"
                min="1"
                max="65535"
                value={opts.upstreamPort}
                onChange={(e) => setOpts({ ...opts, upstreamPort: Number(e.target.value) })}
                className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Max Upload Body (MB)
              </label>
              <input
                type="number"
                min="1"
                max="100"
                value={opts.clientMaxBodySizeMb}
                onChange={(e) => setOpts({ ...opts, clientMaxBodySizeMb: Number(e.target.value) })}
                className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Proxy Read Timeout (s)
              </label>
              <input
                type="number"
                min="15"
                max="600"
                value={opts.proxyTimeoutSec}
                onChange={(e) => setOpts({ ...opts, proxyTimeoutSec: Number(e.target.value) })}
                className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>
          </div>

          {opts.sslEnabled && (
            <div className="grid grid-cols-1 gap-2.5 pt-1">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  SSL Fullchain Path (optional override)
                </label>
                <input
                  type="text"
                  value={opts.sslCertPath}
                  onChange={(e) => setOpts({ ...opts, sslCertPath: e.target.value })}
                  placeholder={`/etc/letsencrypt/live/${opts.domain || 'domain'}/fullchain.pem`}
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono text-[11px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  SSL Private Key Path (optional override)
                </label>
                <input
                  type="text"
                  value={opts.sslKeyPath}
                  onChange={(e) => setOpts({ ...opts, sslKeyPath: e.target.value })}
                  placeholder={`/etc/letsencrypt/live/${opts.domain || 'domain'}/privkey.pem`}
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono text-[11px]"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Allowed Admin Subnets / IPs (comma-separated, optional)
            </label>
            <input
              type="text"
              value={opts.ipAllowList}
              onChange={(e) => setOpts({ ...opts, ipAllowList: e.target.value })}
              placeholder="192.168.88.0/24, 10.0.0.0/8"
              className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
            />
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-1">
            <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={opts.sslEnabled}
                onChange={(e) => setOpts({ ...opts, sslEnabled: e.target.checked })}
                className="w-4 h-4 rounded border-slate-300 text-blue-600"
              />
              Enable HTTPS (443 + HTTP Redirect)
            </label>

            <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={opts.enableGzip}
                onChange={(e) => setOpts({ ...opts, enableGzip: e.target.checked })}
                className="w-4 h-4 rounded border-slate-300 text-blue-600"
              />
              Enable Gzip Compression
            </label>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-600 dark:text-slate-400 space-y-1">
            <div>sudo cp mikromon-nginx.conf /etc/nginx/sites-available/mikromon.conf</div>
            <div>sudo ln -sf /etc/nginx/sites-available/mikromon.conf /etc/nginx/sites-enabled/</div>
            <div>sudo nginx -t &amp;&amp; sudo systemctl reload nginx</div>
          </div>
        </div>

        <div className={`${compact ? '' : 'lg:col-span-7'} flex flex-col`}>
          <pre className="flex-1 p-3.5 rounded-xl bg-slate-950 text-slate-100 border border-slate-800 font-mono text-[11px] leading-relaxed overflow-x-auto max-h-[380px]">
            <code>{configText}</code>
          </pre>
        </div>
      </div>
    </section>
  );
}
