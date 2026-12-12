// 旧版 WebView 上缺的 DOM API。
//
// 安卓那边跑的是系统 WebView：没有 Play 服务的机器（国内不少）
// WebView 会停在旧版 —— Android 11 自带的是 Chromium 83。
// 少了这些 API，应用直接报错停在启动页，连纸面都出不来。
//
// 只补「有就用、没有就补」的，不做整套 polyfill：
// 补到能在最老的 WebView 上跑起来为止。
//
// 打包目标（apps/web/vite.config.ts 的 build.target）也压到 es2020，
// 语法层面的新东西由打包器降级。

if (typeof Element !== 'undefined' && !Element.prototype.replaceChildren) {
  // replaceChildren 是 Chrome 86 才有的
  Element.prototype.replaceChildren = function (
    this: Element,
    ...nodes: (Node | string)[]
  ): void {
    this.textContent = '';
    this.append(...nodes);
  };
}
