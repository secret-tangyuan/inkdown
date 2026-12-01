import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.inkmath.mobile',
  appName: 'InkMath',
  webDir: '../web/dist',
  android: {
    // 手写笔与手指同时存在时靠 pointerType 区分，无需额外开关
    backgroundColor: '#faf7f0',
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
