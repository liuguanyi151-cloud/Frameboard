# 第三方组件与测试素材

## FFmpeg / FFprobe

应用使用 FFmpeg 项目提供的程序，通过独立进程调用。随包版本为 `n8.1.2-52-g5a03dfa0f6-20260913`，来自 BtbN Windows x64 LGPL shared 构建。实际开启 `--enable-version3 --enable-shared`，未开启 `--enable-gpl` 或 `--enable-nonfree`，不包含 libx264/libx265。实际 FFmpeg 许可为 **LGPLv3**，不能将此构建误标为 LGPLv2.1。

- FFmpeg 官方：https://ffmpeg.org/
- 许可说明：https://ffmpeg.org/legal.html
- 构建来源：https://github.com/BtbN/FFmpeg-Builds
- 精确 FFmpeg 源码：https://github.com/FFmpeg/FFmpeg/tree/5a03dfa0f6
- 随附源码归档：`resources/sources/FFmpeg-5a03dfa0f6.tar.gz`；打包后位于 `resources/sources/`。
- 构建配方与补丁归档：`resources/sources/BtbN-build-recipes.tar.gz`，提交号见 BtbN-build-commit.txt。依赖下载位置和构建配置可在配方中查询。
- 二进制构建参数：FFmpeg-build.txt；校验值：MEDIA-SHA256.txt；许可证：licenses/FFmpeg-LGPLv3.txt。

本项目没有修改 FFmpeg 程序或其 DLL。重新分发时应连同许可、对应源码和第三方声明一起提供，并保留用户替换兼容媒体组件的能力。媒体组件位于独立 resources/media 目录。

## Electron、Chromium 与图片处理

Electron 的 MIT 许可和 Chromium 第三方许可在 licenses/ 中。React、Sharp、libvips 及其运行依赖的版本和许可列表见 DEPENDENCIES.md 与 licenses/。UI 使用 Windows 系统字体，不复制或分发 Windows 字体文件。

AI 拉片助手的 Markdown 显示使用 react-markdown 10.1.0 和 remark-gfm 4.0.1。组件及其依赖许可随包提供，见 `licenses/Assistant-Markdown.txt`。

精准镜头检测使用 TransNet V2 的 ONNX 模型和 ONNX Runtime 1.31.1。模型来源、校验值、许可证与第三方声明位于 `resources/shot-model/`，安装后位于应用的同名资源目录。

## 测试素材

自动生成的色卡、帧编号、VFR 和旋转测试视频由 scripts/fixtures.cjs 创建。

真实 4K 测试使用 **Big Buck Bunny**：© Blender Foundation | www.bigbuckbunny.org，Creative Commons Attribution 3.0。来源为 Blender 官方下载站的 `bbb_sunflower_2160p_30fps_normal.mp4.zip`，Sunflower 4K 版本。测试中截取约 30 秒起的 20 秒目标片段；按关键帧复制后实际时长以 FFprobe 为准。

来源：https://download.blender.org/demo/movies/BBB/  
许可：https://creativecommons.org/licenses/by/3.0/

测试素材不内置于应用安装包；截图中的相关画面保留此署名。
