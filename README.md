# LumaFrame

LumaFrame 是使用 Electron、React 和 Vite 构建的 Windows 图像工作台。它通过兼容 OpenAI Images API 的服务批量生成或编辑图片。

## 安装和使用

1. 从 GitHub 仓库的 **Releases** 下载 Windows x64 安装程序并运行。
2. 打开 **连接设置**，填写 API 端点和 API Key，点击 **测试并保存**。默认端点为 `https://moonup.dev/v1`。应用会用这组信息请求模型列表，验证成功后才保存。
3. 选择 **文生图** 或 **图生图**。图生图需要一张不超过 4 MB 的参考图。
4. 输入提示词，设置模型、尺寸、质量、格式、请求数、并发数和输出目录，然后点击 **开始生成**。快捷键为 **Ctrl+Enter**。

模型下拉包含四个内置 GPT Image 模型。点击 **获取模型** 会使用已保存的 API Key 查询 `/v1/models`，并按 ID 加入符合 GPT Image 命名规则的模型。选中 **自定义** 可以输入服务支持的其他模型 ID。

图片会在每个请求成功后立即保存，并出现在本批预览中。可点击 **停止队列** 跳过尚未发送的请求，正在运行的请求会继续完成。窗口状态栏显示请求进度、成功和失败数量以及平均耗时，具体错误记录在 **运行日志**。

在预览画布或 **生成历史** 点击 **复制图片**，即可到微信等应用粘贴。在画布聚焦时也可以按 **Ctrl+C**。生成历史支持日期范围筛选、预览、单条删除和批量删除，删除的图片会移到回收站。

安装程序会创建 `<安装目录>\output` 并将其用作默认输出目录。从源码启动时默认使用项目里的 `output`。在 **输出目录** 中输入路径或选择文件夹后，可点击 **保存参数** 记住该路径。点击 **恢复默认** 可切回 `output`。

从 1.0.0 升级时，安装程序会在 `%LOCALAPPDATA%\LumaFrame\Recovered` 备份旧安装目录根目录中的生成图片。生成历史从 1.1.0 开始记录。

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

## 发布 Windows 安装程序

更新并提交 `package.json` 和 `package-lock.json` 中的版本号。推送提交后，从该提交创建并推送对应的版本标签，例如 `v1.2.0`。GitHub Actions 会校验标签与版本号是否一致，运行测试，构建 Windows x64 安装程序并上传到对应的 GitHub Release。安装程序通过 Releases 分发。

在 **Actions → Windows release → Run workflow** 可以手动构建。完成后可在该次运行的 **Artifacts** 下载安装程序。
