import { describe, expect, it } from 'vitest';
import { formatSize, isNewer, pickDownload } from '../src/update';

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
