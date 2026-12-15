import type { CustomVoucherTemplate } from '../types/mikrotik';

const STORAGE_KEY = 'mikromon_custom_voucher_templates_v1';
const GALLERY_STORAGE_KEY = 'mikromon_voucher_templates_gallery_v2';

export const TEMPLATE_COLOR_SWATCHES = [
  { name: 'Royal Blue', hex: '#1D4ED8' },
  { name: 'Obsidian Slate', hex: '#0F172A' },
  { name: 'Emerald Green', hex: '#047857' },
  { name: 'Amber Gold', hex: '#B45309' },
  { name: 'Crimson Red', hex: '#BE123C' },
  { name: 'Indigo', hex: '#4338CA' },
  { name: 'Deep Teal', hex: '#0E7490' },
];

export function sanitizeHexColor(input: string | undefined): string {
  if (typeof input === 'string' && /^#[0-9A-Fa-f]{6}$/.test(input.trim())) {
    return input.trim();
  }
  return '#1D4ED8';
}

export const BUILTIN_VOUCHER_TEMPLATES: CustomVoucherTemplate[] = [
  {
    id: 'builtin-qr',
    name: 'QR Voucher',
    description: 'Balanced 3-column sheet with right QR login badge',
    isBuiltin: true,
    layout: 'card-qr',
    columns: 3,
    accentColor: '#1D4ED8',
    headerStyle: 'plain',
    borderStyle: 'solid',
    radius: 'rounded',
    density: 'normal',
    qrSize: 72,
    codeSize: 'md',
    ssidLabel: '',
    brandTitle: '',
    headerNote: 'Connect to WiFi & scan or enter PIN',
    footerNote: '',
    showQr: true,
    showPrice: true,
    showRateLimit: true,
    showValidity: true,
    showProfile: true,
    showSerial: true,
  },
  {
    id: 'builtin-classic',
    name: 'Classic Mikhmon',
    description: 'Top header band, framed PIN box, and batch serial',
    isBuiltin: true,
    layout: 'classic-box',
    columns: 3,
    accentColor: '#0F172A',
    headerStyle: 'tinted',
    borderStyle: 'solid',
    radius: 'subtle',
    density: 'normal',
    qrSize: 64,
    codeSize: 'md',
    ssidLabel: '',
    brandTitle: '',
    headerNote: 'Open browser to login portal',
    footerNote: '',
    showQr: true,
    showPrice: true,
    showRateLimit: true,
    showValidity: true,
    showProfile: true,
    showSerial: true,
  },
  {
    id: 'builtin-banner',
    name: 'Accent Banner',
    description: 'High-contrast solid header bar with bold rate & price strip',
    isBuiltin: true,
    layout: 'header-banner',
    columns: 3,
    accentColor: '#1D4ED8',
    headerStyle: 'solid',
    borderStyle: 'solid',
    radius: 'rounded',
    density: 'normal',
    qrSize: 70,
    codeSize: 'lg',
    ssidLabel: 'WiFi Hotspot',
    brandTitle: '',
    headerNote: 'Scan QR for instant 1-tap login',
    footerNote: '',
    showQr: true,
    showPrice: true,
    showRateLimit: true,
    showValidity: true,
    showProfile: true,
    showSerial: true,
  },
  {
    id: 'builtin-ticket',
    name: 'Perforated Ticket',
    description: '2-column horizontal tear-off stub with dashed cut line',
    isBuiltin: true,
    layout: 'ticket-stub',
    columns: 2,
    accentColor: '#047857',
    headerStyle: 'tinted',
    borderStyle: 'dashed',
    radius: 'subtle',
    density: 'normal',
    qrSize: 76,
    codeSize: 'lg',
    ssidLabel: 'Guest WiFi',
    brandTitle: '',
    headerNote: 'Enter code at captive portal',
    footerNote: '',
    showQr: true,
    showPrice: true,
    showRateLimit: true,
    showValidity: true,
    showProfile: true,
    showSerial: true,
  },
  {
    id: 'builtin-compact',
    name: 'Compact A4 (4-Col)',
    description: 'High-density 4-column A4 cut sheet for bulk vouchers',
    isBuiltin: true,
    layout: 'compact-grid',
    columns: 4,
    accentColor: '#4338CA',
    headerStyle: 'plain',
    borderStyle: 'dashed',
    radius: 'subtle',
    density: 'compact',
    qrSize: 54,
    codeSize: 'sm',
    ssidLabel: '',
    brandTitle: '',
    headerNote: 'WiFi Access Voucher',
    footerNote: '',
    showQr: true,
    showPrice: true,
    showRateLimit: true,
    showValidity: true,
    showProfile: true,
    showSerial: true,
  },
  {
    id: 'builtin-thermal',
    name: 'Thermal 58/80mm',
    description: 'Single-column POS receipt roll with dashed tear edges',
    isBuiltin: true,
    layout: 'thermal-roll',
    columns: 1,
    accentColor: '#0F172A',
    headerStyle: 'plain',
    borderStyle: 'dashed',
    radius: 'sharp',
    density: 'normal',
    qrSize: 92,
    codeSize: 'lg',
    ssidLabel: '',
    brandTitle: '',
    headerNote: 'Connect to WiFi & scan QR',
    footerNote: '',
    showQr: true,
    showPrice: true,
    showRateLimit: true,
    showValidity: true,
    showProfile: true,
    showSerial: true,
  },
  {
    id: 'builtin-minimal',
    name: 'Ink-Saver Mono',
    description: 'Crisp black & white typography optimized for laser print',
    isBuiltin: true,
    layout: 'minimal-mono',
    columns: 3,
    accentColor: '#0F172A',
    headerStyle: 'plain',
    borderStyle: 'double',
    radius: 'sharp',
    density: 'normal',
    qrSize: 64,
    codeSize: 'lg',
    ssidLabel: '',
    brandTitle: '',
    headerNote: 'Internet Voucher',
    footerNote: '',
    showQr: false,
    showPrice: true,
    showRateLimit: true,
    showValidity: true,
    showProfile: true,
    showSerial: true,
  },
  {
    id: 'builtin-hospitality',
    name: 'Cafe & Hotel Pass',
    description: 'Centered guest welcome pass with WiFi SSID & speed badge',
    isBuiltin: true,
    layout: 'hospitality-pass',
    columns: 3,
    accentColor: '#B45309',
    headerStyle: 'tinted',
    borderStyle: 'solid',
    radius: 'rounded',
    density: 'spacious',
    qrSize: 74,
    codeSize: 'md',
    ssidLabel: 'Guest-WiFi-5G',
    brandTitle: '',
    headerNote: 'Welcome! Enjoy high-speed WiFi',
    footerNote: '',
    showQr: true,
    showPrice: true,
    showRateLimit: true,
    showValidity: true,
    showProfile: true,
    showSerial: true,
  },
];

