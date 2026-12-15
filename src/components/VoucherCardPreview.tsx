import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { QrCode, Wifi } from 'lucide-react';
import { formatCurrency } from '../lib/format';
import { sanitizeHexColor } from '../lib/voucherTemplates';
import type { CustomVoucherTemplate, HotspotProfile, HotspotUser } from '../types/mikrotik';

export function QrBadge({ value, size = 72 }: { value: string; size?: number }) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, {
      width: Math.max(96, size * 2),
      margin: 1,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className="border border-slate-300 bg-slate-50 flex items-center justify-center text-slate-400 shrink-0"
      >
        <QrCode className="w-5 h-5" />
      </div>
    );
  }

  return (
    <img
      src={dataUrl}
      alt={`QR login for ${value}`}
      width={size}
      height={size}
      className="border border-slate-200 bg-white block shrink-0"
    />
  );
}

interface VoucherCardPreviewProps {
  template: CustomVoucherTemplate;
  user: HotspotUser;
  profile?: HotspotProfile;
  index: number;
  dnsName: string;
  currency: string;
  brandTitleOverride?: string;
  ssidOverride?: string;
  headerNoteOverride?: string;
  footerNoteOverride?: string;
  logoDataUrlOverride?: string;
  showLogoOverride?: boolean;
  logoSizeOverride?: number;
}

