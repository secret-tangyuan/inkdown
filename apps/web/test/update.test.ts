import { describe, expect, it } from 'vitest';
import { canInstallInPlace, formatSize, isNewer, pickDownload } from '../src/update';

describe('版本比较', () => {
  it('同版本不算新', () => {
    expect(isNewer('0.1.0-beta.1', '0.1.0-beta.1')).toBe(false);
  });

  it('补丁号大的更新', () => {
    expect(isNewer('0.1.1', '0.1.0')).toBe(true);
    expect(isNewer('0.1.0', '0.1.1')).toBe(false);
    expect(isNewer('0.2.0', '0.1.9')).toBe(true);
  });

  it('预发布号按数比_不是按字符串比', () => {
    // 按字符串比的话 beta.10 会排在 beta.2 前面
    expect(isNewer('0.1.0-beta.10', '0.1.0-beta.2')).toBe(true);
    expect(isNewer('0.1.0-beta.2', '0.1.0-beta.10')).toBe(false);
  });

  it('正式版比预发布版新', () => {
    expect(isNewer('0.1.0', '0.1.0-beta.1')).toBe(true);
    expect(isNewer('0.1.0-beta.1', '0.1.0')).toBe(false);
  });

  it('少写的小版本号当零', () => {
    expect(isNewer('0.2', '0.1.9')).toBe(true);
    expect(isNewer('0.1', '0.1.0')).toBe(false);
  });

  it('前面的 v 不影响', () => {
    expect(isNewer('v0.2.0', '0.1.0')).toBe(true);
  });

  it('看不懂的版本号不算新', () => {
    expect(isNewer('未知', '0.1.0')).toBe(false);
  });
});

describe('挑下载项', () => {
  const manifest = {
    version: '0.2.0',
    downloads: [
      { label: 'Windows 小包', url: 'https://x/win-small.exe' },
      { label: 'Windows 完整包', url: 'https://x/win-full.exe' },
      { label: 'Android 小包', url: 'https://x/apk-small.apk' },
    ],
  };

  it('按平台挑', () => {
    expect(pickDownload(manifest, 'windows')?.label).toBe('Windows 小包');
    expect(pickDownload(manifest, 'android')?.label).toBe('Android 小包');
  });

  it('挑不到就给第一个', () => {
    expect(pickDownload({ version: '0.2.0' }, 'windows')).toBeNull();
  });
});

describe('大小说法', () => {
  it('按人话说', () => {
    expect(formatSize(5898070)).toBe('6 MB');
    expect(formatSize(2048)).toBe('2 KB');
    expect(formatSize(500)).toBe('500 B');
  });
});

describe('能不能就地装', () => {
  it('Windows 上只装 exe 与 msi', () => {
    expect(canInstallInPlace({ label: '小包', url: 'https://x/win-small.exe' }, 'windows')).toBe(true);
    expect(canInstallInPlace({ label: '小包', url: 'https://x/win-small.msi' }, 'windows')).toBe(true);
    expect(canInstallInPlace({ label: '安卓', url: 'https://x/app.apk' }, 'windows')).toBe(false);
  });

  it('安卓上只装 apk', () => {
    expect(canInstallInPlace({ label: '安卓', url: 'https://x/app.apk' }, 'android')).toBe(true);
    expect(canInstallInPlace({ label: '小包', url: 'https://x/win-small.exe' }, 'android')).toBe(false);
  });

  it('地址后面带参数也认得出', () => {
    expect(canInstallInPlace({ label: '小包', url: 'https://x/win-small.msi?v=2' }, 'windows')).toBe(true);
  });

  it('浏览器里谁也装不了', () => {
    expect(canInstallInPlace({ label: '小包', url: 'https://x/win-small.exe' }, 'web')).toBe(false);
  });
});
