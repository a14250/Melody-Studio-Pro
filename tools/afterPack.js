'use strict';
/**
 * electron-builder afterPack 钩子（跨平台，无需 wine）：
 * 用纯 JS 的 resedit 给 Windows 主程序写入自定义图标与版本信息
 * （当在 Linux 上使用 `-c.win.signAndEditExecutable=false` 构建时，替代 rcedit 的工作）。
 */
const fs = require('fs');
const path = require('path');
const ResEdit = require('resedit');
const pkg = require('../package.json');

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const exeName = `${context.packager.appInfo.productFilename}.exe`;
  const exePath = path.join(context.appOutDir, exeName);
  if (!fs.existsSync(exePath)) { console.warn('[afterPack] exe not found:', exePath); return; }

  const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);

  // ---------- 图标 ----------
  try {
    const icoPath = path.join(__dirname, '..', 'build', 'icon.ico');
    const ico = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
    const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
    const gid = groups.length ? groups[0].id : 1;
    const glang = groups.length ? groups[0].lang : 1033;
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, gid, glang, ico.icons.map((i) => i.data));
    console.log(`[afterPack] icon replaced (group ${gid})`);
  } catch (e) { console.warn('[afterPack] icon patch failed:', e.message); }

  // ---------- 版本信息 ----------
  try {
    const [maj, min, pat] = String(pkg.version || '1.0.0').split('.').map((n) => parseInt(n, 10) || 0);
    const vis = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
    const vi = vis[0];
    if (vi) {
      const langs = vi.getAllLanguagesForStringValues();
      const lang = langs[0] || { lang: 1033, codepage: 1200 };
      vi.setFileVersion(maj, min, pat, 0, lang.lang);
      vi.setProductVersion(maj, min, pat, 0, lang.lang);
      vi.setStringValues(lang, {
        CompanyName: pkg.author || 'Melody Studio Team',
        FileDescription: pkg.productName + ' — 轻量本地音乐编辑器',
        FileVersion: `${pkg.version}.0`,
        InternalName: pkg.productName,
        LegalCopyright: `© 2026 ${pkg.author || 'Melody Studio Team'}. MIT License.`,
        OriginalFilename: exeName,
        ProductName: pkg.productName,
        ProductVersion: pkg.version
      });
      vi.outputToResourceEntries(res.entries);
      console.log('[afterPack] version info patched:', pkg.version);
    }
  } catch (e) { console.warn('[afterPack] version patch failed:', e.message); }

  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.log('[afterPack] written', exePath);
};