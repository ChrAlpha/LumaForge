<div align="right"><strong><a href="./README.md">🇬🇧English</a></strong> | <strong>🇨🇳中文</strong></div>

# LumaForge

<p align="center">
  <img src="./public/favicon.png" width="88" height="88" alt="LumaForge" />
</p>

<p align="center">
  <strong>摄影风格的参考实现与编译器。</strong>
</p>

<p align="center">
  连同色彩契约保存一个风格，在浏览器中把它套用到相机 RAW 上并导出全分辨率
  JPEG，把它编译给 LUMIX 相机或 Camera Raw 并测量还原度，再用它验证文件。
</p>

<p align="center">
  <a href="https://luma.ichr.me/raw"><strong>打开 RAW 实验室</strong></a>
  ·
  <a href="https://luma.ichr.me">产品页面</a>
  ·
  <a href="./docs/README_zh.md">帮助</a>
  ·
  <a href="#本地开发">本地运行</a>
  ·
  <a href="#架构">架构</a>
</p>

<p align="center">
  <a href="https://github.com/chralpha/lumaforge/actions/workflows/build.yml">
    <img alt="Build" src="https://github.com/chralpha/lumaforge/actions/workflows/build.yml/badge.svg" />
  </a>
  <a href="./LICENSE">
    <img alt="License: GPL-3.0" src="https://img.shields.io/badge/license-GPL--3.0-blue.svg" />
  </a>
  <img alt="pnpm" src="https://img.shields.io/badge/package%20manager-pnpm-F69220.svg" />
  <img alt="Browser-local" src="https://img.shields.io/badge/processing-browser--local-2f6fed.svg" />
</p>

## 承诺

许多摄影师已经有了自己喜爱的风格：相机风格、胶片配方、电影质感，或是
精心收藏的 `.cube` 文件。一个风格只有连同色彩契约才可信：它期望什么样的
图像，又产生什么样的图像。LumaForge 把契约一次确定下来，给风格一个标识，
之后在每个地方都使用同一个风格，你不必事先把色域、对数曲线、信号范围和
输出变换研究透彻。

无论在浏览器中还是命令行里，LumaForge 都对风格做四件事：

```text
导入风格 -> 套用到 RAW -> 编译给相机或 Camera Raw -> 用它验证文件
```

在浏览器中，RAW 实验室是风格与照片相遇的地方：

```text
单张 RAW 文件 -> 预览 -> 风格 -> 对比 -> JPEG 导出
```

源图像留在你的设备上，应用将风格所需的色彩细节转化为引导式契约选择，
你只需专注于出片。

## 用起来很简单

| 用户想要什么                   | LumaForge 如何帮助                                                                                       |
| ------------------------------ | -------------------------------------------------------------------------------------------------------- |
| 在 RAW 照片上尝试喜欢的风格。  | 添加 `.cube` LUT、Camera Raw 配置文件或配方，或试用目录条目；用直观的标签选择 LUT 的输入和输出配置文件。 |
| 快速看到图像。                 | 依次提供嵌入式预览、快速预览和受控高品质预览。                                                           |
| 留住信任的风格。               | 把每个风格连同契约和原始文件保存在浏览器的风格库中。                                                     |
| 保护照片隐私。                 | 在浏览器本地处理所选文件。                                                                               |
| 无需繁琐设置即可完成一张照片。 | 无需账户、上传、原生助手和许可证管理。                                                                   |
| 自信地导出。                   | 当源文件和契约受支持时，通过 Worker 路径重建全分辨率 JPEG。                                              |
| 把风格带到相机上。             | 编译出 LUMIX `.CUBE` 或 Camera Raw 配置文件，并在取用文件之前看到它与风格相差多少。                      |

专业工具如 Lightroom、Capture One 和 DaVinci Resolve 在需要完整编辑控制、
目录管理、节点图或专业级调色自由度时仍然是出色的选择。LumaForge
选择了一条更小巧、更友好的路线——当你只想用自己喜欢的风格将一张 RAW
文件变成一张完成的 JPEG，并把这个风格带到相机或 Camera Raw 上时。

