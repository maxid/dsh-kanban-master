# 贡献与开发

从仓库根目录运行以下命令。插件和站点分别安装依赖。完整浏览器测试需要本机 Chrome。

```bash
npm ci
npm run check
npm ci --prefix site
npm run docs:check
```

## 按改动类型验证

- **看板**：`client.js` 是插件界面入口，交互用例在 `tests/ui-browser.test.mjs`。检查窄屏、深色主题和键盘操作。
- **任务行为**：为 `src/` 的变更补充回归用例，保留所有者检查、版本冲突处理和人工验收限制。
- **站点**：用 `npm run docs:dev` 预览，保持中英文路径一致。`npm run audit:site` 检查构建后的页面。若界面变化，运行 `npm run assets:site` 更新示例截图。

复现问题请使用独立工作区和合成数据，不要附带个人账本或原始会话。
