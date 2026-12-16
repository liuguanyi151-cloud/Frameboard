# 镜序 Frameboard

在 Windows 上逐帧查看视频、挑选镜头，并把来自不同素材的画面编排为故事版。

**[下载最新版](https://github.com/liuguanyi151-cloud/Frameboard/releases/latest)** · [历史版本](https://github.com/liuguanyi151-cloud/Frameboard/releases) · [中文使用说明](docs/使用说明.md) · [第三方声明](docs/THIRD-PARTY.md)

## 安装与更新

在版本页的 Assets 中下载以 `-x64-setup.exe` 结尾的安装程序，支持 Windows 10 / 11 x64。更新前先保存项目并关闭镜序，再运行新版本安装程序。安装包未签名，可用 PowerShell 的 `Get-FileHash -Algorithm SHA256` 与同版本校验文件核对。

## 使用

1. 在「视频与抽帧」导入视频，双击素材或拖入预览区切换。
2. 拖动时间轴浏览，用左右方向键逐帧定位，按 S 截取当前帧。也可以按镜头切换、帧间隔或指定数量批量抽帧。
3. 在「故事版编辑」中排列候选帧，拖动替换或交换图片，添加备注和分组。
4. 在「导出」检查整页预览，选择 PNG 或 JPG，按页导出故事版。

视频抽帧、镜头检测和故事版导出在本机完成。AI 拉片助手可按需配置。发送问题或发起画面分析时，助手会将请求内容和所引用的图片发送给你选择的模型供应商。

## 开发与构建

环境：Windows x64，Node.js >=22.12，npm；本次开发使用 Node.js 26.3.0。执行：

```powershell
npm ci
powershell -ExecutionPolicy Bypass -File scripts/setup-media.ps1
node scripts/icon.cjs
npm run build
npm start
```

首次运行 `setup-media.ps1` 时，脚本从 [v1.0.41](https://github.com/liuguanyi151-cloud/Frameboard/releases/tag/v1.0.41) 下载固定版本的 `ffmpeg.zip` 并核验 SHA-256。已下载的文件可放入 `resources/ffmpeg.zip` 复用。Electron 二进制首次准备由 npm 包自动下载。

```powershell
npm run fixtures
node scripts/fixtures-long.cjs
npm test
node scripts/licenses.cjs
npm run pack
```

构建输出 NSIS 安装包及 portable EXE。首次构建需要网络下载 Electron、NSIS 和打包工具；最终用户运行不需要联网。重新打包应核对 `docs/FFmpeg-build.txt` 和 `docs/MEDIA-SHA256.txt`，第三方源码在 `resources/sources/`。安装包未做代码签名，不需要付费服务。

若已通过 `npm ci` 安装固定 Electron 运行时，可在 `npm run build` 后执行 `npx electron-builder --win nsis portable --config.electronDist=node_modules/electron/dist`，避免重复下载 Electron；NSIS 等构建工具仍需已有缓存或联网准备。

## 代码结构

- `src/`：三工作区界面、候选列表虚拟化、故事版实例编辑与撤销重做。
- `desktop/`：主进程与受控桥接；帧索引、媒体子进程、项目持久化；共享分页/几何及图片渲染。
- `tests/`：范围、VFR、精确像素、旋转、取消、文件冲突、分页与项目引用测试。
- `scripts/`：测试素材、第三方声明与固定媒体组件准备。
- `docs/`：中文操作说明、媒体组件校验值、第三方许可。

## 项目格式

版本 2 JSON 清单（兼容读取版本1） `.frameboard` + 同名 `.assets` 目录。每个项目可引用多个源视频；候选资产稳定 ID 由视频 ID 和实际帧序号组成。故事版实例分别保存备注、镜头组、衔接对和排列位置。资产路径在落盘时转换为限定在项目资产目录内的相对路径。

原视频内容 SHA256 用于重新定位验证。帧索引以真实 best-effort 时间戳与显示序号建立，逐帧与输出使用同一原始帧身份。精确提取优先从前方关键帧解码，并核对完整显示顺序的时间戳；无法匹配时回退顺序解码。浏览默认直接播放原视频；兼容操作仅复制原码流换封装，不降低画质，精确预览和正式原图资产分离。

源码归档附带有许可声明的 Big Buck Bunny 4K 测试片段，位于 `fixtures/中文 素材/Big Buck Bunny 4K 已移动.mp4`，其他测试素材通过上面的命令生成；测试片段不会进入安装包。性能复测使用 `node scripts/benchmark-1.0.1.cjs`。