## 能做什么

- 从常见相机格式（如 ARW、NEF、RAF、RW2、ORF、DNG、CR2、CR3、PEF、SRW、
  IIQ、3FR、FFF 及相关 RAW 扩展名）本地加载单张 RAW 文件。
- 通过嵌入式预览、快速预览和受控高品质预览逐步看到图像。
- 打开 RAW 之前就能看到当前风格：实验室会显示随附的参考场景（一张真实照片）
  未套用和套用风格的样子。
- 对比原始和处理后的输出：WebGPU 预览下为分屏对比，较慢的 CPU 预览下为
  原图切换。在手机上，对比镜头位于照片上，长按可临时查看原图。
- 添加风格：带输入和输出契约的 `.cube` LUT（包括 LUMIX Photo Style cube）、
  Camera Raw `.xmp` 配置文件或 LumaForge `.json` 配方。契约已知的文件在添加时
  即存入浏览器的风格库。仍需契约的文件、在线目录中的条目（LumaForge 目录，或你
  通过 URL 添加的其他目录），以及你尝试的任何契约，都只是试看，在你选择“保存”
  之前不会存入任何内容。已保存的风格可导出为原样的源文件加一个契约文件，`lmfg`
  能把它们读回同一个风格。
- 编写配方：从照片上取色，并以明度、彩度和色相设定每个颜色要变成的样子。
  靠近每个取色点的颜色会随之变化。
- 用一组有限的控制项微调：曝光、对比度、高光、阴影、白色和黑色；色温和色调；
  饱和度和自然饱和度；八个 HSL 色带；以及风格强度。它们不会把应用变成完整的
  显影驾驶舱，导出会完整复现其中每一项。
- 用 Transform 校正和重新构图：自动校正（upright）模式，以及手动的垂直和
  水平透视、旋转、宽高比、缩放和偏移，并默认开启约束裁切。全分辨率导出会
  重现已提交的构图，无法规划的几何变换会拒绝导出。
- 处理各种配置文件系列，如 ARRI LogC、RED Log3G10、Sony S-Log、Panasonic
  V-Log、Fujifilm F-Log、Canon Log、Nikon N-Log、ACES、Rec.2100 HLG 与 PQ
  输入和输出，以及显示 sRGB。输出 HLG 或 PQ 的 LUT，其 SDR 画面把高光平滑
  压到 SDR 白以内（ITU-R BT.2390）。
- 通过受控 Worker 路径导出全分辨率 JPEG（质量 0.92），浏览器支持时提供
  下载、分享和剪贴板操作。如果同一文件上一次导出被中断，你下一次发起的
  导出会使用更稳妥的设置；应用不会自行续传或自动导出。
- 风格未使用 LUT、使用输出相机 Log 的创意 LUT，或使用输出 HLG / PQ 的 LUT
  时，可为全分辨率 JPEG 附加 HDR 增益图。所有查看器都能读取同一张 SDR JPEG。
  支持 ISO 21496-1 增益图的查看器可在 HDR 屏幕上显示标称峰值为 1000 尼特的
  HDR 画面。使用 WebGPU 浏览器和 HDR 屏幕时，预览也可显示 HDR 画面。在任何
  屏幕上，预览都可显示高于 SDR 白的部分，或将 HDR 画面压暗到 SDR 范围。
- 按你设定的强度，把已保存的风格编译给 LUMIX 相机（`.CUBE`）或 Camera Raw
  （`.xmp`，表格网格上限为 32³ 或 64³）；调整中的编辑不会进入文件。取用文件之前，结果会
  显示判定（精确、接近、近似或拒绝），以及与风格参考渲染相比的 ΔE00 p50 和
  p95。近似的文件需要你先确认，被拒绝的编译不会生成文件。
- 把 LUMIX 文件带到相机上：它使用最多八个字符的存储卡文件名。在浏览器能写入
  你选择的文件夹时（桌面端 Chromium 系浏览器），“写入存储卡…”会把它放到存储卡
  根目录，且不会替换那里的任何文件。对于 Camera Raw 配置文件，实验室会给出
  Camera Raw 读取配置文件的文件夹。
