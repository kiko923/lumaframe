# LumaFrame

LumaFrame 是使用 Electron、React 和 Vite 构建的 Windows 图像工作台。它通过兼容 OpenAI Images API 的服务批量生成或编辑图片。

## 安装和使用

1. 从 GitHub 仓库的 **Releases** 下载 Windows x64 安装程序并运行。
2. 打开 **连接设置**，填写 API 端点和 API Key，点击 **测试并保存**。默认端点为 `https://moonup.dev/v1`。应用会用这组信息请求模型列表，验证成功后才保存。
3. 选择 **文生图** 或 **图生图**。图生图可一次多选或分次添加 1–16 张参考图，每张小于 50 MB。拖动缩略图可调整顺序，按 Esc 可取消拖动。也可以用 Tab 选中缩略图后按方向键移动。点击缩略图右上角的 × 可移除该图，点击 **清空** 可重新选择。实际支持的数量、格式和大小取决于所连接的 API 服务。
4. 输入提示词，设置模型、尺寸、质量、格式、请求数、并发数和输出目录，然后点击 **开始生成**。快捷键为 **Ctrl+Enter**。

每次图生图请求都会按当前编号上传整组参考图。排序后请核对提示词里的编号，例如“保留图 1 的人物，换上图 2 的衣服，使用图 3 的背景”。

模型下拉包含四个内置 GPT Image 模型。点击 **获取模型** 会使用已保存的 API Key 查询 `/v1/models`，并按 ID 加入符合 GPT Image 命名规则的模型。选中 **自定义** 可以输入服务支持的其他模型 ID。

图片会在每个请求成功后立即保存，并出现在本批预览中。可点击 **停止队列** 跳过尚未发送的请求，正在运行的请求会继续完成。窗口状态栏显示请求进度、成功和失败数量以及平均耗时，具体错误记录在 **运行日志**。

在预览画布或 **生成历史** 点击 **复制图片**，即可到微信等应用粘贴。在画布聚焦时也可以按 **Ctrl+C**。生成历史支持日期范围筛选、预览、单条删除和批量删除，删除的图片会移到回收站。

窗口右上方会提示复制完成、批次结果和关键操作状态。

每次启动时，LumaFrame 会在后台读取 GitHub 最新正式发行版的 `version.json`。检测到更高版本时，窗口会显示版本号和更新内容。点击 **下载安装包**，浏览器会下载该版本的 Windows x64 安装程序。选择 **稍后再说** 后，下次启动时会重新检查。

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

1. 同步更新 `package.json`、`package-lock.json` 和根目录 `version.json` 中的三段数字版本号。
2. 在 `version.json` 的 `notes` 数组中填写更新日志，每条写成一个字符串。GitHub Release 展示完整列表，应用弹窗展示前 5 条，每条最多 160 个字符。
3. 提交并推送源码，从该提交创建并推送对应的版本标签，例如 `v1.3.0`。

GitHub Actions 会校验版本、运行测试、构建 Windows x64 安装程序，并将安装程序和 `version.json` 一起上传到 GitHub Release。客户端通过 `releases/latest/download/version.json` 检查已发布的版本。

在 **Actions → Windows release → Run workflow** 可以手动构建。完成后可在该次运行的 **Artifacts** 下载安装程序。
