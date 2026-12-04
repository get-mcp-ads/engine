const BYTES = { '1.1': 520_000, '4.5': 560_000, '9.16': 630_000 };
const FORMATS = ['1.1', '4.5', '9.16'];
const FOLDERS = [
  ['LOOK LADIES', 4],
  ['LOOK MEN', 4],
  ['PACKSHOTS/GIFT IDEAS', 4],
  ['PACKSHOTS/MULTI-PRODUCT_FOOTWEAR/LADIES', 1],
  ['PACKSHOTS/MULTI-PRODUCT_FOOTWEAR/MEN', { '1_XMAS-FINAL.jpg': ['1.1'], '2_XMAS-FINAL.jpg': ['4.5', '9.16'] }],
  ['PACKSHOTS/MULTI-PRODUCT_LEATHER', 2],
  ['PACKSHOTS/PACKSHOT LOOK', 2],
];
export const DRIVE_LINK = 'https://drive.google.com/drive/folders/1GlAvpBlackFriday';
export const DRIVE_CONNECTION = '61000000-0000-4000-8000-0000000000d1';
export function drivePaths() {
  const out = [];
  for (const [folder, spec] of FOLDERS) {
    const names = typeof spec === 'number' ? Array.from({ length: spec }, (_, i) => `${i + 1}_XMAS-FINAL.jpg`) : Object.keys(spec);
    for (const format of FORMATS) for (const name of names) {
      const has = typeof spec === 'number' || spec[name].includes(format);
      if (has) out.push({ path: `${folder}/${format}`, name, format });
    }
  }
  return out;
}
export function driveInventory({ truncated = false, workspace = { id: 'w-demo', name: 'Demo' } } = {}) {
  const files = drivePaths().map((f, i) => ({
    name: f.name, path: f.path, mimeType: 'image/jpeg', byteLength: BYTES[f.format],
    source: { provider: 'google_drive', connectionId: DRIVE_CONNECTION, fileId: 'drive:' + i, version: '2026-11-17T09:00:00Z' },
  }));
  return {
    status: 'choose_files', workspace,
    request: { links: [DRIVE_LINK], kind: 'all' },
    inventory: [{ link: DRIVE_LINK, files: files.length, ...(truncated ? { truncated: true } : {}) }],
    files,
    nextAction: 'These folders hold subfolders. Match the brief to files by path and name, ask the person only when two files fit the same slot, then call import_launcher_media with the chosen source objects and a new requestId. Nothing was imported yet.',
  };
}