export function VoucherCardPreview({
  template,
  user,
  profile,
  index,
  dnsName,
  currency,
  brandTitleOverride,
  ssidOverride,
  headerNoteOverride,
  footerNoteOverride,
  logoDataUrlOverride,
  showLogoOverride,
  logoSizeOverride,
}: VoucherCardPreviewProps) {
  const accent = sanitizeHexColor(template.accentColor);
  const brandTitle = brandTitleOverride || template.brandTitle || 'MetroWave Hotspot';
  const ssidLabel = ssidOverride !== undefined ? ssidOverride : template.ssidLabel;
  const headerNote = headerNoteOverride || template.headerNote || 'Connect to WiFi & scan QR';
  const footerNote = footerNoteOverride || template.footerNote || `http://${dnsName}`;
  const activeLogoUrl =
    logoDataUrlOverride !== undefined ? logoDataUrlOverride : template.logoDataUrl || '';
  const shouldStampLogo =
    (showLogoOverride !== undefined ? showLogoOverride : template.showLogo !== false) &&
    Boolean(activeLogoUrl);
  const logoPx = Math.max(
    18,
    Math.min(44, logoSizeOverride ?? template.logoSize ?? (template.density === 'compact' ? 22 : 26))
  );

  const loginUrl = `http://${dnsName}/login?username=${encodeURIComponent(
    user.name
  )}&password=${encodeURIComponent(user.password)}`;
  const isPinOnly = user.name === user.password;
  const validityText = user.limitUptime || profile?.validity || '1d';
  const speedText = profile?.rateLimit?.split(' ')[0] || 'Unlimited';
  const priceText = profile ? formatCurrency(profile.sellingPrice, currency) : '';

  const radiusClass =
    template.radius === 'sharp'
      ? 'rounded-none'
      : template.radius === 'subtle'
      ? 'rounded'
      : 'rounded-lg';

  const borderStyleCss =
    template.borderStyle === 'dashed'
      ? 'dashed'
      : template.borderStyle === 'dotted'
      ? 'dotted'
      : template.borderStyle === 'double'
      ? 'double'
      : 'solid';

  const borderWidthCss = template.borderStyle === 'double' ? '3px' : '1px';

  const padClass =
    template.density === 'compact'
      ? 'p-2.5'
      : template.density === 'spacious'
      ? 'p-4'
      : 'p-3.5';

  const codeSizeClass =
    template.codeSize === 'lg'
      ? 'text-lg'
      : template.codeSize === 'sm'
      ? 'text-sm'
      : 'text-base';

  const headerTextColor =
    template.headerStyle === 'solid' ? '#FFFFFF' : '#0F172A';
  const headerSubColor =
    template.headerStyle === 'solid' ? 'rgba(255,255,255,0.85)' : '#475569';
  const headerBg =
    template.headerStyle === 'solid'
      ? accent
      : template.headerStyle === 'tinted'
      ? `${accent}14`
      : '#FFFFFF';

  // 1. Thermal Roll Layout
  if (template.layout === 'thermal-roll') {
    return (
      <div
        className={`voucher-card-print w-full bg-white text-slate-900 text-center space-y-2.5 ${padClass} ${radiusClass}`}
        style={{ border: `${borderWidthCss} ${borderStyleCss} #94A3B8` }}
      >
        <div
          className="pb-2 border-b border-dashed border-slate-300 flex flex-col items-center gap-1"
          style={
            template.headerStyle !== 'plain'
              ? { backgroundColor: headerBg, color: headerTextColor, padding: '8px', borderRadius: '4px' }
              : undefined
          }
        >
          {shouldStampLogo && (
            <img
              src={activeLogoUrl}
              alt={`${brandTitle} logo`}
              style={{ height: logoPx, maxWidth: 120 }}
              className="object-contain rounded-xs"
            />
          )}
          <div className="text-sm font-bold tracking-tight">{brandTitle}</div>
          <div className="text-[11px]" style={{ color: headerSubColor }}>
            {headerNote}
          </div>
        </div>

        {(template.showProfile || template.showValidity) && (
          <div className="text-xs font-semibold text-slate-800">
            {template.showProfile && user.profile}
            {template.showProfile && template.showValidity && ' · '}
            {template.showValidity && validityText}
          </div>
        )}

        <div className="bg-slate-100 border border-slate-300 rounded py-2 px-3">
          <div className="text-[10px] text-slate-500">
            {isPinOnly ? 'Voucher Code' : 'Username / Password'}
          </div>
          <div className={`${codeSizeClass} font-mono font-bold tracking-wider text-slate-900`}>
            {user.name}
          </div>
          {!isPinOnly && (
            <div className="text-xs font-mono text-slate-700 mt-0.5">Pass: {user.password}</div>
          )}
        </div>

        {template.showQr && (
          <div className="flex justify-center pt-1">
            <QrBadge value={loginUrl} size={template.qrSize} />
          </div>
        )}

        <div className="flex items-center justify-between text-[11px] font-mono border-t border-dashed border-slate-300 pt-2">
          <span>{template.showRateLimit ? speedText : ''}</span>
          <span className="font-bold">{template.showPrice ? priceText : ''}</span>
        </div>
        <div className="flex items-center justify-between text-[10px] text-slate-500">
          <span className="truncate">{footerNote}</span>
          {template.showSerial && <span className="font-mono">#{index + 1}</span>}
        </div>
      </div>
    );
  }

  // 2. Perforated Ticket Stub Layout
  if (template.layout === 'ticket-stub') {
    return (
      <div
        className={`voucher-card-print bg-white text-slate-900 overflow-hidden flex items-stretch ${radiusClass}`}
        style={{ border: `${borderWidthCss} ${borderStyleCss} ${accent}` }}
      >
        {/* Main Ticket Body */}
        <div className={`flex-1 min-w-0 flex flex-col justify-between ${padClass}`}>
          <div>
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200">
              <div className="flex items-center gap-2 min-w-0">
                {shouldStampLogo && (
                  <img
                    src={activeLogoUrl}
                    alt={`${brandTitle} logo`}
                    style={{ width: logoPx, height: logoPx }}
                    className="object-contain rounded-xs shrink-0 bg-white/90 p-0.5"
                  />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 truncate">{brandTitle}</div>
                  {ssidLabel && (
                    <div className="inline-flex items-center gap-1 text-[10px] text-slate-500 font-mono">
                      <Wifi className="w-2.5 h-2.5" />
                      {ssidLabel}
                    </div>
                  )}
                </div>
              </div>
              {template.showProfile && (
                <span className="text-[10px] font-semibold text-slate-700 truncate">
                  {user.profile}
                </span>
              )}
            </div>

            <div className="py-2.5">
              <div className="text-[10px] text-slate-500">
                {isPinOnly ? 'Voucher PIN' : 'Username / Password'}
              </div>
              <div
                className={`${codeSizeClass} font-mono font-bold tracking-wider truncate`}
                style={{ color: accent }}
              >
                {user.name}
              </div>
              {!isPinOnly && (
                <div className="text-xs font-mono font-semibold text-slate-800 truncate">
                  Pass: {user.password}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 text-[10px] font-mono text-slate-600">
            <span className="truncate">
              {template.showValidity && validityText}
              {template.showValidity && template.showRateLimit && ' · '}
              {template.showRateLimit && speedText}
            </span>
            {template.showSerial && <span className="shrink-0">#{index + 1}</span>}
          </div>
        </div>

        {/* Perforated Stub */}
        <div
          className="w-[108px] shrink-0 border-l border-dashed border-slate-300 flex flex-col items-center justify-between p-2.5 text-center"
          style={{ backgroundColor: template.headerStyle === 'solid' ? accent : `${accent}10` }}
        >
          {template.showPrice && priceText ? (
            <div
              className="text-xs font-mono font-bold"
              style={{ color: template.headerStyle === 'solid' ? '#FFFFFF' : accent }}
            >
              {priceText}
            </div>
          ) : (
            <div className="text-[10px] font-mono text-slate-500">WiFi Pass</div>
          )}
          {template.showQr && <QrBadge value={loginUrl} size={Math.min(72, template.qrSize)} />}
          <div
            className="text-[9px] truncate w-full"
            style={{ color: template.headerStyle === 'solid' ? 'rgba(255,255,255,0.85)' : '#64748B' }}
          >
            {footerNote}
          </div>
        </div>
      </div>
    );
  }

  // 3. Accent Header Banner Layout
  if (template.layout === 'header-banner') {
    return (
      <div
        className={`voucher-card-print bg-white text-slate-900 overflow-hidden flex flex-col justify-between ${radiusClass}`}
        style={{ border: `${borderWidthCss} ${borderStyleCss} #CBD5E1` }}
      >
        <div
          className="px-3.5 py-2 flex items-center justify-between gap-2"
          style={{ backgroundColor: headerBg, color: headerTextColor }}
        >
          <div className="flex items-center gap-2 min-w-0">
            {shouldStampLogo && (
              <img
                src={activeLogoUrl}
                alt={`${brandTitle} logo`}
                style={{ width: logoPx, height: logoPx }}
                className="object-contain rounded-xs shrink-0 bg-white/95 p-0.5"
              />
            )}
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">{brandTitle}</div>
              <div className="text-[10px] truncate" style={{ color: headerSubColor }}>
                {ssidLabel ? `${ssidLabel} · ` : ''}
                {template.showProfile ? user.profile : headerNote}
              </div>
            </div>
          </div>
          {template.showPrice && priceText && (
            <div className="text-xs font-mono font-bold whitespace-nowrap shrink-0">
              {priceText}
            </div>
          )}
        </div>

        <div className={`${padClass} flex items-center justify-between gap-3`}>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div
              className="px-2.5 py-1.5 rounded border"
              style={{ borderColor: `${accent}40`, backgroundColor: `${accent}08` }}
            >
              <div className="text-[10px] text-slate-500">
                {isPinOnly ? 'Voucher Code' : 'Username'}
              </div>
              <div className={`${codeSizeClass} font-mono font-bold text-slate-950 truncate`}>
                {user.name}
              </div>
              {!isPinOnly && (
                <div className="text-xs font-mono font-semibold text-slate-700 truncate">
                  Pass: {user.password}
                </div>
              )}
            </div>

            <div className="text-[10px] font-mono text-slate-600">
              {template.showValidity && validityText}
              {template.showValidity && template.showRateLimit && ' · '}
              {template.showRateLimit && speedText}
            </div>
          </div>

          {template.showQr && <QrBadge value={loginUrl} size={template.qrSize} />}
        </div>

        <div className="px-3.5 py-1.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-500">
          <span className="truncate">{footerNote}</span>
          {template.showSerial && <span className="font-mono shrink-0 ml-2">#{index + 1}</span>}
        </div>
      </div>
    );
  }

  // 4. Classic Mikhmon Framed Layout
  if (template.layout === 'classic-box') {
    return (
      <div
        className={`voucher-card-print bg-white text-slate-900 overflow-hidden flex flex-col justify-between ${radiusClass}`}
        style={{ border: `${borderWidthCss} ${borderStyleCss} #94A3B8` }}
      >
        <div
          className="px-3 py-1.5 border-b border-slate-300 flex items-center justify-between gap-2"
          style={{ backgroundColor: headerBg, color: headerTextColor }}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {shouldStampLogo && (
              <img
                src={activeLogoUrl}
                alt={`${brandTitle} logo`}
                style={{ width: Math.min(24, logoPx), height: Math.min(24, logoPx) }}
                className="object-contain rounded-xs shrink-0 bg-white/90 p-0.5"
              />
            )}
            <span className="text-xs font-bold truncate">{brandTitle}</span>
          </div>
          {template.showSerial && (
            <span className="text-[10px] font-mono" style={{ color: headerSubColor }}>
              [{index + 1}]
            </span>
          )}
        </div>

        <div className={`${padClass} flex items-center justify-between gap-2.5`}>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="border border-slate-300 bg-slate-50 px-2.5 py-1.5 rounded-xs text-center">
              <div className="text-[9px] text-slate-500">
                {isPinOnly ? 'Voucher Code' : 'User / Password'}
              </div>
              <div className={`${codeSizeClass} font-mono font-bold text-slate-950 truncate`}>
                {user.name}
              </div>
              {!isPinOnly && (
                <div className="text-[11px] font-mono text-slate-700 truncate">
                  {user.password}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between text-[10px] font-mono text-slate-700">
              <span>{template.showProfile ? user.profile : ''}</span>
              <span className="font-bold">{template.showPrice ? priceText : ''}</span>
            </div>
            <div className="text-[10px] font-mono text-slate-500">
              {template.showValidity && validityText}
              {template.showValidity && template.showRateLimit && ' · '}
              {template.showRateLimit && speedText}
            </div>
          </div>

          {template.showQr && <QrBadge value={loginUrl} size={template.qrSize} />}
        </div>

        <div className="px-3 py-1 border-t border-slate-200 text-[10px] text-slate-500 flex items-center justify-between">
          <span className="truncate">{headerNote}</span>
          <span className="font-mono truncate ml-2">{footerNote}</span>
        </div>
      </div>
    );
  }

  // 5. Minimalist Ink-Saver Mono Layout
  if (template.layout === 'minimal-mono') {
    return (
      <div
        className={`voucher-card-print bg-white text-slate-950 flex flex-col justify-between ${padClass} ${radiusClass}`}
        style={{ border: `${borderWidthCss} ${borderStyleCss} #0F172A` }}
      >
        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-900">
          <div className="flex items-center gap-2 min-w-0">
            {shouldStampLogo && (
              <img
                src={activeLogoUrl}
                alt={`${brandTitle} logo`}
                style={{ width: logoPx, height: logoPx }}
                className="object-contain rounded-xs shrink-0"
              />
            )}
            <span className="text-xs font-bold tracking-tight truncate">{brandTitle}</span>
          </div>
          {template.showPrice && priceText && (
            <span className="text-xs font-mono font-bold shrink-0">{priceText}</span>
          )}
        </div>

        <div className="py-2.5 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-mono text-slate-600">
              {template.showProfile ? user.profile : headerNote}
            </div>
            <div className={`${codeSizeClass} font-mono font-bold tracking-wider mt-0.5 truncate`}>
              {user.name}
            </div>
            {!isPinOnly && (
              <div className="text-xs font-mono text-slate-800 truncate">
                PW: {user.password}
              </div>
            )}
            <div className="text-[10px] font-mono text-slate-600 mt-1">
              {template.showValidity && validityText}
              {template.showValidity && template.showRateLimit && ' / '}
              {template.showRateLimit && speedText}
            </div>
          </div>
          {template.showQr && <QrBadge value={loginUrl} size={template.qrSize} />}
        </div>

        <div className="pt-1.5 border-t border-slate-300 flex items-center justify-between text-[10px] font-mono text-slate-600">
          <span className="truncate">{footerNote}</span>
          {template.showSerial && <span>#{index + 1}</span>}
        </div>
      </div>
    );
  }

  // 6. Hospitality / Cafe Guest Pass Layout
  if (template.layout === 'hospitality-pass') {
    return (
      <div
        className={`voucher-card-print bg-white text-slate-900 overflow-hidden flex flex-col justify-between ${radiusClass}`}
        style={{ border: `${borderWidthCss} ${borderStyleCss} ${accent}55` }}
      >
        <div
          className="px-3.5 py-2.5 text-center border-b border-slate-200 flex flex-col items-center gap-1"
          style={{ backgroundColor: headerBg, color: headerTextColor }}
        >
          {shouldStampLogo && (
            <img
              src={activeLogoUrl}
              alt={`${brandTitle} logo`}
              style={{ height: logoPx, maxWidth: 110 }}
              className="object-contain rounded-xs bg-white/90 p-0.5"
            />
          )}
          <div className="text-xs font-bold tracking-tight">{brandTitle}</div>
          <div className="text-[10px]" style={{ color: headerSubColor }}>
            {headerNote}
          </div>
        </div>

        <div className={`${padClass} flex flex-col items-center text-center space-y-2`}>
          {ssidLabel && (
            <div className="text-[11px] font-mono text-slate-600">
              Network: <span className="font-semibold text-slate-900">{ssidLabel}</span>
            </div>
          )}

          <div className="w-full py-2 px-3 rounded border border-slate-200 bg-slate-50">
            <div className="text-[10px] text-slate-500">
              {isPinOnly ? 'Guest Access PIN' : 'Guest Login'}
            </div>
            <div
              className={`${codeSizeClass} font-mono font-bold tracking-wider truncate`}
              style={{ color: accent }}
            >
              {user.name}
            </div>
            {!isPinOnly && (
              <div className="text-xs font-mono text-slate-700 truncate">
                Password: {user.password}
              </div>
            )}
          </div>

          {template.showQr && <QrBadge value={loginUrl} size={template.qrSize} />}

          <div className="w-full flex items-center justify-between text-[10px] font-mono text-slate-600 pt-1">
            <span>
              {template.showProfile && user.profile}
              {template.showProfile && template.showValidity && ' · '}
              {template.showValidity && validityText}
              {template.showRateLimit && ` · ${speedText}`}
            </span>
            {template.showPrice && priceText && (
              <span className="font-bold text-slate-900">{priceText}</span>
            )}
          </div>
        </div>

        <div className="px-3.5 py-1.5 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-500">
          <span className="truncate">{footerNote}</span>
          {template.showSerial && <span className="font-mono shrink-0 ml-2">#{index + 1}</span>}
        </div>
      </div>
    );
  }

  // 7 & 8. Standard Card QR & Compact A4 Grid
  return (
    <div
      className={`voucher-card-print bg-white text-slate-900 overflow-hidden flex flex-col justify-between ${padClass} ${radiusClass}`}
      style={{ border: `${borderWidthCss} ${borderStyleCss} #CBD5E1` }}
    >
      <div>
        <div
          className="flex items-start justify-between gap-2 pb-2 border-b border-slate-200"
          style={
            template.headerStyle !== 'plain'
              ? {
                  backgroundColor: headerBg,
                  color: headerTextColor,
                  margin: '-10px -10px 0 -10px',
                  padding: '8px 10px',
                }
              : undefined
          }
        >
          <div className="flex items-center gap-2 min-w-0">
            {shouldStampLogo && (
              <img
                src={activeLogoUrl}
                alt={`${brandTitle} logo`}
                style={{ width: logoPx, height: logoPx }}
                className="object-contain rounded-xs shrink-0 bg-white/95 p-0.5"
              />
            )}
            <div className="min-w-0">
              <div className="text-xs font-bold truncate" style={{ color: headerTextColor }}>
                {brandTitle}
              </div>
              {template.showProfile && (
                <div className="text-[10px] truncate" style={{ color: headerSubColor }}>
                  {user.profile}
                </div>
              )}
            </div>
          </div>
          {template.showPrice && priceText && (
            <div
              className="text-xs font-mono font-bold whitespace-nowrap shrink-0"
              style={{ color: headerTextColor }}
            >
              {priceText}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 py-2.5">
          <div className="min-w-0 flex-1 space-y-1">
            <div>
              <div className="text-[10px] text-slate-500">
                {isPinOnly ? 'Voucher PIN' : 'Username'}
              </div>
              <div
                className={`font-mono font-bold tracking-wide truncate ${codeSizeClass}`}
                style={{ color: accent }}
              >
                {user.name}
              </div>
            </div>
            {!isPinOnly && (
              <div>
                <div className="text-[10px] text-slate-500">Password</div>
                <div className="text-xs font-mono font-semibold text-slate-800 truncate">
                  {user.password}
                </div>
              </div>
            )}
            <div className="text-[10px] font-mono text-slate-600 pt-0.5">
              {template.showValidity && validityText}
              {template.showValidity && template.showRateLimit && ' · '}
              {template.showRateLimit && speedText}
            </div>
          </div>

          {template.showQr && <QrBadge value={loginUrl} size={template.qrSize} />}
        </div>
      </div>

      <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-500">
        <span className="truncate">{footerNote}</span>
        {template.showSerial && <span className="font-mono shrink-0 ml-2">#{index + 1}</span>}
      </div>
    </div>
  );
}