export function createEmptyCustomTemplate(
  base?: Partial<CustomVoucherTemplate>
): CustomVoucherTemplate {
  return {
    id: `custom-${Date.now().toString(36)}`,
    name: base?.name ? `${base.name} Copy` : 'Custom Design',
    description: base?.description || 'Custom designed hotspot voucher template',
    isBuiltin: false,
    layout: base?.layout || 'header-banner',
    columns: base?.columns || 3,
    accentColor: sanitizeHexColor(base?.accentColor),
    headerStyle: base?.headerStyle || 'solid',
    borderStyle: base?.borderStyle || 'dashed',
    radius: base?.radius || 'rounded',
    density: base?.density || 'normal',
    qrSize: base?.qrSize || 72,
    codeSize: base?.codeSize || 'md',
    ssidLabel: base?.ssidLabel ?? 'Hotspot-WiFi',
    brandTitle: base?.brandTitle ?? '',
    headerNote: base?.headerNote ?? 'Connect to WiFi & scan QR or enter PIN',
    footerNote: base?.footerNote ?? '',
    logoDataUrl: base?.logoDataUrl ?? '',
    showLogo: base?.showLogo ?? true,
    logoSize: base?.logoSize ?? 26,
    showQr: base?.showQr ?? true,
    showPrice: base?.showPrice ?? true,
    showRateLimit: base?.showRateLimit ?? true,
    showValidity: base?.showValidity ?? true,
    showProfile: base?.showProfile ?? true,
    showSerial: base?.showSerial ?? true,
  };
}

