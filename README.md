# LumaFrame

LumaFrame 是使用 Electron、React 和 Vite 构建的 Windows 图像工作台。它通过 `moonup.dev` 的 Images API 批量生成或编辑图片。

## 安装和使用

1. 从 GitHub 仓库的 **Releases** 下载 Windows x64 安装程序并运行。
2. 打开 **连接设置**，保存图片服务的 API Key。旧版用户也可以选择 **导入旧版 INI** 并打开原来的 `config.ini`。
3. 选择 **文生图** 或 **图生图**。图生图需要一张不超过 4 MB 的参考图。
4. 输入提示词，设置模型、尺寸、质量、格式、请求数、并发数和输出目录，然后点击 **开始生成**。快捷键为 **Ctrl+Enter**。

模型下拉包含四个内置 GPT Image 模型。点击 **获取模型** 会使用已保存的 API Key 查询 `/v1/models`，并按 ID 加入符合 GPT Image 命名规则的模型。选中 **自定义** 可以输入服务支持的其他模型 ID。

图片会在每个请求成功后立即保存，并出现在本批预览中。可点击 **停止队列** 跳过尚未发送的请求，正在运行的请求会继续完成。窗口状态栏显示请求进度、成功和失败数量以及平均耗时，具体错误记录在 **运行日志**。

默认直接将图片保存到 `LumaFrame.exe` 所在的安装目录。从源码启动时默认保存到项目目录。可以在 **输出目录** 中输入路径或选择文件夹，点击 **保存参数** 后下次启动仍会使用该路径。点击 **使用安装目录** 恢复默认。

配置保存在 `%APPDATA%\LumaFrame\settings.json`，API Key 由 Windows 加密。

## 从源码运行

需要 Windows x64 和 Node.js 22.12 或更高版本。

```powershell
npm ci
npm test
npm run dev
```

在 Windows 构建安装程序：

```powershell
npm run dist:win
```

安装程序位于 `release/`。
