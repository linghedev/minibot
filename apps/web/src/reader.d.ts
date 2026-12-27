/** 离线阅读器的打包产物仅在导出时加载，由 Vite 的 readerPlugin 提供。 */
declare module "virtual:minibot-doc-reader" {
  const reader: { script: string; style: string };
  /** 同一构建生成的可嵌入脚本和样式。 */
  export default reader;
}

/** Web Worker 在开发和生产构建里都使用同一个内嵌的 WebAssembly 制品。 */
declare module "quickjs-wasi/quickjs.wasm?inline&url" {
  const asset: string;
  /** 带媒体类型和 Base64 内容的 data URL。 */
  export default asset;
}