export function loadCustomVoucherTemplates(): CustomVoucherTemplate[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t) => t && typeof t === 'object' && typeof t.id === 'string' && typeof t.name === 'string')
      .map((t) => ({
        ...createEmptyCustomTemplate(),
        ...t,
        isBuiltin: false,
        accentColor: sanitizeHexColor(t.accentColor),
      }));
  } catch {
    return [];
  }
}

export function saveCustomVoucherTemplates(templates: CustomVoucherTemplate[]): void {
  try {
    const clean = templates.map((t) => ({ ...t, isBuiltin: false }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
}

export function loadVoucherTemplatesGallery(): CustomVoucherTemplate[] {
  try {
    const raw = localStorage.getItem(GALLERY_STORAGE_KEY);
    if (raw === null) {
      return [...BUILTIN_VOUCHER_TEMPLATES, ...loadCustomVoucherTemplates()];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [...BUILTIN_VOUCHER_TEMPLATES, ...loadCustomVoucherTemplates()];
    }
    return parsed
      .filter((t) => t && typeof t === 'object' && typeof t.id === 'string' && typeof t.name === 'string')
      .map((t) => ({
        ...createEmptyCustomTemplate(),
        ...t,
        isBuiltin: Boolean(t.isBuiltin),
        accentColor: sanitizeHexColor(t.accentColor),
      }));
  } catch {
    return [...BUILTIN_VOUCHER_TEMPLATES, ...loadCustomVoucherTemplates()];
  }
}

export function saveVoucherTemplatesGallery(templates: CustomVoucherTemplate[]): void {
  try {
    localStorage.setItem(GALLERY_STORAGE_KEY, JSON.stringify(templates));
    const customOnly = templates.filter((t) => !t.isBuiltin);
    saveCustomVoucherTemplates(customOnly);
  } catch {
    // ignore storage quota errors
  }
}

export function resetVoucherTemplatesGallery(): CustomVoucherTemplate[] {
  const current = loadVoucherTemplatesGallery();
  const builtinIds = new Set(BUILTIN_VOUCHER_TEMPLATES.map((b) => b.id));
  const customOnes = current.filter((t) => !builtinIds.has(t.id) && !t.isBuiltin);
  const restored = [...BUILTIN_VOUCHER_TEMPLATES, ...customOnes];
  saveVoucherTemplatesGallery(restored);
  return restored;
}

export function loadRouterLogo(sessionId: string): string {
  try {
    return localStorage.getItem(`mikromon_isp_logo_${sessionId}`) || '';
  } catch {
    return '';
  }
}

export function saveRouterLogo(sessionId: string, dataUrl: string): void {
  try {
    const key = `mikromon_isp_logo_${sessionId}`;
    if (dataUrl) localStorage.setItem(key, dataUrl);
    else localStorage.removeItem(key);
  } catch {
    // ignore storage quota errors
  }
}

export function processLogoFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Please choose a PNG, JPG, WebP, GIF, or SVG image file.'));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      reject(new Error('Logo image must be 5 MB or smaller.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const rawUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawUrl) {
        reject(new Error('Empty image file.'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid or unsupported image format.'));
      img.onload = () => {
        const maxDim = 192;
        const srcW = img.naturalWidth || maxDim;
        const srcH = img.naturalHeight || maxDim;
        const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
        const targetW = Math.max(1, Math.round(srcW * scale));
        const targetH = Math.max(1, Math.round(srcH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);
        try {
          resolve(canvas.toDataURL('image/png'));
        } catch {
          reject(new Error('Unable to encode logo image.'));
        }
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}
