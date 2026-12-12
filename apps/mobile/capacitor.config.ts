import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.secret_tangyuan.inkdown',
  appName: '墨落笔',
  webDir: '../web/dist',
  android: {
    // 手写笔与手指同时存在时靠 pointerType 区分，无需额外开关
    backgroundColor: '#FAF7F0',
    // 页面本身走 https，本机推理服务走 http，不放开就发不出去请求
    allowMixedContent: true,
  },
  ios: {
    contentInset: 'always',
    backgroundColor: '#faf7f0',
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: true,
      backgroundColor: '#faf7f0',
    },
  },
};

export default config;