- 用已保存的风格验证 LUMIX 或 Camera Raw 文件：对照文件取得时的报告给出一致、
  临界或不一致，或者重新测量。

## LUT 契约

色彩路径在最终 JPEG 输出之前保持场景参考（scene-referred）：

```text
RAW 文件
-> @lumaforge/luma-raw-runtime
-> 元数据、嵌入式预览、快速/HQ 解码、导出能力信息
-> Linear ProPhoto 场景参考工作图像
-> 白平衡、影调、饱和度和 HSL 调整
-> 风格的输入色域和传递/对数编码
-> 风格的表格（.cube LUT、Camera Raw 配置文件或烘焙后的配方），按所选强度应用
-> 风格声明的输出变换
-> Rec.709/sRGB JPEG 输出
```

导出时，已提交的 Transform 会先以全分辨率重采样，然后才进入这条色彩路径。

开启 HDR 增益图时，导出还会把风格产生的场景渲染成 BT.2100 风格的 HDR 画面
（BT.2020 原色，参考白 203 尼特，标称峰值 1000 尼特），并把它与 SDR JPEG 的
比值存为 ISO 21496-1 增益图。SDR JPEG 保持普通导出写出的字节，只在其周围
加入增益图及其元数据。不使用 LUT 时，这个场景就是调整后的场景。输出为相机
Log 的创意 LUT 把场景光映射为场景光，因此它的输出解码后按所选强度混合，就是
这个场景。输出 HLG 或 PQ 的 LUT 本身就是 HDR 画面：按 BT.2100 参考显示器显示
并以同样方式混合后即为 HDR 画面，SDR JPEG 则是把它的高光平滑压到 SDR 白以内
的结果。全分辨率 HDR 导出需要上述 HDR 画面之一。对于 SDR 显示输出（包括
Camera Raw 配置文件和配方），或其他角色的 Log 输出，仍可导出普通 SDR JPEG。

LUT 契约是一小段结构，让 LumaForge 能够将创意风格应用于 RAW
文件，而无需用户手动构建色彩管线。当 LUT 本身携带有用元数据时，
LumaForge 可以直接使用。当需要更多信息时，应用会通过可搜索的
契约浏览器询问 LUT 的输入和输出配置文件。Camera Raw 配置文件和配方自带
固定的契约，因此不会询问。

如果所选源文件或 LUT 契约尚不受全分辨率导出路径支持，LumaForge
会说明缺少什么，并在最终 JPEG 能够由正式 Worker 导出路径复现之前
阻止导出。

## 编译风格

编译把已保存的风格变成相机或编辑器可以直接套用的文件：

- LUMIX（`.CUBE`）：供 Panasonic LUMIX 相机 LUT 库使用的 SDR LUT。在满强度下，
  表格本身就是在单位定义域上从全范围 V-Log/V-Gamut 映射到全范围 sRGB、且网格为
  相机可接受的 2 到 33 点的风格，保留自己的节点；其他风格通过 SDR 导出图谱以
  33³ 烘焙。
- Camera Raw（`.xmp`）：带一张 RGB 表格的 Camera Raw Look 配置文件。你选择的
  32³ 或 64³ 是网格上限：在满强度下，表格不超过上限、属于 Camera Raw 表格空间、
  覆盖单位定义域且所有采样值都在 0 到 1 之间的风格保留自己的网格；其他风格按上限
  计算。超过 32³ 的表格需要 Camera Raw
  18.7 或更高版本。

输入为 HDR 信号（PQ 或 HLG）的风格会被两个目标拒绝。

