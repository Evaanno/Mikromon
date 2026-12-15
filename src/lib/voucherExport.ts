import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import { formatCurrency } from './format';
import { sanitizeHexColor } from './voucherTemplates';
import type { CustomVoucherTemplate, HotspotProfile, HotspotUser } from '../types/mikrotik';

export interface VoucherRenderItem {
  user: HotspotUser;
  profile?: HotspotProfile;
  index: number;
}

export interface VoucherExportOptions {
  template: CustomVoucherTemplate;
  dnsName: string;
  currency: string;
  brandTitle: string;
  ssidLabel: string;
  headerNote: string;
  footerNote: string;
  logoDataUrl?: string;
  showLogo?: boolean;
  logoSize?: number;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = sanitizeHexColor(hex).replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawTruncatedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  align: CanvasTextAlign = 'left'
) {
  ctx.textAlign = align;
  let output = text;
  if (maxWidth > 0 && ctx.measureText(output).width > maxWidth) {
    while (output.length > 1 && ctx.measureText(`${output}…`).width > maxWidth) {
      output = output.slice(0, -1);
    }
    output = `${output}…`;
  }
  ctx.fillText(output, x, y);
}

async function loadQrCanvas(value: string, pxSize: number): Promise<HTMLCanvasElement> {
  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, value, {
    width: Math.max(96, pxSize),
    margin: 1,
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
  return qrCanvas;
}

async function loadOptionalLogoImage(dataUrl?: string): Promise<HTMLImageElement | null> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function drawLogoContain(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  withBadgeBg = false
) {
  const natW = img.naturalWidth || boxW;
  const natH = img.naturalHeight || boxH;
  const ratio = Math.min(boxW / natW, boxH / natH);
  const drawW = natW * ratio;
  const drawH = natH * ratio;
  const dx = boxX + (boxW - drawW) / 2;
  const dy = boxY + (boxH - drawH) / 2;

  if (withBadgeBg) {
    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    drawRoundedRectPath(ctx, boxX - 1, boxY - 1, boxW + 2, boxH + 2, 3);
    ctx.fill();
  }
  ctx.drawImage(img, dx, dy, drawW, drawH);
}

function getCardLogicalDimensions(template: CustomVoucherTemplate): { w: number; h: number } {
  if (template.layout === 'thermal-roll' || template.columns === 1) {
    return { w: 300, h: template.showQr ? 310 : 215 };
  }
  if (template.layout === 'ticket-stub' || template.columns === 2) {
    return { w: 410, h: 176 };
  }
  if (template.layout === 'compact-grid' || template.columns === 4) {
    return { w: 260, h: 158 };
  }
  if (template.layout === 'hospitality-pass') {
    return { w: 320, h: template.showQr ? 268 : 196 };
  }
  return { w: 340, h: 184 };
}

export async function renderVoucherCardToCanvas(
  item: VoucherRenderItem,
  opts: VoucherExportOptions,
  scale = 2
): Promise<HTMLCanvasElement> {
  const { template, dnsName, currency, brandTitle, ssidLabel, headerNote, footerNote } = opts;
  const { user, profile, index } = item;
  const { w, h } = getCardLogicalDimensions(template);

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.scale(scale, scale);
  ctx.textBaseline = 'top';

  const accent = sanitizeHexColor(template.accentColor);
  const radiusPx = template.radius === 'sharp' ? 0 : template.radius === 'subtle' ? 4 : 8;
  const pad = template.density === 'compact' ? 10 : template.density === 'spacious' ? 16 : 14;
  const isPinOnly = user.name === user.password;
  const validityText = user.limitUptime || profile?.validity || '1d';
  const speedText = profile?.rateLimit?.split(' ')[0] || 'Unlimited';
  const priceText = profile ? formatCurrency(profile.sellingPrice, currency) : '';
  const loginUrl = `http://${dnsName}/login?username=${encodeURIComponent(
    user.name
  )}&password=${encodeURIComponent(user.password)}`;

  const qrSize =
    template.layout === 'compact-grid'
      ? Math.min(54, template.qrSize)
      : template.layout === 'thermal-roll'
      ? Math.min(92, template.qrSize)
      : Math.min(76, template.qrSize);
  const activeLogoUrl =
    opts.logoDataUrl !== undefined ? opts.logoDataUrl : template.logoDataUrl || '';
  const shouldLogo =
    (opts.showLogo !== undefined ? opts.showLogo : template.showLogo !== false) &&
    Boolean(activeLogoUrl);
  const logoPx = Math.max(
    18,
    Math.min(34, opts.logoSize ?? template.logoSize ?? (template.density === 'compact' ? 20 : 24))
  );

  const [qrCanvas, logoImg] = await Promise.all([
    template.showQr ? loadQrCanvas(loginUrl, qrSize * scale) : Promise.resolve(null),
    shouldLogo ? loadOptionalLogoImage(activeLogoUrl) : Promise.resolve(null),
  ]);

  const codeFontSize = template.codeSize === 'lg' ? 18 : template.codeSize === 'sm' ? 14 : 16;

  // Base white card
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRectPath(ctx, 0.5, 0.5, w - 1, h - 1, radiusPx);
  ctx.fill();

  const headerBg =
    template.headerStyle === 'solid'
      ? accent
      : template.headerStyle === 'tinted'
      ? hexToRgba(accent, 0.09)
      : '#FFFFFF';
  const headerFg = template.headerStyle === 'solid' ? '#FFFFFF' : '#0F172A';
  const headerSubFg =
    template.headerStyle === 'solid' ? 'rgba(255,255,255,0.85)' : '#64748B';

  ctx.save();
  drawRoundedRectPath(ctx, 1, 1, w - 2, h - 2, Math.max(0, radiusPx - 1));
  ctx.clip();

  if (template.layout === 'thermal-roll') {
    const headerH = logoImg ? 70 : 48;
    if (template.headerStyle !== 'plain') {
      ctx.fillStyle = headerBg;
      ctx.fillRect(8, 8, w - 16, headerH);
    }
    let textTop = 14;
    if (logoImg) {
      drawLogoContain(ctx, logoImg, (w - logoPx) / 2, 12, logoPx, logoPx, template.headerStyle === 'solid');
      textTop = 14 + logoPx + 4;
    }
    ctx.fillStyle = headerFg;
    ctx.font = '700 14px "Plus Jakarta Sans", system-ui, sans-serif';
    drawTruncatedText(ctx, brandTitle, w / 2, textTop, w - 32, 'center');

    ctx.fillStyle = headerSubFg;
    ctx.font = '400 11px "Public Sans", system-ui, sans-serif';
    drawTruncatedText(ctx, headerNote, w / 2, textTop + 18, w - 32, 'center');

    const divY = headerH + 10;
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = '#CBD5E1';
    ctx.beginPath();
    ctx.moveTo(12, divY);
    ctx.lineTo(w - 12, divY);
    ctx.stroke();
    ctx.setLineDash([]);

    let cursorY = divY + 8;
    if (template.showProfile || template.showValidity) {
      const subLine = [
        template.showProfile ? user.profile : '',
        template.showValidity ? validityText : '',
      ]
        .filter(Boolean)
        .join(' · ');
      ctx.fillStyle = '#1E293B';
      ctx.font = '600 12px "Public Sans", system-ui, sans-serif';
      drawTruncatedText(ctx, subLine, w / 2, cursorY, w - 28, 'center');
      cursorY += 20;
    }

    const boxH = isPinOnly ? 48 : 64;
    ctx.fillStyle = '#F1F5F9';
    ctx.strokeStyle = '#CBD5E1';
    drawRoundedRectPath(ctx, 14, cursorY, w - 28, boxH, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#64748B';
    ctx.font = '500 10px "Public Sans", system-ui, sans-serif';
    drawTruncatedText(
      ctx,
      isPinOnly ? 'Voucher Code' : 'Username / Password',
      w / 2,
      cursorY + 7,
      w - 40,
      'center'
    );

    ctx.fillStyle = '#0F172A';
    ctx.font = `700 ${codeFontSize}px "JetBrains Mono", monospace`;
    drawTruncatedText(ctx, user.name, w / 2, cursorY + 22, w - 40, 'center');

    if (!isPinOnly) {
      ctx.fillStyle = '#334155';
      ctx.font = '500 12px "JetBrains Mono", monospace';
      drawTruncatedText(ctx, `Pass: ${user.password}`, w / 2, cursorY + 44, w - 40, 'center');
    }
    cursorY += boxH + 10;

    if (qrCanvas) {
      ctx.drawImage(qrCanvas, (w - qrSize) / 2, cursorY, qrSize, qrSize);
      ctx.strokeStyle = '#E2E8F0';
      ctx.strokeRect((w - qrSize) / 2, cursorY, qrSize, qrSize);
    }

    const footerTop = h - 42;
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = '#CBD5E1';
    ctx.beginPath();
    ctx.moveTo(12, footerTop);
    ctx.lineTo(w - 12, footerTop);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#334155';
    ctx.font = '500 11px "JetBrains Mono", monospace';
    if (template.showRateLimit) drawTruncatedText(ctx, speedText, 14, footerTop + 6, 150, 'left');
    if (template.showPrice && priceText) {
      ctx.font = '700 11px "JetBrains Mono", monospace';
      drawTruncatedText(ctx, priceText, w - 14, footerTop + 6, 120, 'right');
    }

    ctx.fillStyle = '#64748B';
    ctx.font = '400 10px "Public Sans", system-ui, sans-serif';
    drawTruncatedText(ctx, footerNote, 14, h - 20, w - 64, 'left');
    if (template.showSerial) {
      ctx.font = '500 10px "JetBrains Mono", monospace';
      drawTruncatedText(ctx, `#${index + 1}`, w - 14, h - 20, 44, 'right');
    }
  } else if (template.layout === 'ticket-stub') {
    const stubW = 112;
    const bodyW = w - stubW;

    // Stub background
    ctx.fillStyle = template.headerStyle === 'solid' ? accent : hexToRgba(accent, 0.08);
    ctx.fillRect(bodyW, 0, stubW, h);

    // Perforated divider
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = '#CBD5E1';
    ctx.beginPath();
    ctx.moveTo(bodyW, 4);
    ctx.lineTo(bodyW, h - 4);
    ctx.stroke();
    ctx.setLineDash([]);

    // Body header
    const titleStartX = logoImg ? pad + logoPx + 6 : pad;
    if (logoImg) {
      drawLogoContain(ctx, logoImg, pad, pad, logoPx, logoPx, false);
    }

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 13px "Plus Jakarta Sans", system-ui, sans-serif';
    drawTruncatedText(ctx, brandTitle, titleStartX, pad, bodyW - titleStartX - pad - 70, 'left');

    if (template.showProfile) {
      ctx.fillStyle = '#475569';
      ctx.font = '600 10px "Public Sans", system-ui, sans-serif';
      drawTruncatedText(ctx, user.profile, bodyW - pad, pad + 2, 80, 'right');
    }

    if (ssidLabel) {
      ctx.fillStyle = '#64748B';
      ctx.font = '400 10px "JetBrains Mono", monospace';
      drawTruncatedText(ctx, ssidLabel, titleStartX, pad + 17, bodyW - titleStartX - pad, 'left');
    }

    ctx.strokeStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(pad, pad + 32);
    ctx.lineTo(bodyW - pad, pad + 32);
    ctx.stroke();

    // Voucher PIN
    const pinY = pad + 44;
    ctx.fillStyle = '#64748B';
    ctx.font = '500 10px "Public Sans", system-ui, sans-serif';
    drawTruncatedText(
      ctx,
      isPinOnly ? 'Voucher PIN' : 'Username / Password',
      pad,
      pinY,
      bodyW - pad * 2,
      'left'
    );

    ctx.fillStyle = accent;
    ctx.font = `700 ${codeFontSize + 2}px "JetBrains Mono", monospace`;
    drawTruncatedText(ctx, user.name, pad, pinY + 16, bodyW - pad * 2, 'left');

    if (!isPinOnly) {
      ctx.fillStyle = '#1E293B';
      ctx.font = '600 12px "JetBrains Mono", monospace';
      drawTruncatedText(ctx, `Pass: ${user.password}`, pad, pinY + 40, bodyW - pad * 2, 'left');
    }

    // Body footer
    ctx.strokeStyle = '#F1F5F9';
    ctx.beginPath();
    ctx.moveTo(pad, h - 28);
    ctx.lineTo(bodyW - pad, h - 28);
    ctx.stroke();

    const meta = [
      template.showValidity ? validityText : '',
      template.showRateLimit ? speedText : '',
    ]
      .filter(Boolean)
      .join(' · ');
    ctx.fillStyle = '#475569';
    ctx.font = '500 10px "JetBrains Mono", monospace';
    drawTruncatedText(ctx, meta, pad, h - 20, bodyW - pad * 2 - 40, 'left');
    if (template.showSerial) {
      drawTruncatedText(ctx, `#${index + 1}`, bodyW - pad, h - 20, 36, 'right');
    }

    // Stub content
    const stubFg = template.headerStyle === 'solid' ? '#FFFFFF' : accent;
    const stubSub = template.headerStyle === 'solid' ? 'rgba(255,255,255,0.85)' : '#64748B';
    ctx.fillStyle = stubFg;
    ctx.font = '700 12px "JetBrains Mono", monospace';
    drawTruncatedText(
      ctx,
      template.showPrice && priceText ? priceText : 'WiFi Pass',
      bodyW + stubW / 2,
      pad,
      stubW - 12,
      'center'
    );

    if (qrCanvas) {
      const sQr = Math.min(76, qrSize);
      ctx.drawImage(qrCanvas, bodyW + (stubW - sQr) / 2, (h - sQr) / 2, sQr, sQr);
    }

    ctx.fillStyle = stubSub;
    ctx.font = '400 9px "Public Sans", system-ui, sans-serif';
    drawTruncatedText(ctx, footerNote, bodyW + stubW / 2, h - 20, stubW - 12, 'center');
  } else if (template.layout === 'hospitality-pass') {
    const hdrH = logoImg ? 64 : 44;
    ctx.fillStyle = headerBg;
    ctx.fillRect(0, 0, w, hdrH);
    ctx.strokeStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(0, hdrH);
    ctx.lineTo(w, hdrH);
    ctx.stroke();

    let hTop = 10;
    if (logoImg) {
      drawLogoContain(ctx, logoImg, (w - logoPx) / 2, 8, logoPx, logoPx, template.headerStyle === 'solid');
      hTop = 10 + logoPx + 3;
    }

    ctx.fillStyle = headerFg;
    ctx.font = '700 13px "Plus Jakarta Sans", system-ui, sans-serif';
    drawTruncatedText(ctx, brandTitle, w / 2, hTop, w - 24, 'center');
    ctx.fillStyle = headerSubFg;
    ctx.font = '400 10px "Public Sans", system-ui, sans-serif';
    drawTruncatedText(ctx, headerNote, w / 2, hTop + 16, w - 24, 'center');

    let cy = hdrH + 10;
    if (ssidLabel) {
      ctx.fillStyle = '#475569';
      ctx.font = '500 11px "JetBrains Mono", monospace';
      drawTruncatedText(ctx, `Network: ${ssidLabel}`, w / 2, cy, w - 24, 'center');
      cy += 18;
    }

    const boxH = isPinOnly ? 44 : 58;
    ctx.fillStyle = '#F8FAFC';
    ctx.strokeStyle = '#E2E8F0';
    drawRoundedRectPath(ctx, pad, cy, w - pad * 2, boxH, 5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#64748B';
    ctx.font = '500 10px "Public Sans", system-ui, sans-serif';
    drawTruncatedText(
      ctx,
      isPinOnly ? 'Guest Access PIN' : 'Guest Login',
      w / 2,
      cy + 6,
      w - pad * 2 - 12,
      'center'
    );
    ctx.fillStyle = accent;
    ctx.font = `700 ${codeFontSize}px "JetBrains Mono", monospace`;
    drawTruncatedText(ctx, user.name, w / 2, cy + 20, w - pad * 2 - 12, 'center');
    if (!isPinOnly) {
      ctx.fillStyle = '#334155';
      ctx.font = '500 11px "JetBrains Mono", monospace';
      drawTruncatedText(ctx, `Password: ${user.password}`, w / 2, cy + 40, w - pad * 2 - 12, 'center');
    }
    cy += boxH + 10;

    if (qrCanvas) {
      const q = Math.min(68, qrSize);
      ctx.drawImage(qrCanvas, (w - q) / 2, cy, q, q);
    }

    const metaY = h - 42;
    const leftMeta = [
      template.showProfile ? user.profile : '',
      template.showValidity ? validityText : '',
      template.showRateLimit ? speedText : '',
    ]
      .filter(Boolean)
      .join(' · ');
    ctx.fillStyle = '#475569';
    ctx.font = '500 10px "JetBrains Mono", monospace';
    drawTruncatedText(ctx, leftMeta, pad, metaY, w - pad * 2 - 60, 'left');
    if (template.showPrice && priceText) {
      ctx.fillStyle = '#0F172A';
      ctx.font = '700 11px "JetBrains Mono", monospace';
      drawTruncatedText(ctx, priceText, w - pad, metaY - 1, 64, 'right');
    }

    ctx.strokeStyle = '#F1F5F9';
    ctx.beginPath();
    ctx.moveTo(pad, h - 24);
    ctx.lineTo(w - pad, h - 24);
    ctx.stroke();

    ctx.fillStyle = '#64748B';
    ctx.font = '400 10px "Public Sans", system-ui, sans-serif';
    drawTruncatedText(ctx, footerNote, pad, h - 17, w - pad * 2 - 36, 'left');
    if (template.showSerial) {
      ctx.font = '500 10px "JetBrains Mono", monospace';
      drawTruncatedText(ctx, `#${index + 1}`, w - pad, h - 17, 36, 'right');
    }
  } else {
    // Card QR, Classic Box, Header Banner, Compact Grid, Minimal Mono
    const hasBannerHeader =
      template.layout === 'header-banner' ||
      template.layout === 'classic-box' ||
      template.headerStyle !== 'plain';
    const headerH = hasBannerHeader ? 42 : 36;

    if (hasBannerHeader) {
      ctx.fillStyle = headerBg;
      ctx.fillRect(0, 0, w, headerH);
    }
    ctx.strokeStyle = template.layout === 'minimal-mono' ? '#0F172A' : '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(0, headerH);
    ctx.lineTo(w, headerH);
    ctx.stroke();

    const hTitleX = logoImg ? pad + logoPx + 7 : pad;
    if (logoImg) {
      drawLogoContain(
        ctx,
        logoImg,
        pad,
        Math.max(4, (headerH - logoPx) / 2),
        logoPx,
        logoPx,
        template.headerStyle === 'solid'
      );
    }

    ctx.fillStyle = headerFg;
    ctx.font = '700 12px "Plus Jakarta Sans", system-ui, sans-serif';
    drawTruncatedText(ctx, brandTitle, hTitleX, 9, w - hTitleX - pad - 68, 'left');

    const subHeaderText =
      template.layout === 'header-banner'
        ? `${ssidLabel ? `${ssidLabel} · ` : ''}${template.showProfile ? user.profile : headerNote}`
        : template.showProfile
        ? user.profile
        : headerNote;
    ctx.fillStyle = headerSubFg;
    ctx.font = '400 10px "Public Sans", system-ui, sans-serif';
    drawTruncatedText(ctx, subHeaderText, hTitleX, 24, w - hTitleX - pad - 68, 'left');

    if (template.showPrice && priceText) {
      ctx.fillStyle = headerFg;
      ctx.font = '700 12px "JetBrains Mono", monospace';
      drawTruncatedText(ctx, priceText, w - pad, 13, 66, 'right');
    }

    // Body
    const bodyTop = headerH + 10;
    const qrAreaW = qrCanvas ? qrSize + 12 : 0;
    const textMaxW = w - pad * 2 - qrAreaW;

    if (template.layout === 'header-banner' || template.layout === 'classic-box') {
      const boxH = isPinOnly ? 44 : 58;
      ctx.fillStyle = template.layout === 'header-banner' ? hexToRgba(accent, 0.05) : '#F8FAFC';
      ctx.strokeStyle = template.layout === 'header-banner' ? hexToRgba(accent, 0.3) : '#CBD5E1';
      drawRoundedRectPath(ctx, pad, bodyTop, textMaxW, boxH, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#64748B';
      ctx.font = '500 9px "Public Sans", system-ui, sans-serif';
      drawTruncatedText(
        ctx,
        isPinOnly ? 'Voucher Code' : 'Username / Password',
        pad + 8,
        bodyTop + 6,
        textMaxW - 16,
        'left'
      );

      ctx.fillStyle = '#0F172A';
      ctx.font = `700 ${codeFontSize}px "JetBrains Mono", monospace`;
      drawTruncatedText(ctx, user.name, pad + 8, bodyTop + 19, textMaxW - 16, 'left');

      if (!isPinOnly) {
        ctx.fillStyle = '#334155';
        ctx.font = '600 11px "JetBrains Mono", monospace';
        drawTruncatedText(ctx, `Pass: ${user.password}`, pad + 8, bodyTop + 40, textMaxW - 16, 'left');
      }

      const metaLine = [
        template.showValidity ? validityText : '',
        template.showRateLimit ? speedText : '',
      ]
        .filter(Boolean)
        .join(' · ');
      ctx.fillStyle = '#475569';
      ctx.font = '500 10px "JetBrains Mono", monospace';
      drawTruncatedText(ctx, metaLine, pad, bodyTop + boxH + 8, textMaxW, 'left');
    } else {
      ctx.fillStyle = '#64748B';
      ctx.font = '500 10px "Public Sans", system-ui, sans-serif';
      drawTruncatedText(
        ctx,
        isPinOnly ? 'Voucher PIN' : 'Username',
        pad,
        bodyTop + 2,
        textMaxW,
        'left'
      );

      ctx.fillStyle = template.layout === 'minimal-mono' ? '#0F172A' : accent;
      ctx.font = `700 ${codeFontSize}px "JetBrains Mono", monospace`;
      drawTruncatedText(ctx, user.name, pad, bodyTop + 16, textMaxW, 'left');

      let nextY = bodyTop + 38;
      if (!isPinOnly) {
        ctx.fillStyle = '#64748B';
        ctx.font = '500 9px "Public Sans", system-ui, sans-serif';
        drawTruncatedText(ctx, 'Password', pad, nextY, textMaxW, 'left');
        ctx.fillStyle = '#1E293B';
        ctx.font = '600 12px "JetBrains Mono", monospace';
        drawTruncatedText(ctx, user.password, pad, nextY + 12, textMaxW, 'left');
        nextY += 29;
      }

      const metaLine = [
        template.showValidity ? validityText : '',
        template.showRateLimit ? speedText : '',
      ]
        .filter(Boolean)
        .join(' · ');
      ctx.fillStyle = '#475569';
      ctx.font = '500 10px "JetBrains Mono", monospace';
      drawTruncatedText(ctx, metaLine, pad, Math.max(nextY + 4, h - 46), textMaxW, 'left');
    }

    if (qrCanvas) {
      const qrX = w - pad - qrSize;
      const qrY = headerH + (h - 28 - headerH - qrSize) / 2;
      ctx.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);
      ctx.strokeStyle = '#E2E8F0';
      ctx.strokeRect(qrX, qrY, qrSize, qrSize);
    }

    // Footer bar
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, h - 26, w, 26);
    ctx.strokeStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(0, h - 26);
    ctx.lineTo(w, h - 26);
    ctx.stroke();

    ctx.fillStyle = '#64748B';
    ctx.font = '400 10px "Public Sans", system-ui, sans-serif';
    drawTruncatedText(ctx, footerNote, pad, h - 18, w - pad * 2 - 36, 'left');
    if (template.showSerial) {
      ctx.font = '500 10px "JetBrains Mono", monospace';
      drawTruncatedText(ctx, `#${index + 1}`, w - pad, h - 18, 36, 'right');
    }
  }

  ctx.restore();

  // Outer Border
  ctx.strokeStyle =
    template.layout === 'minimal-mono'
      ? '#0F172A'
      : template.layout === 'ticket-stub'
      ? accent
      : '#94A3B8';
  ctx.lineWidth = template.borderStyle === 'double' ? 2.5 : 1.2;
  if (template.borderStyle === 'dashed') ctx.setLineDash([6, 4]);
  else if (template.borderStyle === 'dotted') ctx.setLineDash([2, 3]);
  else ctx.setLineDash([]);

  drawRoundedRectPath(ctx, 1, 1, w - 2, h - 2, radiusPx);
  ctx.stroke();
  ctx.setLineDash([]);

  if (template.borderStyle === 'double') {
    ctx.lineWidth = 1;
    drawRoundedRectPath(ctx, 4.5, 4.5, w - 9, h - 9, Math.max(0, radiusPx - 2));
    ctx.stroke();
  }

  return canvas;
}

export async function renderVoucherPngBlob(
  items: VoucherRenderItem[],
  opts: VoucherExportOptions
): Promise<Blob> {
  if (items.length === 0) throw new Error('No vouchers selected to export');

  if (items.length === 1) {
    const card = await renderVoucherCardToCanvas(items[0], opts, 3);
    const pad = 24;
    const out = document.createElement('canvas');
    out.width = card.width + pad * 2;
    out.height = card.height + pad * 2;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(card, pad, pad);
    return new Promise((resolve, reject) =>
      out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG export failed'))), 'image/png')
    );
  }

  // Batch PNG sheet (cap at 48 vouchers so canvas height remains within GPU limits)
  const slice = items.slice(0, 48);
  const cols = opts.template.layout === 'thermal-roll' ? 1 : opts.template.columns;
  const scale = 2;
  const cards = await Promise.all(slice.map((item) => renderVoucherCardToCanvas(item, opts, scale)));
  const cardW = cards[0].width;
  const cardH = cards[0].height;
  const gap = 20;
  const margin = 32;
  const rows = Math.ceil(cards.length / cols);

  const out = document.createElement('canvas');
  out.width = margin * 2 + cols * cardW + (cols - 1) * gap;
  out.height = margin * 2 + rows * cardH + (rows - 1) * gap;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);

  cards.forEach((card, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = margin + col * (cardW + gap);
    const y = margin + row * (cardH + gap);
    ctx.drawImage(card, x, y);
  });

  return new Promise((resolve, reject) =>
    out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG export failed'))), 'image/png')
  );
}

export async function renderVoucherPdfBlob(
  items: VoucherRenderItem[],
  opts: VoucherExportOptions
): Promise<Blob> {
  if (items.length === 0) throw new Error('No vouchers selected to export');

  const isSingle = items.length === 1;
  const isThermal = opts.template.layout === 'thermal-roll' || opts.template.columns === 1;
  const cards = await Promise.all(items.map((item) => renderVoucherCardToCanvas(item, opts, 2.5)));
  const ratio = cards[0].height / cards[0].width;

  if (isSingle && !isThermal) {
    // Fit nicely onto a clean single-voucher card PDF (110mm wide)
    const cardMmW = 104;
    const cardMmH = cardMmW * ratio;
    const padMm = 6;
    const doc = new jsPDF({
      orientation: cardMmW > cardMmH ? 'landscape' : 'portrait',
      unit: 'mm',
      format: [cardMmW + padMm * 2, cardMmH + padMm * 2],
    });
    doc.addImage(cards[0].toDataURL('image/png'), 'PNG', padMm, padMm, cardMmW, cardMmH);
    return doc.output('blob');
  }

  if (isThermal) {
    // 80mm thermal roll layout
    const pageW = 80;
    const padMm = 4;
    const cardMmW = pageW - padMm * 2;
    const cardMmH = cardMmW * ratio;
    const gapMm = 4;
    const pageH = Math.max(95, cardMmH + padMm * 2);

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: [pageW, isSingle ? pageH : 297],
    });

    if (isSingle) {
      doc.addImage(cards[0].toDataURL('image/png'), 'PNG', padMm, padMm, cardMmW, cardMmH);
      return doc.output('blob');
    }

    let y = padMm;
    cards.forEach((c, idx) => {
      if (y + cardMmH > 293 && idx > 0) {
        doc.addPage([pageW, 297], 'portrait');
        y = padMm;
      }
      doc.addImage(c.toDataURL('image/png'), 'PNG', padMm, y, cardMmW, cardMmH);
      y += cardMmH + gapMm;
    });
    return doc.output('blob');
  }

  // Standard Multi-Column A4 Sheet (210mm x 297mm)
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const pageH = 297;
  const marginMm = 10;
  const gapMm = 4;
  const cols = opts.template.columns;
  const cardMmW = (pageW - marginMm * 2 - gapMm * (cols - 1)) / cols;
  const cardMmH = cardMmW * ratio;
  const rowsPerPage = Math.max(1, Math.floor((pageH - marginMm * 2 + gapMm) / (cardMmH + gapMm)));
  const perPage = cols * rowsPerPage;

  cards.forEach((c, idx) => {
    if (idx > 0 && idx % perPage === 0) {
      doc.addPage('a4', 'portrait');
    }
    const pageIdx = idx % perPage;
    const col = pageIdx % cols;
    const row = Math.floor(pageIdx / cols);
    const x = marginMm + col * (cardMmW + gapMm);
    const y = marginMm + row * (cardMmH + gapMm);
    doc.addImage(c.toDataURL('image/png'), 'PNG', x, y, cardMmW, cardMmH);
  });

  return doc.output('blob');
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function shareVoucherFile(
  blob: Blob,
  filename: string,
  title: string,
  text?: string
): Promise<'shared' | 'fallback-downloaded' | 'cancelled'> {
  const file = new File([blob], filename, { type: blob.type });
  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean;
    share?: (data: ShareData) => Promise<void>;
  };

  if (typeof nav.share === 'function') {
    const canShareFiles =
      typeof nav.canShare === 'function' ? nav.canShare({ files: [file] }) : false;
    try {
      if (canShareFiles) {
        await nav.share(text ? { files: [file], title, text } : { files: [file], title });
        return 'shared';
      }
      await nav.share(text ? { title, text } : { title });
      triggerBlobDownload(blob, filename);
      return 'fallback-downloaded';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
    }
  }

  triggerBlobDownload(blob, filename);
  return 'fallback-downloaded';
}