LumaForge 解码它写出的文件，并与风格的参考渲染比对：参考渲染是 LumaForge
自己的导出图谱在一组固定、带版本的场景测试色上渲染该风格的结果（灰阶、
颜色网格、三档曝光下的 ColorChecker 色块，以及高于白色的高光）。差异以
CIEDE2000（ΔE00）百分位数报告，再由目标的阈值得出判定：精确、接近、近似或
拒绝。精确和接近的文件可以直接交付，近似的文件只在用户接受后交付，被拒绝的
编译不交付任何文件。测量通过相机或 Camera Raw 套用文件的模型进行；与 LUMIX
机身或 Camera Raw 本身的一致性尚未验证。

## 产品边界

LumaForge 的 Web 应用是运行在浏览器本地的 RAW 实验室和风格库。当前支持的运行
环境是配备 WebGPU 的现代桌面浏览器。不支持 WebGPU 的浏览器会使用较慢的 CPU 预览，颜色输出与导出一致。移动端浏览器、不常见的 RAW 布局，以及无法暴露所需处理窗口信息的文件
可能被标记为实验性或不受支持。

产品有意不包含：

- 要求云端上传；
- 账户或照片目录；
- 批量处理；
- 本地守护进程或原生助手；
- 完整的桌面风格 RAW 显影面板；
- AI 降噪、遮罩、镜头校正或无限制的调整堆叠。

## 架构

应用围绕产品承诺的边界划分：交互式预览和全分辨率导出共享色彩管线意图，
但它们不是同一个执行器。

- `packages/luma-raw-runtime`：浏览器 RAW 元数据、预览提取、解码会话、
  处理窗口访问、导出能力信息，以及锁定的原生构建产物。
- `packages/luma-color-runtime`：纯 TypeScript 色彩运算、LUT 契约、
  传递函数/色域变换、图谱解析、行处理和 WGSL 辅助函数。
- `packages/luma-jpeg-runtime`：受控的逐行 JPEG 编码器。
- `packages/render-engine`：`/raw` 与 `lmfg` 共用的无界面引擎，包含全分辨率
  导出及其失败即停（fail-closed）检查、导出几何、CPU 预览渲染、资源策略和
  渲染清单。
- `packages/look-compiler`：`/raw` 与 `lmfg` 共用的风格导入（`.cube`、LUMIX
  cube、Camera Raw `.xmp` 和配方来源的格式识别、解析与契约解析）、风格记录、
  带版本的测试集、还原度报告，以及 LUMIX 和 Camera Raw 编译目标。
- `src/lib/webgpu`：WebGPU 交互式预览渲染。没有 WebGPU 时，预览回退到引擎的
  CPU 预览 Worker。
- `src/lib/export`：引擎全分辨率导出在浏览器中的 Worker 外壳和输出通道。
- `src/lib/looks`：浏览器中基于 IndexedDB 的风格库（与 `lmfg` 写出的风格记录
  相同，另存其源文件字节、还原度报告、每次编译所取用的文件，以及已占用的 LUMIX
  存储卡文件名）、导入、编译和验证风格的 Worker，以及把 LUMIX 文件写入存储卡。
- `src/lib/transform`：Transform 控制项的几何、自动校正检测，以及显示构图的
  预览 Worker；导出在引擎中复现已提交的几何变换。
- `src/modules/raw-processor`：`/raw` 工作流，涵盖上传、预览、当前风格与风格库、
  配方、LUT 契约选择、调整（Adjust）、Transform、对比、编译与验证、状态和导出
  操作。

### 命令行：`lmfg`

`packages/lmfg-cli` 提供 `lmfg`：面向智能体和脚本的 Node.js CLI。它可以检查、
导入、获取、查看、列出、编译和验证风格（`lmfg look …`），以无界面方式运行
同一条 RAW → 风格 → 导出管线并为每次渲染生成密封的渲染清单，重放已记录的
渲染，并验证清单。它的参数不含几何信息，因此无法创建 Transform；
`render replay` 会重新应用全分辨率导出清单中记录的几何变换。智能体工作循环、
JSON 协议和退出码见 `packages/lmfg-cli/README.md`。`packages/lmfg-mcp` 通过
MCP stdio 提供同样的命令，另有两个读取图像的工具。使用 `pnpm cli:build` 构建
两者。

浏览器与 `lmfg` 共用风格编译器和渲染引擎，因此对同一个风格的结论一致：

- 浏览器中保存的风格，其 `look_sha256` 与 `lmfg look ingest` 给出的相同，
  Chromium 和 WebKit 都是如此。
- 在 Chromium 中编译出的文件，与 `lmfg look compile` 用同一风格和设置写出的
  文件逐字节相同。
- 浏览器记录的还原度报告由 `lmfg look verify` 在其容差（0.02 ΔE00）内复现，
  而非逐字节相同，因为不同 JavaScript 引擎的运算结果在最后几位上有差异。
- 实验室在打开 RAW 之前显示的参考场景，就是
  `lmfg render preview --max-pixels 600000` 从同一张 RAW 渲染出的画面。

`tests/browser/raw-look-parity.spec.ts` 用构建好的 `lmfg` 检查前三条。

## 本地开发

环境要求：

- [.node-version](.node-version) 指定的 Node.js 版本
- pnpm 12.23.0
- 支持 WebGPU 的现代桌面浏览器

安装依赖：

```bash
pnpm install
```

启动开发服务器：

```bash
pnpm dev
```

打开：

```text
http://localhost:5173/raw
```

常用检查：

```bash
pnpm lint
pnpm test:run
pnpm build
```

较小改动的范围检查：

```bash
pnpm test:app        # 应用、工具链和色彩运行时测试
pnpm test:runtime    # 运行时包及应用的运行时适配层
pnpm test:cli        # lmfg 和 lmfg-mcp（先运行 cli:build）
pnpm test:webgpu     # 对照导出执行器检查 WebGPU 预览
pnpm test:browser    # tests/browser 下的 Playwright 用例
pnpm check:structure # 未使用的代码和导入环
```

`AGENTS.md` 说明每类改动需要哪些检查，以及每份契约归属何处。

本仓库仅使用 `pnpm`。

## 原生运行时

RAW 和 JPEG 运行时是工作区包。它们的原生输入已锁定版本，从记录来源构建。
应用不应依赖 `libraw-wasm`、`LibRaw-Wasm` 或本地基线构建产物路径；
当前的 RAW 边界是 `@lumaforge/luma-raw-runtime`。

生产构建在原生文件可用时优先使用预构建的 `@lumaforge/luma-native-artifacts`
包。开发服务默认使用工作区源构建产物。通过 `LUMAFORGE_NATIVE_RUNTIME_MODE`
覆盖选择：

- `auto`：优先使用预构建产物，然后回退到工作区产物。
- `prebuilt`：要求使用 `@lumaforge/luma-native-artifacts` 产物。
- `source`：要求使用工作区 `packages/*/dist/native` 产物。

原生相关命令：

```bash
pnpm native:prepare
pnpm native:build
pnpm native:verify
pnpm --filter @lumaforge/luma-raw-runtime test
```

发布更新的原生产物前：

```bash
pnpm native:build
pnpm native:verify
pnpm native:artifacts:sync
pnpm native:artifacts:verify
pnpm native:artifacts:pack
```

获取公开 RAW 冒烟测试样本：

```bash
pnpm --filter @lumaforge/luma-raw-runtime fixtures:fetch-public
```

## 贡献

保持贡献与产品边界一致：契约明确、标识稳定的风格，一张 RAW 文件、本地预览、
对比、可信赖的 JPEG 导出，以及还原度经过测量的编译文件。色彩和 LUT 更改应保持
契约清晰：声明的输入色域、传递/对数曲线、LUT 角色、输出处理和导出就绪行为应对
用户保持透明。

## 许可证

LumaForge 基于 GPL-3.0 分发。详见 [LICENSE](./LICENSE)。

RAW 和原生构建产物包携带针对 LibRaw、Little CMS、libjpeg-turbo 和锁定
Emscripten 工具链的第三方许可声明。在重新分发原生产物之前，请参阅
[packages/luma-raw-runtime/THIRD_PARTY_NOTICES.md](./packages/luma-raw-runtime/THIRD_PARTY_NOTICES.md)。
